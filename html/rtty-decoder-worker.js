// rtty-decoder-worker.js — HB9VQQ fork
// Decodes RTTY (Baudot, 5 bits) from the 12 kHz receiver audio, off the main thread. Used by rtty-panel.js.
//
// Nothing to set: the receiver measures the level of all tones in the audio, tries every pair of tones with the
// shift of each variant, both ways round, and takes the pair that gives characters with clean start and stop bits.
'use strict';

const RATE = 12000;
const LOW = 200, STEP = 10, BINS = 291;            // tones 200 to 3100 Hz
const PER_BIT = 8;                                 // levels per bit
const VARIANTS = [
  { baud: 45.45, shift: 170, samples: 264, unshift: true },     // amateur radio
  { baud: 75, shift: 170, samples: 160, unshift: true },
  { baud: 50, shift: 450, samples: 240, unshift: false },       // weather service DWD
];
const LATER = 1;                                   // seconds a character waits for what follows
const WINDOW = 3;                                  // seconds of signal to judge a pair by
const LETTERS = '\0E\nA SIU\rDRJNFCKTZLWHYPQOBG\x0eMXV\x0f';
const FIGURES = "\x003\n- '87\r$4',!:(5+)2#6019?&\x0e./=\x0f";
const COS = Float32Array.from({ length: RATE }, (_, i) => Math.cos(2 * Math.PI * i / RATE));

// The most likely characters in d[from..to), d = -1 (space) to 1 (mark), each value for the bit that ends there.
// A character: start bit (space), 5 data bits, at least 1 stop bit (mark). Every way to divide the signal into
// characters and pauses (mark) gets points for levels that are clear and as expected; the best one wins (dynamic
// programming). That finds the right start bits also in the middle of a text.
// Returns where the characters start, and the points per bit (1 = perfect, about 0.5 in noise)
const CHAR = 7 * PER_BIT;
function frames(d, from, to) {
  const B = PER_BIT, n = to - from, points = new Float32Array(n), isChar = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    const t = from + i;
    points[i] = points[i - 1] + d[t] / B;
    if (i >= CHAR) {
      let c = points[i - CHAR] + d[t] - d[t - 6 * B];
      for (let k = 1; k <= 5; k++) c += Math.abs(d[t - k * B]);
      if (c > points[i]) { points[i] = c; isChar[i] = 1; }
    }
  }
  const starts = [];
  for (let i = n - 1; i > 0;) if (isChar[i]) { i -= CHAR; starts.push(from + i); } else i--;
  return { starts: starts.reverse(), order: points[n - 1] / (n / B) };
}

class RttyDecoder {
  constructor(variant) {
    Object.assign(this, variant);
    this.hop = this.samples / PER_BIT;             // whole number for all variants
    this.pairs = BINS - this.shift / STEP;
    this.perSecond = RATE / this.hop;
    this.size = Math.ceil(10 * this.perSecond);    // levels kept, then the older half is dropped
    this.level = new Float32Array(this.size * BINS); this.steps = 0;
    this.sums = new Float32Array(PER_BIT * BINS * 2);
    this.block = new Float32Array(this.hop); this.fill = 0; this.clock = 0; this.count = 0;
    this.d = new Float32Array(this.size);
    this.lock = null; this.done = 1; this.shifted = false; this.recent = [];
  }

  feed(pcm) {
    for (const v of pcm) {
      this.block[this.fill++] = v;
      if (this.fill === this.hop) { this.fill = 0; this._levels(); }
    }
  }

  // Power of every tone over the last bit
  _levels() {
    const { hop, block, sums, level } = this;
    if (this.steps === this.size) {
      const drop = this.size >> 1;
      level.copyWithin(0, drop * BINS);
      this.steps -= drop; this.done = Math.max(1, this.done - drop);
    }
    const slot = this.count++ % PER_BIT * BINS * 2, row = this.steps++ * BINS;
    for (let b = 0; b < BINS; b++) {
      const f = LOW + b * STEP;
      let p = f * this.clock % RATE, re = 0, im = 0;
      for (let n = 0; n < hop; n++) {
        re += block[n] * COS[p]; im += block[n] * COS[p >= 3000 ? p - 3000 : p + 9000];
        if ((p += f) >= RATE) p -= RATE;
      }
      sums[slot + 2 * b] = re; sums[slot + 2 * b + 1] = im;
      re = im = 0;
      for (let k = b * 2; k < sums.length; k += BINS * 2) { re += sums[k]; im += sums[k + 1]; }
      level[row + b] = re * re + im * im + 1e-9;
    }
    this.clock = (this.clock + hop) % RATE;
  }

  // How well a pair of tones fits in the last seconds: null or { clean, power }
  // clean: 0.5 in noise, 1 = only one of the two tones at any time
  judge(pair, reverse) {
    const { level, d } = this, from = Math.max(0, this.steps - Math.round(WINDOW * this.perSecond));
    const mark = pair + (reverse ? 0 : this.shift / STEP), space = pair + (reverse ? this.shift / STEP : 0);
    for (let i = from, r = from * BINS; i < this.steps; i++, r += BINS) {
      const m = level[r + mark], s = level[r + space];
      d[i] = (m - s) / (m + s);
    }
    let good = 0, bad = 0;
    const sum = [0, 0], power = [0, 0], n = [0, 0];
    const { starts, order } = frames(d, from, this.steps);
    for (const t of starts) {
      if (d[t + PER_BIT] >= 0 || d[t + CHAR] <= 0) { bad++; continue; }
      good++;
      for (let i = t + PER_BIT; i <= t + CHAR; i += PER_BIT) {
        const one = d[i] > 0 ? 1 : 0;
        sum[one] += Math.abs(d[i]); n[one]++;
        power[one] += level[i * BINS + (one ? mark : space)];
      }
    }
    if (good < 5 || bad > good / 4) return null;
    power[0] /= n[0]; power[1] /= n[1];
    return { pair, reverse, good, bad, order, clean: Math.min(sum[0] / n[0], sum[1] / n[1]), power: Math.min(...power), each: power };
  }

  // Morse and other signals can look like characters for a moment. In RTTY one of the two tones is always there,
  // and nothing between or close beside them is much stronger than the weaker one.
  plausible({ pair, reverse, good, bad, power, each }) {
    if (good < 10 || bad > good / 8) return false;
    const { level } = this, from = Math.max(0, this.steps - Math.round(WINDOW * this.perSecond));
    const width = this.shift / STEP, a = Math.max(0, pair - 7), b = Math.min(BINS - 1, pair + width + 7);
    const mean = new Float32Array(b - a + 1);
    let gaps = 0;
    for (let i = from, r = from * BINS; i < this.steps; i++, r += BINS) {
      for (let k = a; k <= b; k++) mean[k - a] += level[r + k];
      const low = level[r + pair] / each[reverse ? 1 : 0], high = level[r + pair + width] / each[reverse ? 0 : 1];
      if (Math.max(low, high) < 0.15) gaps++;
    }
    const steps = this.steps - from;
    return gaps < 0.12 * steps && Math.max(...mean) / steps < 8 * power;
  }

  // The strongest pair that is clean enough, or null
  search() {
    if (this.steps < 2 * this.perSecond) return null;
    let best = null;
    const test = (pair, reverse) => {
      if (pair < 0 || pair >= this.pairs) return;
      const r = this.judge(pair, reverse);
      if (r && r.clean > RttyDecoder.CLEAN && r.order > RttyDecoder.ORDER && (!best || r.power > best.power) && this.plausible(r)) best = r;
    };
    for (let p = 0; p < this.pairs; p += 2) { test(p, false); test(p, true); }
    if (!best) return null;
    best = this.center(best, 3);
    const other = this.center({ pair: best.pair, reverse: !best.reverse }, 0);
    if (!other || other.order < best.order - 0.03) return best;
    return other.order > best.order + 0.03 ? other : null;       // not clear yet which way round
  }

  // The middle of the signal: the pair beside this one that separates the two tones best
  center({ pair, reverse }, reach) {
    let best = null;
    for (let p = Math.max(0, pair - reach); p <= Math.min(this.pairs - 1, pair + reach); p++) {
      const r = this.judge(p, reverse);
      if (r && (!best || r.order > best.order)) best = r;
    }
    return best;
  }

  // Once a second: keep the pair, follow it or drop it
  track() {
    const lock = this.lock;
    if (!lock) return;
    const best = this.center(lock, 1);
    const other = this.center({ pair: lock.pair, reverse: !lock.reverse }, 0);
    if (other && other.clean > RttyDecoder.KEEP && other.order > (best ? best.order : 0) + 0.08) return this.start(other);
    if (best?.clean > RttyDecoder.KEEP) { this.lock = best; this.missed = 0; } else if (++this.missed > 2) this.lock = null;
  }

  start(found) {
    this.lock = found; this.missed = 0; this.shifted = false; this.recent = [];
    this.done = Math.max(1, this.steps - Math.round(WINDOW * this.perSecond));   // also what led to the lock
  }

  // The characters that are complete. Both tones are compared with their own level, because on short wave
  // they fade independently.
  text() {
    if (!this.lock) return '';
    const { level, d } = this, ahead = Math.round(0.35 * this.perSecond), back = Math.round(0.8 * this.perSecond);
    const mark = this.lock.pair + (this.lock.reverse ? 0 : this.shift / STEP);
    const space = this.lock.pair + (this.lock.reverse ? this.shift / STEP : 0);
    const end = this.steps - ahead, from = this.done, sure = end - Math.round(LATER * this.perSecond);
    if (sure - from < CHAR) return '';
    for (let i = from; i < end; i++) {
      let em = 0, es = 0;
      for (let k = Math.max(0, i - back); k < i + ahead; k += 3) {
        em = Math.max(em, level[k * BINS + mark]); es = Math.max(es, level[k * BINS + space]);
      }
      const m = Math.sqrt(level[i * BINS + mark]), s = Math.sqrt(level[i * BINS + space]);
      const M = Math.sqrt(em), S = Math.sqrt(es);
      d[i] = (Math.min(m, M) * M - Math.min(s, S) * S - (M * M - S * S) / 2) / ((M * M + S * S) / 2);
    }
    let out = '';
    for (const t of frames(d, from, end).starts) {
      if (t + CHAR > sure) break;
      let clean = 0, code = 0;
      for (let k = 0; k <= 6; k++) {
        const i = t + (k + 1) * PER_BIT, r = i * BINS, a = level[r + mark], b = level[r + space];
        clean += Math.abs(a - b) / (a + b) / 7;
        if (k >= 1 && k <= 5 && d[i] > 0) code |= 1 << k - 1;
      }
      const ok = d[t + PER_BIT] < 0 && d[t + CHAR] > 0;
      this.done = t + CHAR;
      this.recent = [...this.recent, ok ? clean : 0].slice(-4);
      if (!ok || this.recent.reduce((a, b) => a + b) / this.recent.length < RttyDecoder.SHOW) continue;
      const ch = (this.shifted ? FIGURES : LETTERS)[code];
      if (ch === '\x0e') this.shifted = true;
      else if (ch === '\x0f') this.shifted = false;
      else {
        if (ch === ' ' && this.unshift) this.shifted = false;
        if (ch !== '\0') out += ch;
      }
    }
    this.done = Math.max(this.done, sure - CHAR);
    return out;
  }
}
RttyDecoder.CLEAN = 0.75; RttyDecoder.KEEP = 0.68; RttyDecoder.SHOW = 0.62;
RttyDecoder.ORDER = 0.83;       // points per bit for a new signal: real RTTY at -6 dB has 0.85, PSK31, Morse and noise at most 0.81

// All variants at once. Returns { text, mode, tone } or null; tone = middle of the two tones in Hz
class RttyReceiver {
  constructor() {
    this.decoders = VARIANTS.map(v => new RttyDecoder(v));
    this.current = null; this.first = null; this.seen = 0; this.samples = 0; this.cr = false; this.used = null;
  }

  feed(pcm) {
    for (const d of this.decoders) d.feed(pcm);
    this.samples += pcm.length;
    if (this.samples >= RATE / 2) {
      this.samples = 0;
      this.current?.track();
      if (!this.current?.lock) {
        let best = null;
        this.current = null;
        for (const d of this.decoders) {
          const r = d.search();
          if (r && (!best || r.order > best.r.order)) best = { d, r };
        }
        // 45.45 baud also looks a little like 75 baud: the rarer ones have to be found three times in a row
        this.seen = best && best.d === this.first ? this.seen + 1 : 1;
        this.first = best?.d;
        if (best && (best.d === this.decoders[0] || this.seen > 2)) { this.current = best.d; best.d.start(best.r); }
      }
    }
    const d = this.current;
    if (!d?.lock) return null;
    let text = '';
    for (const ch of d.text()) {
      if (ch === '\r' || (ch === '\n' && !this.cr)) text += '\n';
      else if (ch !== '\n') text += ch;
      this.cr = ch === '\r' || (this.cr && ch === '\n');  // CR LF and CR CR LF
    }
    const tone = LOW + d.lock.pair * STEP + d.shift / 2, mode = `${d.baud}/${d.shift}`;
    const other = this.used && (this.used.mode !== mode || Math.abs(this.used.tone - tone) > 40);
    if (text && other) text = '\n' + text;
    if (text) this.used = { mode, tone };
    return { text, mode, tone };
  }
}

if (typeof module !== 'undefined') module.exports = { RttyDecoder, RttyReceiver, LETTERS, FIGURES, VARIANTS };
else {
  let receiver = null, run = 0;
  self.onmessage = ({ data }) => {
    if (!(data instanceof Int16Array)) {                     // start, or start again
      run = data.run;
      receiver = new RttyReceiver();
      return;
    }
    if (!receiver) return;
    const result = receiver.feed(Float32Array.from(data, v => v / 32768));
    self.postMessage({ run, ...(result || { text: '', mode: '' }) });
  };
}
