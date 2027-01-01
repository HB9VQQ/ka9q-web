// olivia-decoder-worker.js — HB9VQQ fork
// Decodes Olivia MFSK from the 12 kHz receiver audio, off the main thread. Used by olivia-panel.js.
// Olivia is a mode by Pawel Jalocha, SP9VRC. Tone order, interleaving, scrambling code and the way of
// synchronizing follow his modem as found in fldigi (GPL 3), the code here is written anew.
//
// Every symbol is one of N tones = log2(N) bits; 64 symbols are a block with one character per bit,
// each spread over the block as a 64 chip Walsh function. The decoder tries all positions in time
// (1/4 symbol) and frequency (1/4 tone spacing) and takes the one whose blocks stand out most.
'use strict';

const RATE = 12000, CENTER = 1500;                 // Hz; the OLIVIA labels put the signal there
const CHIPS = 64, TIMES = 4, FINE = 4;             // steps per symbol and per tone spacing
const PHASES = CHIPS * TIMES;
const SEARCH = 150;                                // Hz up and down, in whole tone spacings
const KEEP = 4;                                    // blocks to judge a position by
const SCRAMBLE = 0xE257E6D0291574ECn;
const CODE = Int8Array.from({ length: CHIPS }, (_, i) => SCRAMBLE >> BigInt(i) & 1n ? -1 : 1);

class OliviaDecoder {
  // threshold: how far the characters must stand out of the noise, see _decide()
  constructor(tones, bandwidth, threshold = OliviaDecoder.threshold(tones)) {
    this.tones = tones; this.bits = Math.log2(tones); this.threshold = threshold;
    const spacing = this.spacing = bandwidth / tones;
    this.symbol = RATE / spacing;                  // samples between symbols; each lasts two
    this.hop = this.symbol / TIMES;
    const margin = this.margin = Math.ceil(SEARCH / spacing);
    this.offsets = 2 * margin * FINE + 1;
    const win = this.win = 2 * this.symbol, bins = this.bins = (tones - 1 + 2 * margin) * FINE + 1;
    const first = CENTER - bandwidth / 2 + spacing / 2 - margin * spacing;
    // Window and tones are symmetric to the middle, so half of each is enough
    const half = this.half = win / 2;
    this.cos = new Float32Array(half * bins); this.sin = new Float32Array(half * bins);
    for (let b = 0, k = 0; b < bins; b++) {
      const w = 2 * Math.PI * (first + b * spacing / FINE) / RATE;
      for (let n = 0; n < half; n++, k++) {
        const hann = (1 + Math.cos(Math.PI * (n + 0.5) / half)) / win;
        this.cos[k] = hann * Math.cos(w * (n + 0.5)); this.sin[k] = hann * Math.sin(w * (n + 0.5));
      }
    }
    // Bits of every tone (Gray code), as +1 for a 0 and -1 for a 1
    this.sign = Array.from({ length: this.bits }, (_, bit) => Float32Array.from({ length: tones }, (_, tone) => {
      let g = tone;
      for (let s = tone >> 1; s; s >>= 1) g ^= s;
      return g >> bit & 1 ? -1 : 1;
    }));
    this.audio = new Float32Array(win + RATE); this.fill = 0;
    // Soft bits of the last block for every offset: soft[(step % PHASES)][offset][bit]
    this.soft = new Float32Array(PHASES * this.offsets * this.bits);
    // Quality and characters of the last KEEP blocks for every position
    const size = PHASES * this.offsets * KEEP;
    this.quality = new Float32Array(size);
    this.chars = new Uint8Array(size * this.bits);
    this.step = 0; this.last = -Infinity; this.locked = false; this.snr = 0;
    this._energy = new Float32Array(bins);
    this._even = new Float32Array(half); this._odd = new Float32Array(half); this._fht = new Float32Array(CHIPS);
  }

  // Best score of pure noise in 2 hours at the most: 3.3 (32 tones) to 3.8 (4 tones). Readable text has 5 and more
  static threshold(tones) { return { 4: 4.5, 8: 4.1, 16: 3.9, 32: 3.8 }[tones]; }

  // pcm: Float32Array; returns the decoded characters
  feed(pcm) {
    let text = '';
    for (let pos = 0; pos < pcm.length;) {
      const n = Math.min(pcm.length - pos, this.audio.length - this.fill);
      this.audio.set(pcm.subarray(pos, pos + n), this.fill);
      pos += n; this.fill += n;
      let start = 0;
      for (; start + this.win <= this.fill; start += this.hop) text += this._slice(start);
      this.audio.copyWithin(0, start, this.fill);
      this.fill -= start;
    }
    return text;
  }

  _slice(start) {
    const { half, bins, bits, tones, offsets, audio, soft, sign, cos, sin, _energy: energy, _even: even, _odd: odd } = this;
    for (let n = 0, mid = start + half; n < half; n++) {
      const a = audio[mid + n], b = audio[mid - 1 - n];
      even[n] = a + b; odd[n] = a - b;
    }
    for (let b = 0, k = 0; b < bins; b++) {
      let re = 0, im = 0;
      for (let n = 0; n < half; n++, k++) { re += even[n] * cos[k]; im += odd[n] * sin[k]; }
      const e = re * re + im * im;
      energy[b] = e * e;                           // squared: lets the strongest tone stand out
    }
    const phase = this.step % PHASES;
    for (let o = 0; o < offsets; o++) {
      const at = (phase * offsets + o) * bits;
      let total = 1e-30;
      for (let t = 0; t < tones; t++) total += energy[o + t * FINE];
      for (let bit = 0; bit < bits; bit++) {
        let sum = 0;
        for (let t = 0; t < tones; t++) sum += sign[bit][t] * energy[o + t * FINE];
        soft[at + bit] = sum / total;
      }
      this._block(phase, o);
    }
    this.step++;
    return phase === PHASES - 1 ? this._decide() : '';
  }

  // The block that ends with this step, at one offset
  _block(phase, o) {
    const { bits, offsets, soft, _fht: f } = this;
    const slot = (Math.floor(this.step / PHASES) % KEEP * PHASES + phase) * offsets + o;
    let signal = 0, noise = 0;
    for (let c = 0; c < bits; c++) {
      for (let i = 0; i < CHIPS; i++) {
        const row = (phase + TIMES * (i + 1)) % PHASES;      // oldest symbol first
        f[i] = soft[(row * offsets + o) * bits + (c + i) % bits] * CODE[(i + 13 * c) & 63];
      }
      for (let s = 1; s < CHIPS; s *= 2)
        for (let p = 0; p < CHIPS; p += 2 * s)
          for (let q = p; q < p + s; q++) { const a = f[q], b = f[q + s]; f[q] = a + b; f[q + s] = b - a; }
      let peak = 0, at = 0, sum = 0;
      for (let i = 0; i < CHIPS; i++) {
        const v = Math.abs(f[i]);
        sum += v * v;
        if (v > peak) { peak = v; at = i; }
      }
      this.chars[slot * bits + c] = f[at] < 0 ? at + CHIPS : at;
      signal += peak; noise += (sum - peak * peak) / (CHIPS - 1);
    }
    this.quality[slot] = noise > 0 ? signal / bits / Math.sqrt(noise / bits) : 0;
  }

  // Once per block length: find the best position, give out its blocks that are not out yet
  _decide() {
    const cycle = Math.floor(this.step / PHASES) - 1;        // the one just completed
    const { offsets, quality, bits } = this, size = PHASES * offsets;
    let best = 0, where = 0;
    for (let i = 0; i < size; i++) {
      let sum = 0;
      for (let k = 0; k < KEEP; k++) sum += quality[k * size + i];
      if (sum > best) { best = sum; where = i; }
    }
    this.score = this.snr = best / KEEP;
    this.offset = (where % offsets / FINE - this.margin) * this.spacing;
    if (this.score < this.threshold) { this.locked = false; return ''; }
    this.locked = true;
    let text = '';
    const phase = Math.floor(where / offsets);
    for (let k = KEEP - 1; k >= OliviaDecoder.LAG; k--) {
      const c = cycle - k, end = c * PHASES + phase;
      if (c < 0 || end <= this.last + PHASES / 2) continue;
      const slot = c % KEEP * size + where;
      this.last = end;
      if (quality[slot] < this.threshold * OliviaDecoder.SINGLE) continue;
      for (let b = 0; b < bits; b++) text += String.fromCharCode(this.chars[slot * bits + b]);
    }
    return text;
  }
}
OliviaDecoder.LAG = 1;
OliviaDecoder.SINGLE = 0.85;


// The usual variants, tones / bandwidth in Hz
const MODES = ['8/250', '8/500', '16/500', '32/1000', '4/250', '4/125', '16/1000'];

// One variant, or with 'auto' all of them at once: text in another variant than the one sent scores like noise
// (up to 1/100 of the right one for very strong signals), so the best score tells which one it is.
class OliviaReceiver {
  constructor(mode) {
    this.decoders = (MODES.includes(mode) ? [mode] : MODES).map(m =>
      Object.assign(new OliviaDecoder(...m.split('/').map(Number)), { mode: m }));
    this.current = ''; this.cr = false;
  }

  // Returns { text, mode, offset } or null
  feed(pcm) {
    const out = this.decoders.map(d => [d, d.feed(pcm)]);
    const best = this.decoders.reduce((a, b) => (b.locked && b.score > (a?.score ?? 0) ? b : a), null);
    const hit = out.find(([d, text]) => text && d === best);
    if (!hit) return null;
    let text = '';
    for (const ch of hit[1]) {
      if (ch === '\r' || (ch === '\n' && !this.cr)) text += '\n';
      else if (ch === '\b' || (ch >= ' ' && ch <= '~')) text += ch;   // 0 fills up the last block
      if (ch !== '\0') this.cr = ch === '\r';              // CR LF is one line end, also across blocks
    }
    if (this.current && this.current !== best.mode) text = '\n' + text;
    this.current = best.mode;
    return { text, mode: best.mode, offset: best.offset };
  }
}

if (typeof module !== 'undefined') module.exports = { OliviaDecoder, OliviaReceiver, MODES };
else {
  let receiver = null, run = 0;
  self.onmessage = ({ data }) => {
    if (!(data instanceof Int16Array)) {                     // start, or start again
      run = data.run;
      receiver = new OliviaReceiver(data.mode);
      return;
    }
    const result = receiver?.feed(Float32Array.from(data, v => v / 32768));
    if (result) self.postMessage({ run, ...result });
  };
}
