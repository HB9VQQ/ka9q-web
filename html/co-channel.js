/**
 * co-channel.js — separates two AM stations on the same frequency
 * HB9VQQ Edition
 *
 * The carriers of two stations are never on exactly the same frequency.  Each
 * station only changes the length of its own carrier, never its direction, so
 * once both carriers are known, I and Q are two equations for the audio of the
 * two stations.  While the carriers point in the same direction (twice per beat)
 * the equations are the same; the estimate then relies on how loud each station
 * was in that part of the audio spectrum just before and after.
 *
 * Needs the I/Q audio of the server ("iq" preset).  CoChannelSeparator does the
 * work and runs in a Web Worker, which loads this same file; CoChannel is the
 * part for the page.
 */

'use strict';

const CC_RATE       = 12000;
const CC_DECIM      = 150;     // the carriers are tracked at 80 Hz
const CC_CRATE      = CC_RATE / CC_DECIM;
const CC_SEARCH_HZ  = 20;      // a carrier may be this far off the tuned frequency
const CC_MIN_GAP_HZ = 2;       // closer carriers can't be told apart
const CC_MIN_DB     = -30;     // second carrier relative to the first
const CC_SNR_DB     = 12;      // carrier above the median of the search range
const CC_FOLLOW_HZ  = 0.6;     // per second
const CC_LOST_S     = 30;      // keep a faded carrier this long
const CC_FIRST_S    = 3;       // first search after this time
const CC_SPAN_S     = 8;       // and over at most this time
const CC_AHEAD      = 0.8 * CC_CRATE;   // samples the carrier filter may look ahead

const CC_FRAME      = 8192;
const CC_HOP        = 6000;
const CC_FADE       = 240;
const CC_MARGIN     = (CC_FRAME - CC_HOP - CC_FADE) / 2;
const CC_VAR_WIN    = 360;     // +-30 ms, loudness of a station within one band
const CC_ITER       = 5;
const CC_NOISE_S    = 3;
const CC_IN_LINE    = 0.06;    // sine of the angle between carriers pointing the same way
const CC_BANDS      = [60, 90, 170, 260, 360, 480, 620, 780, 960, 1160, 1380, 1640,
                       1940, 2280, 2660, 3080, 3540, 4050, 4600];
const CC_LOUDEST    = 0.6;     // rms limit of a station, 1 = full modulation of the carrier
const CC_LEVEL      = 0.25;    // output level of the carrier, like the "sam" preset
const CC_WEAK_DB    = 15;      // a station this far below the other is mostly noise
const CC_WAIT_S     = 6;       // wait this long for a second carrier
const CC_BLEND      = 1800;    // samples to fade from the normal to the separated audio

function ccFft(re, im, inverse) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
            let t = re[i]; re[i] = re[j]; re[j] = t;
            t = im[i]; im[i] = im[j]; im[j] = t;
        }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const half = len >> 1, w = (inverse ? 2 : -2) * Math.PI / len;
        for (let k = 0; k < half; k++) {
            const c = Math.cos(w * k), s = Math.sin(w * k);
            for (let a = k; a < n; a += len) {
                const b = a + half;
                const x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c;
                re[b] = re[a] - x; im[b] = im[a] - y;
                re[a] += x;        im[a] += y;
            }
        }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

class CoChannelSeparator {
    constructor() {
        this.reset();
        // Gain of every audio band for every FFT bin; the bands add up to 1
        this._bands = [];
        for (let b = 1; b < CC_BANDS.length - 1; b++) {
            const lo = CC_BANDS[b - 1], mid = CC_BANDS[b], hi = CC_BANDS[b + 1];
            const g = new Float64Array(CC_FRAME);
            for (let k = 0; k < CC_FRAME; k++) {
                const f = Math.min(k, CC_FRAME - k) * CC_RATE / CC_FRAME;
                if (f > lo && f <= mid) g[k] = Math.sin(Math.PI / 2 * (f - lo) / (mid - lo)) ** 2;
                else if (f > mid && f < hi) g[k] = Math.cos(Math.PI / 2 * (f - mid) / (hi - mid)) ** 2;
            }
            this._bands.push(g);
        }
    }

    reset() {
        this._i = new Float32Array(0);   // input from sample _base on
        this._q = new Float32Array(0);
        this._base  = 0;
        this._cre   = [];                // input decimated to CC_CRATE, from _cbase on
        this._cim   = [];
        this._cbase = 0;
        this._next  = 0;                 // first sample of the next output block
        this._tracks = [];               // {hz, dB, seen}: station A, station B
        this._maybe  = null;             // second carrier seen once
        this._searched = 0;
        this._noise = null;
        this._tail  = null;
        this._gainA = [1];               // see _limit()
        this._gainB = [1];
    }

    /** What was found: null while searching, else the carriers relative to the dial. */
    get status() {
        if (!this._tracks.length) return null;
        return this._tracks.map((t) => ({ hz: t.hz, dB: t.dB }));
    }

    /** Returns the audio that became ready: [{a, b}], b is null without a second station. */
    push(i, q) {
        this._i = this._append(this._i, i);
        this._q = this._append(this._q, q);
        this._decimate();
        const out = [];
        for (;;) {
            const end = this._next + CC_HOP + CC_FADE + CC_MARGIN;
            if (this._cbase + this._cre.length <= Math.ceil(end / CC_DECIM) + 1 + CC_AHEAD) break;
            out.push(this._block());
            this._next += CC_HOP;
        }
        this._trim();
        return out;
    }

    _append(old, add) {
        const all = new Float32Array(old.length + add.length);
        all.set(old);
        all.set(add, old.length);
        return all;
    }

    /** Triangular filter: its zeros fall on the frequencies that would alias to 0. */
    _decimate() {
        for (;;) {
            const k = this._cbase + this._cre.length;
            const from = (k - 1) * CC_DECIM - this._base;
            if (from + 2 * CC_DECIM > this._i.length) return;
            let x = 0, y = 0;
            for (let n = 0; n < 2 * CC_DECIM; n++) {
                if (from + n < 0) continue;
                const w = CC_DECIM - Math.abs(n - CC_DECIM);
                x += w * this._i[from + n];
                y += w * this._q[from + n];
            }
            this._cre.push(x / CC_DECIM ** 2);
            this._cim.push(y / CC_DECIM ** 2);
            if (k + 1 >= CC_FIRST_S * CC_CRATE && k + 1 - this._searched >= CC_CRATE) {
                this._searched = k + 1;
                this._search();
            }
        }
    }

    _trim() {
        const keep = this._next - CC_MARGIN - 2 * CC_DECIM;
        if (keep - this._base > CC_RATE) {
            this._i = this._i.slice(keep - this._base);
            this._q = this._q.slice(keep - this._base);
            this._base = keep;
        }
        const extra = this._cre.length - 2 * CC_SPAN_S * CC_CRATE;
        if (extra > CC_CRATE) {
            this._cre.splice(0, extra);
            this._cim.splice(0, extra);
            this._cbase += extra;
        }
    }

    /** Loss of the decimation filter at a frequency. */
    _droop(hz) {
        const x = Math.PI * hz / CC_CRATE;
        return Math.abs(x) < 1e-6 ? 1 : (Math.sin(x) / x) ** 2;
    }

    /** Find the carriers, once per second. */
    _search() {
        const n = Math.min(this._cre.length, CC_SPAN_S * CC_CRATE), size = 2048;
        const re = new Float64Array(size), im = new Float64Array(size);
        const at = this._cre.length - n;
        for (let k = 0; k < n; k++) {
            const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * (k + 0.5) / n);
            re[k] = w * this._cre[at + k];
            im[k] = w * this._cim[at + k];
        }
        ccFft(re, im, false);
        const r = Math.floor(CC_SEARCH_HZ * size / CC_CRATE), dB = [];
        for (let k = -r; k <= r; k++) {
            const b = (k + size) % size, hz = k * CC_CRATE / size;
            dB.push(20 * Math.log10(Math.hypot(re[b], im[b]) / this._droop(hz) + 1e-12));
        }
        const floor = dB.slice().sort((x, y) => x - y)[r] + CC_SNR_DB;
        const peaks = [];
        for (let k = 1; k < dB.length - 1; k++) {
            if (dB[k] > floor && dB[k] > dB[k - 1] && dB[k] >= dB[k + 1]) {
                peaks.push({ hz: (k - r) * CC_CRATE / size, dB: dB[k] });
            }
        }
        peaks.sort((x, y) => y.dB - x.dB);

        // Follow by frequency: fading may well make the weaker station the stronger one
        for (const t of this._tracks) {
            const p = peaks.find((c) => Math.abs(c.hz - t.hz) < CC_FOLLOW_HZ);
            if (p) { t.hz = p.hz; t.dB = p.dB; t.seen = this._searched; }
        }
        const lost = (t) => this._searched - t.seen > CC_LOST_S * CC_CRATE;
        if (this._tracks.some(lost)) {
            this._tracks = this._tracks.filter((t) => !lost(t));
            this._noise = null;
        }
        if (!this._tracks.length && peaks.length) {
            this._tracks.push({ ...peaks[0], seen: this._searched });
        }
        if (this._tracks.length !== 1) return;
        const a = this._tracks[0];
        const p = peaks.find((c) => Math.abs(c.hz - a.hz) >= CC_MIN_GAP_HZ && c.dB > a.dB + CC_MIN_DB);
        const again = p && this._maybe && Math.abs(this._maybe.hz - p.hz) < CC_FOLLOW_HZ;
        // A stronger one needs no second look: its audio must not be taken for that of a
        if (again || (p && p.dB > a.dB)) {
            this._tracks.push({ ...p, seen: this._searched });
            // By frequency, so that a station keeps its letter when fading changes the levels
            this._tracks.sort((x, y) => y.hz - x.hz);
            this._maybe = null;
            this._noise = null;
        } else {
            this._maybe = p || null;
        }
    }

    /** One carrier for samples from..from+CC_FRAME-1. */
    _carrier(hz, gap, from) {
        const re = new Float64Array(CC_FRAME), im = new Float64Array(CC_FRAME);
        // Hann filter, narrow enough to reject the other carrier
        const half = Math.round(CC_CRATE * Math.max(1.1, Math.min(1.6, 4 / gap)) / 2);
        const w = 2 * Math.PI * hz / CC_CRATE;
        const value = (k) => {
            let x = 0, y = 0, sum = 0;
            for (let j = -half; j <= half; j++) {
                const i = k + j - this._cbase;
                if (i < 0 || i >= this._cre.length) continue;
                const h = 0.5 + 0.5 * Math.cos(Math.PI * j / (half + 1));
                const c = h * Math.cos(w * j), s = -h * Math.sin(w * j);
                x += this._cre[i] * c - this._cim[i] * s;
                y += this._cre[i] * s + this._cim[i] * c;
                sum += h;
            }
            const g = 1 / ((sum || 1) * this._droop(hz));
            return [x * g, y * g];
        };
        let k = Math.floor(from / CC_DECIM), p = value(k), q = value(k + 1);
        for (let n = 0; n < CC_FRAME; n++) {
            let t = (from + n) / CC_DECIM - k;
            if (t >= 1) { k++; t -= 1; p = q; q = value(k + 1); }
            const c0 = Math.cos(w * t), s0 = Math.sin(w * t);
            const c1 = Math.cos(w * (t - 1)), s1 = Math.sin(w * (t - 1));
            re[n] = (1 - t) * (p[0] * c0 - p[1] * s0) + t * (q[0] * c1 - q[1] * s1);
            im[n] = (1 - t) * (p[0] * s0 + p[1] * c0) + t * (q[0] * s1 + q[1] * c1);
        }
        return { re, im };
    }

    _block() {
        const two = this._tracks.length === 2;
        const a = new Float32Array(CC_HOP + CC_FADE);
        const b = two ? new Float32Array(CC_HOP + CC_FADE) : null;
        if (this._tracks.length) {
            const from = this._next - CC_MARGIN;
            const gap = two ? Math.abs(this._tracks[0].hz - this._tracks[1].hz) : CC_SEARCH_HZ;
            const c1 = this._carrier(this._tracks[0].hz, gap, from);
            const c2 = two ? this._carrier(this._tracks[1].hz, gap, from) : null;
            const re = new Float64Array(CC_FRAME), im = new Float64Array(CC_FRAME);
            for (let n = 0; n < CC_FRAME; n++) {
                const i = from + n - this._base;
                if (i >= 0) { re[n] = this._i[i]; im[n] = this._q[i]; }
            }
            ccFft(re, im, false);
            if (!this._noise) this._noise = this._bands.map(() => null);
            this._bands.forEach((g, band) => {
                const x = new Float64Array(CC_FRAME), y = new Float64Array(CC_FRAME);
                for (let k = 0; k < CC_FRAME; k++) { x[k] = re[k] * g[k]; y[k] = im[k] * g[k]; }
                ccFft(x, y, true);
                if (two) this._separate(x, y, c1, c2, band, a, b);
                else     this._single(x, y, c1, band, a);
            });
        }
        return this._join(a, b);
    }

    /** Smoothed noise power of a band. */
    _noisePower(band, sum, count) {
        if (count) {
            const old = this._noise[band], now = sum / count;
            this._noise[band] = old === null ? now
                : old + (now - old) * CC_HOP / (CC_NOISE_S * CC_RATE);
        }
        return (this._noise[band] || 0) + 1e-9;
    }

    /** Running mean over +-CC_VAR_WIN samples. */
    _smooth(p, out) {
        const n = p.length;
        let sum = 0, lo = 0, hi = 0;
        for (let i = 0; i < n; i++) {
            while (hi < n && hi < i + CC_VAR_WIN) sum += p[hi++];
            while (lo < i - CC_VAR_WIN) sum -= p[lo++];
            out[i] = Math.max(sum, 0) / (hi - lo) + 1e-9;
        }
    }

    /** One station only: plain synchronous detection with some noise reduction. */
    _single(x, y, c, band, a) {
        const n = x.length, m = new Float64Array(n), p = new Float64Array(n), v = new Float64Array(n);
        let sum = 0;
        for (let i = 0; i < n; i++) {
            const e = c.re[i] ** 2 + c.im[i] ** 2 + 1e-9;
            m[i] = (x[i] * c.re[i] + y[i] * c.im[i]) / e;
            sum += (y[i] * c.re[i] - x[i] * c.im[i]) ** 2 / e;
            p[i] = m[i] * m[i];
        }
        const noise = this._noisePower(band, sum, n);
        this._smooth(p, v);
        for (let i = 0; i < a.length; i++) {
            const k = i + CC_MARGIN, nv = noise / (c.re[k] ** 2 + c.im[k] ** 2 + 1e-9);
            a[i] += m[k] * Math.max(0.1, 1 - nv / v[k]);
        }
    }

    /**
     * Least squares estimate of both stations in one band.  Their loudness over
     * time is not known either, so estimate and loudness are improved in turns.
     */
    _separate(x, y, c1, c2, band, a, b) {
        const n = x.length;
        let sum = 0, count = 0;
        for (let i = CC_MARGIN; i < n - CC_MARGIN; i++) {
            // Carriers in line: what is perpendicular to them is only noise
            const e1 = Math.hypot(c1.re[i], c1.im[i]), e2 = Math.hypot(c2.re[i], c2.im[i]);
            const sine = (c1.re[i] * c2.im[i] - c1.im[i] * c2.re[i]);
            if (Math.abs(sine) < CC_IN_LINE * e1 * e2) {
                sum += ((y[i] * c1.re[i] - x[i] * c1.im[i]) / e1) ** 2;
                count++;
            }
        }
        const noise = this._noisePower(band, sum, count);
        const v1 = new Float64Array(n).fill(0.02), v2 = new Float64Array(n).fill(0.02);
        const m1 = new Float64Array(n), m2 = new Float64Array(n);
        const p1 = new Float64Array(n), p2 = new Float64Array(n);
        for (let it = 0; it < CC_ITER; it++) {
            for (let i = 0; i < n; i++) {
                const u1 = v1[i], u2 = v2[i];
                const r1 = c1.re[i], i1 = c1.im[i], r2 = c2.re[i], i2 = c2.im[i];
                const A = u1 * r1 * r1 + u2 * r2 * r2 + noise;
                const B = u1 * r1 * i1 + u2 * r2 * i2;
                const D = u1 * i1 * i1 + u2 * i2 * i2 + noise;
                const det = A * D - B * B;
                const g = (D * x[i] - B * y[i]) / det, h = (A * y[i] - B * x[i]) / det;
                m1[i] = u1 * (r1 * g + i1 * h);
                m2[i] = u2 * (r2 * g + i2 * h);
                p1[i] = m1[i] ** 2 + u1 - u1 * u1 * (r1 * r1 * D - 2 * r1 * i1 * B + i1 * i1 * A) / det;
                p2[i] = m2[i] ** 2 + u2 - u2 * u2 * (r2 * r2 * D - 2 * r2 * i2 * B + i2 * i2 * A) / det;
            }
            if (it < CC_ITER - 1) { this._smooth(p1, v1); this._smooth(p2, v2); }
        }
        for (let i = 0; i < a.length; i++) {
            a[i] += m1[i + CC_MARGIN];
            b[i] += m2[i + CC_MARGIN];
        }
    }

    /** Crossfade with the end of the block before. */
    _join(a, b) {
        const old = this._tail;
        this._tail = { a: a.slice(CC_HOP), b: b && b.slice(CC_HOP) };
        const mix = (now, before) => {
            const out = now.slice(0, CC_HOP);
            for (let i = 0; i < CC_FADE; i++) {
                const t = (i + 0.5) / CC_FADE;
                out[i] = t * out[i] + (before ? (1 - t) * before[i] : 0);
            }
            return out;
        };
        return {
            a: this._limit(mix(a, old && old.a), this._gainA),
            b: b && this._limit(mix(b, old && (old.b || old.a)), this._gainB),
        };
    }

    /**
     * The audio is measured relative to the carrier.  When fading takes the carrier but
     * not the audio, or a carrier was mistaken, it would come out far too loud.
     * @param {number[]} state  gain at the end of the block before
     */
    _limit(x, state) {
        const step = 300, n = x.length / step, power = [];
        for (let w = 0; w < n; w++) {
            let sum = 0;
            for (let i = w * step; i < (w + 1) * step; i++) sum += x[i] * x[i];
            power.push(sum / step);
        }
        const want = power.map((_, w) => {
            const near = power.slice(Math.max(0, w - 2), w + 3);
            const rms = Math.sqrt(near.reduce((a, b) => a + b, 0) / near.length);
            return Math.min(1, CC_LOUDEST / (rms + 1e-9));
        });
        let g = Math.min(state[0], want[0]);
        for (let w = 0; w < n; w++) {
            const next = w + 1 < n ? Math.min(want[w], want[w + 1]) : want[w];
            for (let i = 0; i < step; i++) x[w * step + i] *= g + (next - g) * i / step;
            g = next;
        }
        state[0] = g;
        return x;
    }
}

/** Page side: feeds the worker and hands the audio out at the pace of the packets. */
class CoChannel {
    /** @param {function()} onStatus  the display needs an update */
    constructor(onStatus) {
        this.running  = false;
        this.station  = 'a';
        this.status   = null;
        this._onStatus = onStatus;
        this._worker  = null;
        this._draining = false;    // stopped, but I/Q packets may still arrive
    }

    start(station) {
        this.station = station;
        if (this.running) {
            this._worker.postMessage({ station });
            return;
        }
        this.running   = true;
        this._draining = false;
        this.status    = null;
        this._held     = null;
        this._fifo     = [];
        this._ready    = 0;
        this._wait     = 0;
        this._playing  = false;
        this._count    = 0;        // samples received
        this._mean     = 0;        // mean envelope
        this._blend    = 0;        // 0 = normal audio, 1 = separated
        this._worker   = new Worker('co-channel.js');
        this._worker.onmessage = (e) => {
            this.status = e.data.status;
            this._onStatus();
            // Nothing found yet: the normal audio goes on
            const found = this.status ? this.status.length : 0;
            if (!found || (found < 2 && !this._playing && this._count < CC_WAIT_S * CC_RATE)) return;
            this._fifo.push(e.data.audio);
            this._ready += e.data.audio.length;
        };
        this._worker.postMessage({ station });
    }

    /** @param {string} mode  what the server sends from now on */
    stop(mode) {
        if (!this.running) return;
        this.running   = false;
        this._draining = mode !== 'iq';
        this._held     = null;
        this._worker.terminate();
        this._worker = null;
        this._fifo = [];
    }

    /**
     * @param {Uint8Array} bytes      payload of an audio packet, little endian
     * @param {number}     timestamp  RTP timestamp in samples
     * @returns {Uint8Array|null}     mono audio for the player
     */
    process(bytes, timestamp) {
        if (!this.running && !this._draining) return bytes;
        // The mode change takes effect some packets later. The time to the next
        // packet tells whether a packet held one or two channels.
        const last = this._held;
        this._held = { bytes, timestamp };
        if (!last) return null;
        const step = (timestamp - last.timestamp) >>> 0;
        const mono = step === last.bytes.length / 2;
        if (this._draining) {
            if (!mono) return null;
            this._draining = false;
            this._held = null;
            return bytes;
        }
        const frames = last.bytes.length / 4;
        if (mono || step < frames) return null;
        const pcm = new Int16Array(last.bytes.buffer, last.bytes.byteOffset, 2 * frames);
        const lost = step - frames;
        const n = frames + (lost < CC_RATE ? lost : 0);   // keep the time over lost packets
        const i = new Float32Array(n), q = new Float32Array(n);
        for (let k = 0; k < frames; k++) {
            i[k] = pcm[2 * k] / 32768;
            q[k] = pcm[2 * k + 1] / 32768;
        }
        const normal = this._envelope(i, q);
        this._worker.postMessage({ i, q }, [i.buffer, q.buffer]);
        return this._output(normal, this._take(n));
    }

    /** Plain AM audio, to bridge the time until the stations are separated. */
    _envelope(i, q) {
        const out = new Float32Array(i.length);
        for (let k = 0; k < out.length; k++) {
            const e = Math.hypot(i[k], q[k]);
            this._mean += (e - this._mean) / Math.min(++this._count, CC_RATE / 4);
            out[k] = this._mean > 0 ? e / this._mean - 1 : 0;
        }
        return out;
    }

    _output(normal, separated) {
        if (!separated) this._blend = 0;
        const out = new Int16Array(normal.length);
        for (let k = 0; k < out.length; k++) {
            let x = normal[k];
            if (separated) {
                this._blend = Math.min(1, this._blend + 1 / CC_BLEND);
                x += this._blend * (separated[k] - x);
            }
            out[k] = 32767 * Math.max(-1, Math.min(1, CC_LEVEL * x));
        }
        return new Uint8Array(out.buffer);
    }

    /** The next n samples of the selected station, null if there are none. */
    _take(n) {
        if (!this._playing) {
            // Some reserve for the computing time of the next block
            if (!this._ready) return null;
            this._wait += n;
            if (this._wait < CC_RATE / 8) return null;
            this._playing = true;
        }
        if (this._ready < n) {
            this._playing = false;
            this._wait = 0;
            return null;
        }
        const out = new Float32Array(n);
        for (let k = 0; k < n;) {
            const head = this._fifo[0], m = Math.min(n - k, head.length);
            out.set(head.subarray(0, m), k);
            k += m;
            if (m === head.length) this._fifo.shift();
            else this._fifo[0] = head.subarray(m);
        }
        this._ready -= n;
        return out;
    }

    /** Normal audio is playing until the stations are separated. */
    get searching() {
        return this.running && !this._playing;
    }

    /** Is the selected station much weaker than the other one? */
    get weak() {
        const s = this.status;
        if (!this.running || !s || s.length < 2) return false;
        const own = this.station === 'b' ? 1 : 0;
        return s[own].dB < s[1 - own].dB - CC_WEAK_DB;
    }

    describe() {
        if (!this.running) return '';
        const s = this.status;
        if (!s) return 'Looking for the carriers ...';
        if (s.length < 2) return 'Only one carrier found: nothing to separate';
        const f = (t) => (t.hz < 0 ? '\u2212' : '+') + Math.abs(t.hz).toFixed(1) + ' Hz';
        return `Station A ${f(s[0])}, station B ${f(s[1])}, B is ` +
            `${Math.abs(s[1].dB - s[0].dB).toFixed(0)} dB ${s[1].dB > s[0].dB ? 'stronger' : 'weaker'}`;
    }
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
    const separator = new CoChannelSeparator();
    let station = 'a';
    self.onmessage = (e) => {
        if (e.data.station) { station = e.data.station; return; }
        for (const block of separator.push(e.data.i, e.data.q)) {
            const audio = (station === 'b' && block.b) || block.a;
            self.postMessage({ audio, status: separator.status }, [audio.buffer]);
        }
    };
} else if (typeof window !== 'undefined') {
    window.CoChannel = CoChannel;
}
if (typeof module !== 'undefined') module.exports = { CoChannelSeparator, CoChannel };
