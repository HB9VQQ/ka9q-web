/**
 * auto-notch.js — removes steady tones (tuning whistles, carriers) from voice
 * HB9VQQ Edition
 *
 * ToneDetector looks for narrow spectral peaks that stay at the same frequency
 * and level.  Voice harmonics are narrow too, but they move all the time.
 * AutoNotch puts a narrow notch filter on every tone found.
 * Usage: source.connect(notch.input); notch.output.connect(next); notch.start()
 */

'use strict';

const NOTCH_COUNT    = 4;      // simultaneous tones
const NOTCH_WIDTH_HZ = 60;     // -3 dB width
const NOTCH_DEPTH_DB = 40;
const NOTCH_GLIDE_S  = 0.02;   // time constant for fading a notch in or out
const NOTCH_TICK_MS  = 100;
const NOTCH_FFT_S    = 0.17;   // analysis window; gives about 6 Hz resolution

const TONE_MIN_HZ      = 250;  // below, the fundamental of a deep voice can hold still
const TONE_MAX_HZ      = 5500;
const TONE_PROMINENCE  = 15;   // dB above the surrounding spectrum (median)
const TONE_EDGE_DB     = 12;   // drop required 4 bins beside the peak
const TONE_DRIFT_HZ    = 3;    // allowed distance from the tone's mean frequency
const TONE_LEVEL_STEP  = 4;    // dB, allowed level change per tick while confirming
const TONE_CONFIRM     = 6;    // ticks until a tone is notched
const TONE_CONFIRM_GAP = 1;    // ticks a tone may be hidden while confirming
const TONE_RELEASE     = 15;   // ticks without the tone until the notch opens again

const NOTCH_SKIP_MODES = new Set(['cwu', 'cwl', 'iq']);   // there the tone is the signal

class ToneDetector {
    constructor() {
        this.tracks = [];
    }

    /**
     * @param {Float32Array} spec  magnitude spectrum in dB
     * @param {number}       hz    bin width
     * @returns {Array<{f: number, level: number}>}  confirmed tones, strongest first
     */
    update(spec, hz) {
        const peaks = this._peaks(spec, hz);
        for (const t of this.tracks) t.hit = false;

        for (const p of peaks) {
            let best = null;
            for (const t of this.tracks) {
                const d = Math.abs(t.f - p.f);
                if (!t.hit && d <= TONE_DRIFT_HZ && (!best || d < Math.abs(best.f - p.f))) best = t;
            }
            if (!best) {
                this.tracks.push({ f: p.f, level: p.level, age: 1, miss: 0, active: false, hit: true });
                continue;
            }
            best.hit  = true;
            best.miss = 0;
            if (!best.active && Math.abs(p.level - best.level) > TONE_LEVEL_STEP) {
                best.age = 1;   // level jumps like voice: start again
                best.f   = p.f;
            } else {
                best.age++;
                best.f += (p.f - best.f) / Math.min(best.age, 8);
            }
            best.level = p.level;
            if (best.age >= TONE_CONFIRM) best.active = true;
        }

        this.tracks = this.tracks.filter((t) => {
            if (!t.hit) t.miss++;
            return t.miss <= (t.active ? TONE_RELEASE : TONE_CONFIRM_GAP);
        });
        return this.tracks.filter((t) => t.active).sort((a, b) => b.level - a.level);
    }

    _peaks(spec, hz) {
        const peaks = [];
        const from  = Math.max(21, Math.ceil(TONE_MIN_HZ / hz));
        const to    = Math.min(spec.length - 22, Math.floor(TONE_MAX_HZ / hz));
        const side  = [];
        for (let i = from; i <= to; i++) {
            const v = spec[i];
            if (!(v > -120) || v < spec[i - 1] || v <= spec[i + 1]) continue;
            if (v - spec[i - 4] < TONE_EDGE_DB || v - spec[i + 4] < TONE_EDGE_DB) continue;
            side.length = 0;
            for (let k = 5; k <= 20; k++) side.push(spec[i - k], spec[i + k]);
            side.sort((a, b) => a - b);
            if (v - side[side.length >> 1] < TONE_PROMINENCE) continue;
            // Parabola through the three top bins: frequency well below bin width
            const a = spec[i - 1], c = spec[i + 1];
            peaks.push({ f: (i + 0.5 * (a - c) / (a - 2 * v + c)) * hz, level: v });
        }
        return peaks;
    }
}

class AutoNotch {
    constructor(ctx) {
        this.ctx    = ctx;
        this.input  = ctx.createGain();
        this.output = ctx.createGain();

        this._analyser = ctx.createAnalyser();
        this._analyser.fftSize = Math.pow(2, Math.round(Math.log2(NOTCH_FFT_S * ctx.sampleRate)));
        this._analyser.smoothingTimeConstant = 0;
        this._spec = new Float32Array(this._analyser.frequencyBinCount);
        this.input.connect(this._analyser);

        // A peaking filter at 0 dB is neutral, so a notch can fade in without a click
        this._slots = [];
        let node = this.input;
        for (let i = 0; i < NOTCH_COUNT; i++) {
            const f = ctx.createBiquadFilter();
            f.type = 'peaking';
            f.gain.value = 0;
            node.connect(f);
            node = f;
            this._slots.push({ filter: f, track: null, freeAt: 0 });
        }
        node.connect(this.output);

        this._detector = new ToneDetector();
        this._timer    = null;
    }

    /** Frequencies in Hz that are being removed right now. */
    get tones() {
        return this._slots.filter((s) => s.track).map((s) => s.track.f);
    }

    start() {
        if (!this._timer) this._timer = setInterval(() => this._tick(), NOTCH_TICK_MS);
    }

    stop() {
        clearInterval(this._timer);
        this._timer = null;
        this.reset();
    }

    reset() {
        this._detector.tracks = [];
        this._assign([]);
    }

    _tick() {
        if (this.ctx.state !== 'running') return;
        const modeEl = document.getElementById('mode');
        if (DigitalTune.active || (modeEl && NOTCH_SKIP_MODES.has((modeEl.value || '').toLowerCase()))) {
            if (this._detector.tracks.length) this.reset();
            return;
        }
        this._analyser.getFloatFrequencyData(this._spec);
        const hz = this.ctx.sampleRate / this._analyser.fftSize;
        this._assign(this._detector.update(this._spec, hz).slice(0, NOTCH_COUNT));
    }

    _assign(tones) {
        const now = this.ctx.currentTime;
        for (const s of this._slots) {
            if (s.track && !tones.includes(s.track)) {
                s.filter.gain.setTargetAtTime(0, now, NOTCH_GLIDE_S);
                s.track  = null;
                s.freeAt = now + 6 * NOTCH_GLIDE_S;   // faded out by then
            }
        }
        for (const t of tones) {
            let s = this._slots.find((x) => x.track === t);
            if (!s) {
                s = this._slots.find((x) => !x.track && now >= x.freeAt);
                if (!s) continue;
                s.track = t;
                s.filter.gain.setTargetAtTime(-NOTCH_DEPTH_DB, now, NOTCH_GLIDE_S);
            }
            // -3 dB width of a deep peaking cut is f / (Q * amplitude at the centre)
            const depth = Math.pow(10, -NOTCH_DEPTH_DB / 40);
            s.filter.frequency.value = t.f;
            s.filter.Q.value = t.f / (NOTCH_WIDTH_HZ * depth);
        }
    }
}

window.AutoNotch = AutoNotch;
