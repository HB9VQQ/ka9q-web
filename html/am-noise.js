/**
 * am-noise.js — gentle noise reduction for AM broadcast, and for SSB while RMNoise is off
 * HB9VQQ Edition
 *
 * Turns down the parts of the spectrum that hold only noise, never by more than
 * AN_FLOOR_DB, so music stays natural.  The noise is the lowest level of the last
 * seconds.  A held note would look like noise too, but notes are narrow while
 * noise is smooth over frequency: a low quartile of the neighbours skips them.
 * Works on the 12 kHz mono audio before the player; adds 85 ms of delay.
 * Uses ccFft() of co-channel.js.
 */

'use strict';

const AN_RATE       = 12000;
const AN_FLOOR_DB   = -10;
const AN_FRAME      = 1024;
const AN_HOP        = 256;
const AN_BINS       = AN_FRAME / 2 + 1;
const AN_SMOOTH     = 0.88;    // power smoothing per hop before the minimum
const AN_SLOTS      = 8;       // the minimum covers this many slots
const AN_SLOT_HOPS  = 24;      // of about half a second
const AN_NOISE_SMOOTH = 0.9;
const AN_NOISE_BIAS = 1.9;     // mean noise relative to the quartile of the minima
const AN_AROUND     = 24;      // bins on each side for the quartile (280 Hz)
const AN_FIRST_BIN  = 5;       // below are hum and the edge of the filter
const AN_KEEP       = 0.97;    // decision-directed smoothing, against musical noise
const AN_XI_MIN     = 0.003;
const AN_START_HOPS = 94;      // full effect 2 s after a start or retune

const AN_MODES = new Set(['am', 'sam', 'ame']);
const AN_SSB_MODES = new Set(['usb', 'lsb']);  // only while RMNoise does not work on the audio

class AmNoiseReducer {
    constructor() {
        this._win = Float64Array.from({ length: AN_FRAME },
            (_, n) => Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * n / AN_FRAME)));
        this._in  = new Float64Array(AN_FRAME);
        this._sum = new Float64Array(AN_FRAME);     // overlap-add
        this._out = new Float64Array(AN_HOP);
        this._fill = 0;                             // new samples since the last hop
        this._re = new Float64Array(AN_FRAME);
        this._im = new Float64Array(AN_FRAME);
        this._power  = new Float64Array(AN_BINS);
        this._gain   = new Float64Array(AN_BINS);
        this._smooth = new Float64Array(AN_BINS);
        this._target = new Float64Array(AN_BINS);
        this.reset();
    }

    /** Forget the noise, e.g. after a retune; the audio goes on without a gap. */
    reset() {
        this._hops  = 0;
        this._noise = null;
        this._clean = new Float64Array(AN_BINS);    // last estimate of the wanted power
        this._slots = [];                           // minima, newest last
    }

    /** @param {Float32Array|Float64Array} x  replaced by the audio of 85 ms earlier */
    process(x) {
        for (let n = 0; n < x.length; n++) {
            this._in[AN_FRAME - AN_HOP + this._fill] = x[n];
            x[n] = this._out[this._fill];
            if (++this._fill === AN_HOP) {
                this._fill = 0;
                this._hop();
                this._in.copyWithin(0, AN_HOP);
            }
        }
        return x;
    }

    _hop() {
        const re = this._re, im = this._im, p = this._power;
        for (let n = 0; n < AN_FRAME; n++) re[n] = this._in[n] * this._win[n];
        im.fill(0);
        ccFft(re, im, false);
        for (let k = 0; k < AN_BINS; k++) p[k] = re[k] * re[k] + im[k] * im[k] + 1e-12;

        this._trackNoise();
        this._computeGain();
        for (let k = 0; k < AN_BINS; k++) {
            const lo = Math.max(0, k - 1), hi = Math.min(AN_BINS - 1, k + 1);
            const mean = (this._gain[lo] + this._gain[k] + this._gain[hi]) / 3;
            const g = (Math.max(mean, this._gain[k]) + mean) / 2;
            re[k] *= g;
            im[k] *= g;
            if (k && k < AN_FRAME / 2) {
                re[AN_FRAME - k] = re[k];
                im[AN_FRAME - k] = -im[k];
            }
        }
        ccFft(re, im, true);

        // The squared windows of four overlapping frames add up to 2
        for (let n = 0; n < AN_FRAME; n++) this._sum[n] += re[n] * this._win[n] / 2;
        this._out.set(this._sum.subarray(0, AN_HOP));
        this._sum.copyWithin(0, AN_HOP);
        this._sum.fill(0, AN_FRAME - AN_HOP);
        this._hops++;
    }

    _trackNoise() {
        const p = this._power, s = this._smooth;
        const keep = Math.min(AN_SMOOTH, this._hops / (this._hops + 1));
        for (let k = 0; k < AN_BINS; k++) s[k] = keep * s[k] + (1 - keep) * p[k];
        // The first frames are partly empty and would count as very quiet
        if (this._hops < 2 * AN_FRAME / AN_HOP) return;

        if (!this._slots.length || this._slotHops === AN_SLOT_HOPS) {
            this._slots.push(new Float64Array(AN_BINS).fill(Infinity));
            if (this._slots.length > AN_SLOTS) this._slots.shift();
            this._slotHops = 0;
        }
        this._slotHops++;
        const slot = this._slots[this._slots.length - 1];
        for (let k = 1; k < AN_BINS - 1; k++) {
            slot[k] = Math.min(slot[k], (s[k - 1] + s[k] + s[k + 1]) / 3);
        }

        const target = this._target, near = [];
        for (let k = 0; k < AN_BINS; k += 4) {
            near.length = 0;
            const hi = Math.min(AN_BINS - 2, Math.max(k + AN_AROUND, AN_FIRST_BIN + 35));
            for (let j = Math.max(AN_FIRST_BIN, k - AN_AROUND); j <= hi; j++) {
                let min = Infinity;
                for (const m of this._slots) min = Math.min(min, m[j]);
                near.push(min);
            }
            near.sort((a, b) => a - b);
            target.fill(AN_NOISE_BIAS * near[near.length >> 2], k, k + 4);
        }
        if (!this._noise) {
            this._noise = target.slice();
        } else {
            for (let k = 0; k < AN_BINS; k++) {
                this._noise[k] += (1 - AN_NOISE_SMOOTH) * (target[k] - this._noise[k]);
            }
        }
    }

    /** Wiener gain with the decision-directed estimate of the signal-to-noise ratio. */
    _computeGain() {
        if (!this._noise) { this._gain.fill(1); return; }
        const depth = AN_FLOOR_DB * Math.min(1, this._hops / AN_START_HOPS);
        const floor = Math.pow(10, depth / 20);
        for (let k = 0; k < AN_BINS; k++) {
            const n = this._noise[k], p = this._power[k];
            const xi = Math.max(AN_XI_MIN,
                AN_KEEP * this._clean[k] / n + (1 - AN_KEEP) * Math.max(p / n - 1, 0));
            const g = xi / (1 + xi);
            this._clean[k] = g * g * p;
            this._gain[k]  = Math.max(floor, g);
        }
    }
}

/** Part for the page: state of the button and the packets on their way to the player. */
class AmNoise {
    constructor() {
        this.enabled  = localStorage.getItem('amNoiseEnabled') !== '0';
        this._reducer = null;
        this._hz      = 0;
    }

    setEnabled(on) {
        this.enabled = on;
        localStorage.setItem('amNoiseEnabled', on ? '1' : '0');
    }

    static rmNoiseActive() {
        const rm = window.rmNoiseBridge;
        return !!(rm && rm.enabled && rm.ready && !rm.bypass);
    }

    static usedIn(mode) {
        if (DigitalTune.active) return false;
        mode = (mode || '').toLowerCase();
        return AN_MODES.has(mode) || (AN_SSB_MODES.has(mode) && !AmNoise.rmNoiseActive());
    }

    /**
     * @param {Uint8Array} bytes  mono 16-bit audio, little endian
     * @param {string}     mode
     * @param {number}     hz     tuned frequency
     */
    process(bytes, mode, hz) {
        if (!this.enabled || !AmNoise.usedIn(mode)) {
            this._reducer = null;
            return bytes;
        }
        if (!this._reducer) this._reducer = new AmNoiseReducer();
        else if (hz !== this._hz) this._reducer.reset();
        this._hz = hz;

        const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length >> 1);
        const x = this._reducer.process(Float64Array.from(pcm, (v) => v / 32768));
        for (let n = 0; n < pcm.length; n++) {
            pcm[n] = Math.round(32767 * Math.max(-1, Math.min(1, x[n])));
        }
        return bytes;
    }
}

if (typeof window !== 'undefined') window.AmNoise = AmNoise;
if (typeof module !== 'undefined') module.exports = { AmNoiseReducer, AmNoise };
