/**
 * ka9q-rmnoise-worklet.js — RMNoise AudioWorklet processor
 * HB9VQQ Edition — Phase 4b
 *
 * Runs on the real-time audio thread.  Receives matched (original, denoised)
 * frame pairs via MessagePort, aligned by frame number, then upsamples from
 * INPUT_RATE (12 kHz) to the AudioContext rate and mixes according to mixRatio.
 *
 * Echo-free guarantee: origMap and denMap store frames keyed by the wire-
 * protocol frameNumber.  A pair is only committed to the output queues once
 * BOTH sides have arrived for the same frameNum.  origOut[i] and denOut[i]
 * therefore always correspond to identical audio content — one original,
 * one denoised — so mixing them at any ratio produces no comb-filter echo.
 *
 * MessagePort protocol (from main thread):
 *   { type: 'orig',   frameNum: Number,  samples: Float32Array }  — from rmnoise.js send loop
 *   { type: 'den',    frameNum: Number,  samples: Float32Array }  — from rmnoise.js dc.onmessage
 *   { type: 'mix',    value: number }     — 0.0 (all original) … 1.0 (all denoised)
 *   { type: 'bypass', value: boolean }    — true → pass original regardless of mix
 *   { type: 'reset' }                     — on disconnect: clear all queues and state
 */

'use strict';

const INPUT_RATE   = 12000;   // ka9q-web PCM rate for SSB/CW (the only modes where RMNoise runs)
const DEN_RATE     = 8000;    // RMNoise wire protocol rate — den frames arrive at this rate
const PAIR_MAP_MAX = 256;     // max unmatched frames in each map before eviction

// AI model lookahead compensation — mirrors rmnoise.com audio-mixer-processor2.js exactly.
// Their delaySamples8k=300, upsampleLookaheadSamples=10 → delay48k=(300+10)*6=1860 samples.
// The AI model processes audio with a 300-sample lookahead at 8kHz (= 37.5ms).
// Without compensating delay on the orig side, blending orig (undelayed) with
// denoised (effectively delayed 37.5ms by the AI) produces echo at exactly 37.5ms.
const DELAY_8K   = 300;   // AI lookahead in 8kHz samples (from their delaySamples8k)
const DELAY_UPSAMPLE_LOOKAHEAD = 10;  // from their upsampleLookaheadSamples
// orig delay at 48kHz = (DELAY_8K + DELAY_UPSAMPLE_LOOKAHEAD) * (48000/8000) = 1860 samples
const ORIG_DELAY_48K = (DELAY_8K + DELAY_UPSAMPLE_LOOKAHEAD) * (48000 / DEN_RATE);  // 1860

// Upsampler filter: Kaiser-windowed sinc, UP_HALF input samples on each side.
// RMNoise audio ends at 3 kHz (send-path LPF); its first image at 8 kHz input
// rate starts at 8 - 3 = 5 kHz.  20 taps reach about 80 dB there.
const UP_HALF   = 10;
const UP_BETA   = 7.86;
const UP_PHASES = 1024;   // table steps between two input samples (interpolated)

// SincUpsampler delays by UP_HALF input samples: 60 samples @ 48kHz for den, 40
// for orig.  Delay orig by the difference so both stay aligned.
const UPSAMPLER_SKEW_48K = UP_HALF * (48000 / DEN_RATE - 48000 / INPUT_RATE);  // 20

// Total orig delay at the actual AudioContext rate
const ORIG_DELAY = Math.round((ORIG_DELAY_48K + UPSAMPLER_SKEW_48K) * sampleRate / 48000);

/**
 * LookaheadDelay — delays a stream by a fixed number of samples.
 * Mirrors LookaheadDelay in rmnoise.com audio-mixer-processor2.js exactly.
 * Pre-filled with silence; on each call returns the delayed output.
 */
class LookaheadDelay {
    constructor(numSamples) {
        this.buf = new Float32Array(numSamples);
    }

    // Delay input frame by buf.length samples.
    // Correctly handles any frame size — including frame.length > buf.length.
    delay(frame) {
        const n    = frame.length;
        const dLen = this.buf.length;
        const out  = new Float32Array(n);

        // out[i] = buf[i]        for i < dLen  (from delay buffer)
        //        = frame[i-dLen] for i >= dLen  (from current frame)
        for (let i = 0; i < n; i++) {
            out[i] = i < dLen ? this.buf[i] : frame[i - dLen];
        }

        // Update delay buffer with the last dLen samples of (buf + frame)
        if (n >= dLen) {
            this.buf.set(frame.subarray(n - dLen));
        } else {
            this.buf.copyWithin(0, n);
            this.buf.set(frame, dLen - n);
        }

        return out;
    }
}

// Coefficient table: row p holds the 2*UP_HALF taps for a read position p/UP_PHASES
// of the way from one input sample to the next.  Each row sums to 1.
const UP_TABLE = (() => {
    const taps = 2 * UP_HALF;
    const t    = new Float32Array((UP_PHASES + 1) * taps);
    const i0   = (x) => {   // modified Bessel function, order 0
        let sum = 1, term = 1;
        for (let k = 1; k < 30; k++) {
            term *= (x / (2 * k)) * (x / (2 * k));
            sum  += term;
        }
        return sum;
    };
    for (let p = 0; p <= UP_PHASES; p++) {
        let sum = 0;
        for (let k = 0; k < taps; k++) {
            const x = k - (UP_HALF - 1) - p / UP_PHASES;   // distance in input samples
            const u = x / UP_HALF;
            const w = Math.abs(u) >= 1 ? 0 : i0(UP_BETA * Math.sqrt(1 - u * u)) / i0(UP_BETA);
            const h = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
            t[p * taps + k] = h * w;
            sum += h * w;
        }
        for (let k = 0; k < taps; k++) t[p * taps + k] /= sum;
    }
    return t;
})();

/**
 * SincUpsampler — windowed-sinc interpolation that is continuous across frames.
 *
 * Keeps the last 2*UP_HALF input samples and the fractional read position between
 * calls: resampling each frame on its own causes a click at every frame boundary
 * (crackling at 20.8 clicks/s), and plain linear interpolation leaves audible
 * images of the voice above 4 kHz.  Costs UP_HALF input samples of delay.
 */
class SincUpsampler {
    constructor(ratio) {
        this.ratio = ratio;   // input rate / output rate
        this.hist  = new Float32Array(2 * UP_HALF);   // tail of the previous frames
        this.pos   = 0;       // read position relative to the start of the new frame
    }

    process(input) {
        const table  = UP_TABLE;   // local reference: this loop runs on the audio thread
        const taps   = 2 * UP_HALF;
        const inLen  = input.length;
        const outLen = Math.max(0, Math.ceil((inLen - this.pos) / this.ratio - 1e-6));
        const out    = new Float32Array(outLen);
        const x      = new Float32Array(taps + inLen);
        x.set(this.hist);
        x.set(input, taps);

        for (let i = 0; i < outLen; i++) {
            const pos  = this.pos + i * this.ratio;
            const idx  = Math.floor(pos);
            const ph   = (pos - idx) * UP_PHASES;
            const p    = Math.floor(ph);
            const f    = ph - p;
            const row  = p * taps;
            const base = idx + 1;
            let y = 0;
            for (let k = 0; k < taps; k++) {
                const c = table[row + k];
                y += x[base + k] * (c + f * (table[row + taps + k] - c));
            }
            out[i] = y;
        }

        // max(): rounding may leave a tiny negative position, which would index x[-1..]
        this.pos = Math.max(0, this.pos + outLen * this.ratio - inLen);
        this.hist.set(x.subarray(inLen));
        return out;
    }
}

class RMNoiseProcessor extends AudioWorkletProcessor {
    constructor() {
        super();

        // Frame-number keyed stores (Number keys, Float32Array at INPUT_RATE values)
        this._origMap = new Map();
        this._denMap  = new Map();

        // Output queues at AudioContext sample rate (e.g. 48 000 Hz)
        // These grow only when a matched pair is committed, so they stay in lock-step.
        this._origOut = new Float32Array(0);
        this._denOut  = new Float32Array(0);

        // Resampling ratios
        // orig: INPUT_RATE (12kHz) → sampleRate (48kHz), ratio = 12000/48000 = 0.25
        // den:  DEN_RATE   (8kHz)  → sampleRate (48kHz), ratio = 8000/48000  = 0.1667
        this._origUp = new SincUpsampler(INPUT_RATE / sampleRate);   // orig: 12kHz → 48kHz
        this._denUp  = new SincUpsampler(DEN_RATE   / sampleRate);   // den:   8kHz → 48kHz

        // AI lookahead compensation: delay orig by ORIG_DELAY samples (1880 @ 48kHz)
        // to match the AI model's built-in lookahead of 300 samples @ 8kHz.
        // Without this, orig is 37.5ms ahead of denoised → echo at exactly 37.5ms.
        this._origDelay = new LookaheadDelay(ORIG_DELAY);

        // Mix state
        this._mix    = 1.0;    // 0.0 = all original, 1.0 = all denoised
        this._bypass = false;

        // Priming: don't output until we have 250 ms of denoised buffered
        this._primed      = false;
        this._primeTarget = Math.round(0.25 * sampleRate);   // samples at ctx rate

        this.port.onmessage = (e) => this._onMsg(e.data);
    }

    // ── MessagePort handler (runs on audio thread) ─────────────────────────────

    _onMsg(msg) {
        switch (msg.type) {
            case 'orig':
                this._origMap.set(msg.frameNum, msg.samples);
                this._tryMatch();
                break;

            case 'den':
                this._denMap.set(msg.frameNum, msg.samples);
                this._tryMatch();
                break;

            case 'mix':
                this._mix = typeof msg.value === 'number' ? msg.value : 1.0;
                break;

            case 'bypass':
                this._bypass = !!msg.value;
                break;

            case 'reset':
                this._origMap.clear();
                this._denMap.clear();
                this._origOut = new Float32Array(0);
                this._denOut  = new Float32Array(0);
                this._primed  = false;
                this._origUp = new SincUpsampler(INPUT_RATE / sampleRate);
                this._denUp  = new SincUpsampler(DEN_RATE   / sampleRate);
                this._origDelay = new LookaheadDelay(ORIG_DELAY);
                break;

            case 'debug':
                this.port.postMessage({
                    type:      'debugReply',
                    origOut:   this._origOut.length,
                    denOut:    this._denOut.length,
                    origMap:   this._origMap.size,
                    denMap:    this._denMap.size,
                    primed:    this._primed,
                    mix:       this._mix,
                    sampleRate: sampleRate,
                });
                break;
        }
    }

    // ── Pair matching ──────────────────────────────────────────────────────────
    //
    // Iterate origMap in insertion order (= frameNum ascending).  For each
    // frame that also has a matching entry in denMap, upsample both from
    // INPUT_RATE to ctx rate and append to the output queues.
    //
    // Because frames arrive chronologically (network RTT is stable enough that
    // the server never reorders frames), origMap insertion order matches frame
    // number order.  The output queues therefore grow in monotonic frame order.

    _tryMatch() {
        for (const [fn, orig] of this._origMap) {
            if (!this._denMap.has(fn)) continue;

            const den = this._denMap.get(fn);
            this._origMap.delete(fn);
            this._denMap.delete(fn);

            // Upsample den (8kHz→48kHz) and orig (12kHz→48kHz) using separate ratios
            const denUp  = this._denUp.process(den);
            const origUp = this._origUp.process(orig);

            // Apply AI lookahead delay to orig (ORIG_DELAY). Net offset to den: 1860 samples @ 48kHz = 38.75ms.
            // Compensates for the AI model's built-in 300-sample lookahead @ 8kHz
            // so orig and denoised are time-aligned when blended.
            const origDelayed = this._origDelay.delay(origUp);

            const mergeOrig = new Float32Array(this._origOut.length + origDelayed.length);
            mergeOrig.set(this._origOut);
            mergeOrig.set(origDelayed, this._origOut.length);
            this._origOut = mergeOrig;

            const mergeDen = new Float32Array(this._denOut.length + denUp.length);
            mergeDen.set(this._denOut);
            mergeDen.set(denUp, this._denOut.length);
            this._denOut = mergeDen;
        }

        // Evict stale unmatched entries to bound memory.
        // A frame is "stale" if it has been waiting longer than PAIR_MAP_MAX frames.
        // This can happen if the server drops a frame on one side.
        if (this._origMap.size > PAIR_MAP_MAX) {
            const stale = this._origMap.keys().next().value;
            this._origMap.delete(stale);
        }
        if (this._denMap.size > PAIR_MAP_MAX) {
            const stale = this._denMap.keys().next().value;
            this._denMap.delete(stale);
        }
    }

    // ── Real-time audio output ─────────────────────────────────────────────────

    process(inputs, outputs) {
        const out = outputs[0];
        if (!out || !out[0]) return true;
        const ch = out[0];
        const N  = ch.length;   // 128 samples per block

        // Priming: wait until we have enough denoised to absorb network jitter
        if (!this._primed) {
            if (this._denOut.length >= this._primeTarget) {
                this._primed = true;
            } else {
                return true;   // output silence while filling
            }
        }

        // Bypassed: worklet outputs silence, pcm-player plays raw audio through gainNode.
        if (this._bypass) {
            // Drain queues to prevent backlog building during bypass
            if (this._origOut.length >= N) this._origOut = this._origOut.subarray(N);
            if (this._denOut.length  >= N) this._denOut  = this._denOut.subarray(N);
            return true;   // ch stays zero-filled = silence
        }

        const mix = this._mix;

        if (mix >= 1.0) {
            // 100% denoised — fast path, no blend
            if (this._denOut.length >= N) {
                ch.set(this._denOut.subarray(0, N));
                this._denOut  = this._denOut.subarray(N);
                // Drain origOut in lock-step to maintain queue alignment
                if (this._origOut.length >= N) this._origOut = this._origOut.subarray(N);
            }
        } else if (mix <= 0.0) {
            // 100% original — fast path, no blend
            if (this._origOut.length >= N) {
                ch.set(this._origOut.subarray(0, N));
                this._origOut = this._origOut.subarray(N);
                if (this._denOut.length >= N) this._denOut = this._denOut.subarray(N);
            }
        } else {
            // Blend — only when both queues have data
            if (this._origOut.length >= N && this._denOut.length >= N) {
                for (let i = 0; i < N; i++) {
                    ch[i] = this._origOut[i] * (1.0 - mix) + this._denOut[i] * mix;
                }
                this._origOut = this._origOut.subarray(N);
                this._denOut  = this._denOut.subarray(N);
            }
            // else: output silence (both queues must starve simultaneously — rare)
        }

        return true;
    }
}

registerProcessor('rmnoise-processor', RMNoiseProcessor);
