/**
 * auto-eq.js — automatic tone balance for voice
 * HB9VQQ Edition
 *
 * Many stations transmit unbalanced audio, mostly with far too much bass.
 * AutoEQ measures the received voice and compares two bass bands and the treble
 * with the 500-1500 Hz range:
 *   - too much bass is cut (as far as needed, up to EQ_BASS_MAX_CUT)
 *   - missing treble is raised a little (up to EQ_TREBLE_MAX_BOOST)
 *   - a balanced voice passes unchanged
 * setTone() shifts what counts as balanced to the listener's taste.
 * Usage: source.connect(eq.input); eq.output.connect(destination); eq.start()
 */

'use strict';

// Average power per Hz relative to 500-1500 Hz, in dB, that still counts as balanced
const EQ_LIMIT_BASS     = -3;   //  80-200 Hz,   at most
const EQ_LIMIT_LOWMID   =  3;   // 200-450 Hz,   at most
const EQ_LIMIT_TREBLE   = -6;   // 1500-2300 Hz, at least

const EQ_BASS_MAX_CUT     = 18;   // dB
const EQ_LOWMID_MAX_CUT   = 10;
const EQ_TREBLE_MAX_BOOST = 9;
const EQ_MAKEUP_MAX       = 6;    // makes up for the level lost by the cuts

const EQ_TICK_MS     = 100;
const EQ_AVG_TICKS   = 25;    // averaging time: 2.5 s of voice
const EQ_MIN_TICKS   = 5;     // voice needed before the first correction
const EQ_GATE_DB     = 6;     // measure only while the level is this far above the floor
const EQ_FLOOR_RISE  = 0.05;  // dB per tick; the floor drops at once and rises slowly
const EQ_GLIDE_S     = 0.4;   // time constant of gain changes

// Tone setting in dB: positive = brighter (less bass), negative = darker
const EQ_TONE_MAX = 8;

const EQ_SKIP_MODES = new Set(['cwu', 'cwl', 'iq']);

class AutoEQ {
    constructor(ctx) {
        this.ctx    = ctx;
        this.input  = ctx.createGain();
        this.output = ctx.createGain();   // also the make-up gain

        this._analyser = ctx.createAnalyser();
        this._analyser.fftSize = 4096;
        this._analyser.smoothingTimeConstant = 0;
        this._spec = new Float32Array(this._analyser.frequencyBinCount);

        const filter = (type, freq, q) => {
            const f = ctx.createBiquadFilter();
            f.type = type;
            f.frequency.value = freq;
            f.Q.value = q;
            f.gain.value = 0;
            return f;
        };
        this._bass   = filter('lowshelf',  200,  1);
        this._lowmid = filter('peaking',   320,  1);
        this._treble = filter('highshelf', 1600, 1);

        this.input.connect(this._analyser);
        this.input.connect(this._bass);
        this._bass.connect(this._lowmid);
        this._lowmid.connect(this._treble);
        this._treble.connect(this.output);

        this._timer = null;
        this.tone   = 0;
        this.reset();
    }

    /** Listener's taste: -EQ_TONE_MAX (darker) ... +EQ_TONE_MAX (brighter). */
    setTone(dB) {
        this.tone = Math.max(-EQ_TONE_MAX, Math.min(EQ_TONE_MAX, Number(dB) || 0));
        this._update();   // audible at once, also between words
    }

    /** Forget the measured voice and return to a neutral response. */
    reset() {
        this._ticks = 0;
        this._floor = Infinity;
        this._avg   = null;
        this._apply(0, 0, 0, 0);
    }

    start() {
        if (!this._timer) this._timer = setInterval(() => this._tick(), EQ_TICK_MS);
    }

    stop() {
        clearInterval(this._timer);
        this._timer = null;
        this.reset();
    }

    _apply(bass, lowmid, treble, makeup) {
        this.gains = { bass, lowmid, treble, makeup };
        const t = this.ctx.currentTime;
        this._bass.gain.setTargetAtTime(bass, t, EQ_GLIDE_S);
        this._lowmid.gain.setTargetAtTime(lowmid, t, EQ_GLIDE_S);
        this._treble.gain.setTargetAtTime(treble, t, EQ_GLIDE_S);
        this.output.gain.setTargetAtTime(Math.pow(10, makeup / 20), t, EQ_GLIDE_S);
    }

    /** Mean power per bin between two frequencies (linear). */
    _band(lo, hi) {
        const hz   = this.ctx.sampleRate / this._analyser.fftSize;
        const from = Math.ceil(lo / hz);
        const to   = Math.floor(hi / hz);
        let sum = 0;
        for (let i = from; i <= to; i++) sum += Math.pow(10, this._spec[i] / 10);
        return sum / (to - from + 1);
    }

    _tick() {
        if (this.ctx.state !== 'running') return;

        const modeEl = document.getElementById('mode');
        if (modeEl && EQ_SKIP_MODES.has((modeEl.value || '').toLowerCase())) {
            if (this._avg) this.reset();
            return;
        }

        this._analyser.getFloatFrequencyData(this._spec);
        const now   = [this._band(80, 200), this._band(200, 450), this._band(500, 1500), this._band(1500, 2300)];
        const total = now[0] * 120 + now[1] * 250 + now[2] * 1000 + now[3] * 800;
        const level = 10 * Math.log10(total);
        if (!isFinite(level) || level < -120) return;   // silence, or volume at 0

        this._floor = Math.min(level, this._floor + EQ_FLOOR_RISE);
        if (level < this._floor + EQ_GATE_DB) return;    // pause between words, only noise

        this._ticks++;
        const k = Math.max(1 / this._ticks, 1 / EQ_AVG_TICKS);
        this._avg = this._avg ? this._avg.map((v, i) => v + k * (now[i] - v)) : now;
        this._update();
    }

    /** Derive the filter gains from the measured voice and the tone setting. */
    _update() {
        if (!this._avg || this._ticks < EQ_MIN_TICKS) return;

        const [b, l, m, h] = this._avg;
        const rel    = (p) => 10 * Math.log10(p / m);
        const clamp  = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        const bass   = clamp(EQ_LIMIT_BASS   - this.tone     - rel(b), -EQ_BASS_MAX_CUT, 0);
        const lowmid = clamp(EQ_LIMIT_LOWMID - this.tone     - rel(l), -EQ_LOWMID_MAX_CUT, 0);
        const treble = clamp(EQ_LIMIT_TREBLE + this.tone / 2 - rel(h), 0, EQ_TREBLE_MAX_BOOST);

        const lin    = (dB) => Math.pow(10, dB / 10);
        const before = b * 120 + l * 250 + m * 1000 + h * 800;
        const after  = b * 120 * lin(bass) + l * 250 * lin(lowmid) + m * 1000 + h * 800 * lin(treble);
        const makeup = clamp(10 * Math.log10(before / after), 0, EQ_MAKEUP_MAX);

        this._apply(bass, lowmid, treble, makeup);
    }
}

window.AutoEQ = AutoEQ;
