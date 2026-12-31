// cw-decoder-worker.js — HB9VQQ fork
// Decodes CW from the 12 kHz receiver audio, off the main thread. Used by cw-panel.js.
// Model: DeepCW (cw-model.onnx.gz, https://github.com/e04/deepcw-engine, MIT License, (c) 2026 e04).
// Runtime: ONNX Runtime Web 1.24.3 (cw-ort*, https://github.com/microsoft/onnxruntime, MIT License).
// The stitching of the overlapping windows is a port of examples/python/decode_morse.py there.
'use strict';
importScripts('cw-ort.js');

const CHARS = ',./0123456789?ABCDEFGHIJKLMNOPQRSTUVWXYZ ';
const SPACE = 40, BLANK = 41, CLASSES = 42;

// The model wants 80 ms Hann windows every 15 ms with 12.5 Hz per bin (256 / 48 samples at 3200 Hz).
// At 12 kHz that is exactly 960 / 180 samples, so no resampling is needed.
const RATE = 12000, WIN = 960, HOP = 180, BINS = 65;
// The model covers 400-1200 Hz. radiod puts a CW carrier at 500 Hz and lets 300-700 Hz through, so
// take 100-900 Hz instead: only magnitudes are used, so this equals shifting the audio up by 300 Hz.
const FIRST_BIN = 8;

// In output frames of the model: 2 spectra = 30 ms
const FPS = RATE / HOP / 2;
const WINDOW = Math.round(12 * FPS), CONTEXT = Math.round(4 * FPS), GUARD = Math.round(2 * FPS);
const MIN_FIRST = Math.round(2 * FPS), STEP = Math.round(1 * FPS);
const WORD_GAP = 67;                               // this many blank frames also make a word space

const hann = Float32Array.from({ length: WIN }, (_, n) => 0.5 - 0.5 * Math.cos(2 * Math.PI * n / WIN));
const cosT = Float32Array.from({ length: WIN }, (_, n) => Math.cos(2 * Math.PI * n / WIN));
const sinT = Float32Array.from({ length: WIN }, (_, n) => Math.sin(2 * Math.PI * n / WIN));

let session = null, busy = false, run = 0;       // run: number of the current station
let audio, spectra, firstSpectrum, st;

function reset() {
  audio = new Float32Array(0);
  spectra = []; firstSpectrum = 0;                 // spectra[0] is spectrum number firstSpectrum
  st = { base: 0, sums: [], weights: [], covered: 0, frozen: 0, committed: 0,
         previous: 'none', blanks: 0, decodedTo: 0 };
}
reset();

async function unzip(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
  return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function load() {
  const [wasm, model] = await Promise.all([unzip('cw-ort.wasm.gz'), unzip('cw-model.onnx.gz')]);
  ort.env.wasm.numThreads = 1;                     // more would need cross-origin isolation
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.wasmPaths = { mjs: new URL('cw-ort-wasm.js', self.location.href).href };
  session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
}

function addAudio(pcm) {
  const all = new Float32Array(audio.length + pcm.length);
  all.set(audio);
  for (let i = 0; i < pcm.length; i++) all[audio.length + i] = pcm[i] / 32768;
  let pos = 0;
  const x = new Float32Array(WIN);
  for (; pos + WIN <= all.length; pos += HOP) {
    for (let n = 0; n < WIN; n++) x[n] = all[pos + n] * hann[n];
    const mag = new Float32Array(BINS);
    for (let b = 0; b < BINS; b++) {
      let re = 0, im = 0;
      for (let n = 0, p = 0, k = FIRST_BIN + b; n < WIN; n++) {
        re += x[n] * cosT[p]; im += x[n] * sinT[p];
        p += k; if (p >= WIN) p -= WIN;
      }
      mag[b] = Math.hypot(re, im) * 256 / WIN;
    }
    spectra.push(mag);
  }
  audio = all.slice(pos);
}

// Level relative to the noise, as in the training of the model
function modelInput(from, count) {
  const data = new Float32Array(count * BINS);
  for (let t = 0; t < count; t++) data.set(spectra[from - firstSpectrum + t], t * BINS);
  const sorted = data.slice().sort();
  const noise = Math.max(sorted[Math.floor(0.9 * (sorted.length - 1))] / Math.sqrt(-2 * Math.log(0.1)),
                         sorted[sorted.length - 1] * 1e-3, 1e-5);
  for (let i = 0; i < data.length; i++) data[i] = Math.log1p(data[i] / noise);
  return new ort.Tensor('float32', data, [1, 1, count, BINS]);
}

function logSoftmax(row) {
  const peak = Math.max(...row);
  const log = peak + Math.log(row.reduce((s, v) => s + Math.exp(v - peak), 0));
  return row.map(v => v - log);
}
const smoothstep = v => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };

// Weighted mean of the overlapping windows; the edges of a window count less
function addWindow(start, scores, count) {
  const rows = [];
  for (let t = 0; t < count; t++) rows.push(logSoftmax(scores.subarray(t * CLASSES, (t + 1) * CLASSES)));
  while (st.sums.length < start + count - st.base) { st.sums.push(new Float32Array(CLASSES)); st.weights.push(0); }
  for (let t = Math.max(0, st.frozen - start); t < count; t++) {
    // A character may sit one frame earlier or later in the next window
    const row = rows[t].map((v, c) => c === BLANK ? v
      : Math.max(v, t > 0 ? rows[t - 1][c] : -Infinity, t < count - 1 ? rows[t + 1][c] : -Infinity));
    const left = start === 0 ? 1 : smoothstep(t / FPS / 2);
    const w = Math.max(1e-3, left * smoothstep((count - 1 - t) / FPS));
    const i = start + t - st.base, sum = st.sums[i];
    logSoftmax(row).forEach((v, c) => { sum[c] += w * v; });
    st.weights[i] += w;
  }
  st.covered = Math.max(st.covered, start + count);
  st.frozen = Math.max(st.frozen, start + count - GUARD);
}

// Greedy CTC over everything not committed yet: characters with their frames
function characters(from) {
  const best = [];
  for (let f = from; f < st.covered; f++) {
    const i = f - st.base;
    if (!(st.weights[i] > 0)) { best.push(BLANK); continue; }
    const s = st.sums[i];
    let m = 0;
    for (let c = 1; c < CLASSES; c++) if (s[c] > s[m]) m = c;
    best.push(m);
  }
  const index = best.slice();
  let previous = st.previous === 'char' ? -2 : st.previous === 'space' ? SPACE : -1;
  for (let f = 0; f < index.length;) {
    if (index[f] !== BLANK) { previous = index[f++]; continue; }
    const run = f;
    while (f < index.length && index[f] === BLANK) f++;
    const length = f - run + (run === 0 ? st.blanks : 0);
    if (length >= WORD_GAP && previous !== -1 && previous !== SPACE && f < index.length && index[f] !== SPACE)
      index.fill(SPACE, run, f);
  }
  const spans = [];
  let last = BLANK;
  index.forEach((c, f) => {
    if (c !== BLANK) {
      if (c === last) spans[spans.length - 1].end = from + f;
      else spans.push({ char: CHARS[c], start: from + f, end: from + f });
    }
    last = c;
  });
  return { spans, best };
}

function text(spans, space) {
  let out = '', gap = space;
  for (const { char } of spans) {
    if (char === ' ') { gap = true; continue; }
    out += (gap ? ' ' : '') + char;
    gap = false;
  }
  return out;
}

// Final text (older than the guard time) and the still changing rest
function take() {
  const from = st.committed, { spans, best } = characters(from);
  const startsWord = st.previous !== 'char';
  let count = 0;
  for (let i = 0; i < spans.length && spans[i].end + 1 < st.frozen; i++) if (spans[i].char !== ' ') count = i + 1;
  let final = '';
  if (count > 0) {
    final = text(spans.slice(0, count), startsWord);
    st.committed = spans[count - 1].end + 1;
    st.previous = 'char'; st.blanks = 0;
  }
  const rest = spans.slice(count), next = rest.find(s => s.char !== ' ');
  const release = Math.min(st.frozen, next ? next.start : Infinity) - 1;
  for (let f = st.committed; f < release; f++) {
    if (best[f - from] === SPACE) { st.previous = 'space'; st.blanks = 0; } else st.blanks++;
  }
  st.committed = Math.max(st.committed, release);
  const drop = Math.min(st.committed - st.base, st.sums.length);
  if (drop > 0) { st.sums.splice(0, drop); st.weights.splice(0, drop); st.base += drop; }
  return { final, pending: text(rest.filter(s => s.end >= st.committed), st.previous !== 'char') };
}

async function decode() {
  if (busy || !session) return;
  busy = true;
  try {
    for (;;) {
      const end = Math.floor((firstSpectrum + spectra.length) / 2);
      if (end < MIN_FIRST || end - st.decodedTo < STEP) break;
      const start = Math.max(0, st.frozen - CONTEXT, end - WINDOW), mine = run, t0 = performance.now();
      const out = await session.run({ spectrogram: modelInput(start * 2, (end - start) * 2) });
      if (mine !== run) continue;                // retuned meanwhile: old audio
      const scores = out.log_probs;
      addWindow(start, scores.data, scores.dims[1]);
      st.decodedTo = end;
      postMessage({ type: 'text', run, ms: performance.now() - t0, ...take() });
      const keep = Math.max(0, st.frozen - CONTEXT, end - WINDOW) * 2 - firstSpectrum;
      if (keep > 0) { spectra.splice(0, keep); firstSpectrum += keep; }
    }
  } finally { busy = false; }
}

const fail = e => postMessage({ type: 'error', message: String(e && e.message || e) });

onmessage = ({ data }) => {
  if (data.run) { run = data.run; return reset(); }
  addAudio(data);
  // Still loading: keep the newest 12 s
  const surplus = session ? 0 : spectra.length - 2 * WINDOW;
  if (surplus > 0) spectra.splice(0, surplus);
  decode().catch(fail);
};

load().then(() => { postMessage({ type: 'ready' }); return decode(); }).catch(fail);
