/**
 * auto-eq.js — automatic tone balance for voice and broadcast
 * HB9VQQ Edition
 *
 * Many stations transmit unbalanced audio, mostly with far too much bass.
 * AutoEQ measures the received voice and compares two bass bands and the treble
 * with the 500-1500 Hz range:
 *   - too much bass is cut (as far as needed, up to EQ_BASS_MAX_CUT)
 *   - missing treble is raised a little (up to EQ_TREBLE_MAX_BOOST)
 *   - a balanced voice passes unchanged
 * AM and SAM use a second profile for broadcast: music keeps its bass, dull audio
 * gets more treble unless that would only raise noise, and the dark side of the tone
 * setting also turns down hiss.
 * setTone() shifts what counts as balanced to the listener's taste.
 * Usage: source.connect(eq.input); eq.output.connect(destination); eq.start()
 */

'use strict';

// limit*: average power per Hz relative to 500-1500 Hz, in dB, that still counts as
// balanced (bass 80-200 Hz and low mids 200-450 Hz: at most, treble: at least)
const EQ_VOICE = {
    limitBass: -3, limitLowmid: 3, limitTreble: -6,
    maxCutBass: 18, maxCutLowmid: 10, maxBoostTreble: 9,   // dB
    trebleBand: [1500, 2300],   // Hz
    trebleShelf: 1600,          // Hz
    noiseMargin: 0,             // dB, see _update(); 0 = off
    darkCutsTreble: false,
    avgTicks: 25,               // averaging time: 2.5 s of voice
    gate: 6,                    // dB; measure only while the level is this far above the floor
};
const EQ_BROADCAST = {
    limitBass: 15, limitLowmid: 9, limitTreble: -12,
    maxCutBass: 6, maxCutLowmid: 4, maxBoostTreble: 8,
    trebleBand: [2000, 4000],
    trebleShelf: 2200,
    noiseMargin: 3,
    darkCutsTreble: true,
    avgTicks: 80,
    gate: 3,
};
const EQ_BROADCAST_MODES = new Set(['am', 'sam']);

const EQ_MAKEUP_MAX       = 6;    // makes up for the level lost by the cuts

const EQ_TICK_MS     = 100;
const EQ_MIN_TICKS   = 5;     // voice needed before the first correction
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
        this._treble = filter('highshelf', EQ_VOICE.trebleShelf, 1);

        this.input.connect(this._analyser);
        this.input.connect(this._bass);
        this._bass.connect(this._lowmid);
        this._lowmid.connect(this._treble);
        this._treble.connect(this.output);

        this._timer   = null;
        this._profile = EQ_VOICE;
        this.tone     = 0;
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
        this._trebleFloor = Infinity;
        this._avg   = null;
        this._apply(0, 0, 0, 0);
    }

    /** One line for the listener: what the equalizer is doing right now. */
    get status() {
        const modeEl = document.getElementById('mode');
        const mode   = ((modeEl && modeEl.value) || '').toLowerCase();
        if (EQ_SKIP_MODES.has(mode)) return 'not used in this mode';
        if (this.ctx.state !== 'running') return 'waiting for audio';
        if (this._ticks < EQ_MIN_TICKS) return 'measuring…';
        const dB = (v) => { const r = Math.round(v) || 0; return (r > 0 ? '+' : '') + r + ' dB'; };
        const { bass, lowmid, treble } = this.gains;
        if (![bass, lowmid, treble].some((v) => Math.round(v))) return 'balanced, no correction';
        return `Bass ${dB(bass)}, low mids ${dB(lowmid)}, treble ${dB(treble)}`;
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
        const mode   = ((modeEl && modeEl.value) || '').toLowerCase();
        if (EQ_SKIP_MODES.has(mode)) {
            if (this._avg) this.reset();
            return;
        }
        const pr = EQ_BROADCAST_MODES.has(mode) ? EQ_BROADCAST : EQ_VOICE;
        if (pr !== this._profile) {
            this._profile = pr;
            this._treble.frequency.value = pr.trebleShelf;
            this.reset();
        }

        this._analyser.getFloatFrequencyData(this._spec);
        const [t0, t1] = pr.trebleBand;
        const now   = [this._band(80, 200), this._band(200, 450), this._band(500, 1500), this._band(t0, t1)];
        const total = now[0] * 120 + now[1] * 250 + now[2] * 1000 + now[3] * (t1 - t0);
        const level = 10 * Math.log10(total);
        if (!isFinite(level) || level < -120) return;   // silence, or volume at 0

        this._floor = Math.min(level, this._floor + EQ_FLOOR_RISE);
        this._trebleFloor = Math.min(10 * Math.log10(now[3]), this._trebleFloor + EQ_FLOOR_RISE);
        if (level < this._floor + pr.gate) return;       // pause between words, only noise

        this._ticks++;
        const k = Math.max(1 / this._ticks, 1 / pr.avgTicks);
        this._avg = this._avg ? this._avg.map((v, i) => v + k * (now[i] - v)) : now;
        this._update();
    }

    /** Derive the filter gains from the measured voice and the tone setting. */
    _update() {
        if (!this._avg || this._ticks < EQ_MIN_TICKS) return;

        const pr = this._profile;
        const [b, l, m, h] = this._avg;
        const rel    = (p) => 10 * Math.log10(p / m);
        const clamp  = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        const bass   = clamp(pr.limitBass   - this.tone - rel(b), -pr.maxCutBass, 0);
        const lowmid = clamp(pr.limitLowmid - this.tone - rel(l), -pr.maxCutLowmid, 0);

        // Treble that hardly rises above its own floor is noise: do not boost it
        let maxBoost = pr.maxBoostTreble;
        if (pr.noiseMargin) maxBoost = clamp(10 * Math.log10(h) - this._trebleFloor - pr.noiseMargin, 0, maxBoost);
        let treble = clamp(pr.limitTreble + this.tone / 2 - rel(h), 0, maxBoost);
        if (pr.darkCutsTreble) treble += Math.min(0, this.tone);

        const lin    = (dB) => Math.pow(10, dB / 10);
        const width  = pr.trebleBand[1] - pr.trebleBand[0];
        const before = b * 120 + l * 250 + m * 1000 + h * width;
        const after  = b * 120 * lin(bass) + l * 250 * lin(lowmid) + m * 1000 + h * width * lin(treble);
        const makeup = clamp(10 * Math.log10(before / after), 0, EQ_MAKEUP_MAX);

        this._apply(bass, lowmid, treble, makeup);
    }
}

window.AutoEQ = AutoEQ;
