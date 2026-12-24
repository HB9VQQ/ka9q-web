/**
 * sam-side.js — picks the cleaner sideband in SAM
 * HB9VQQ Edition
 *
 * Both sidebands of an AM station carry the same audio, mirrored around the
 * carrier.  SidebandPicker compares the two halves of the received spectrum:
 * power that has no counterpart on the other side is interference.
 * SamSide narrows the filter to one sideband while that gives a clearly better
 * signal-to-noise ratio, and goes back to both otherwise: with a clean channel
 * both sidebands together are up to 3 dB better than one.
 */

'use strict';

const SIDE_CARRIER_HZ  = 100;    // the filter must keep the carrier for the PLL
const SIDE_SKIP_HZ     = 300;    // ignored around the carrier (its own skirt)
const SIDE_MAX_BIN_HZ  = 250;    // coarser spectra can't separate the sidebands
const SIDE_CARRIER_DB  = 10;     // carrier above the median of the passband
const SIDE_AVG_S       = 5;      // averaging time of the spectrum
const SIDE_WARMUP_S    = 4;      // measuring time after tuning before any decision
const SIDE_EXCESS      = 1.6;    // power ratio of mirrored bins that counts as different
const SIDE_SAME_CORR   = 0.5;    // mirrored bins correlated like this carry the same audio
const SIDE_ENTER       = 2;      // power ratio (3 dB) to leave "both" or to change sides
const SIDE_LEAVE       = 1;      // below this, one sideband is no better than both
const SIDE_ENTER_S     = 2;
const SIDE_LEAVE_S     = 5;
const SIDE_CLEAN       = 1000;   // 30 dB: interference is inaudible, use both sidebands
const SIDE_RESEND_MS   = 2000;   // repeat the edges if the server reports others

class SidebandPicker {
    constructor() {
        this.reset();
    }

    reset() {
        this.side   = 'both';    // 'both' | 'upper' | 'lower'
        this.gain   = 0;         // dB, gain of the better sideband over both
        this.status = 'measuring';
        this._key   = '';
        this._pend  = null;
    }

    /**
     * @param {Float32Array} dB      spectrum
     * @param {number}       lowHz   frequency of the first bin
     * @param {number}       binHz   bin width
     * @param {number}       freqHz  tuned frequency
     * @param {number}       widthHz width of one sideband
     * @param {number}       now     time in s
     * @returns {string} the sideband to use
     */
    update(dB, lowHz, binHz, freqHz, widthHz, now) {
        const from = Math.floor((freqHz - widthHz - lowHz) / binHz) - 3;
        const to   = Math.ceil((freqHz + widthHz - lowHz) / binHz) + 3;
        if (!(binHz > 0) || binHz > SIDE_MAX_BIN_HZ || from < 0 || to >= dB.length) {
            this.status = 'zoom';
            this._key = '';      // keep the side, measure again when the view fits
            return this.side;
        }
        const key = [lowHz, binHz, freqHz, widthHz, dB.length].join();
        if (key !== this._key) {
            this._key   = key;
            this._from  = from;
            this._n     = to - from + 1;
            this._mean  = new Float64Array(this._n);
            this._floor = 0;
            this._pairs = null;
            this._start = now;
            this._last  = now;
            this._count = 0;
            this._pend  = null;
        }
        const dt = Math.max(0, now - this._last);
        this._last = now;
        this._count++;
        const a = Math.max(1 / this._count, 1 - Math.exp(-dt / SIDE_AVG_S));

        const p = new Float64Array(this._n);
        for (let i = 0; i < this._n; i++) {
            p[i] = Math.pow(10, dB[from + i] / 10);
            if (!isFinite(p[i])) return this.side;   // no data, e.g. right after a zoom
            this._mean[i] += a * (p[i] - this._mean[i]);
        }
        const sorted = Float32Array.from(dB).sort();
        this._floor += a * (Math.pow(10, sorted[Math.floor(sorted.length / 10)] / 10) - this._floor);

        const carrier = this._carrier((freqHz - lowHz) / binHz - from, binHz);
        if (carrier === null) {
            this.status = now - this._start < SIDE_WARMUP_S ? 'measuring' : 'no carrier';
            if (this.status === 'no carrier') this._settle('both', SIDE_LEAVE_S, now);
            return this.side;
        }
        this._mirror(p, carrier, binHz, widthHz, a);
        if (now - this._start < SIDE_WARMUP_S) {
            this.status = 'measuring';
            return this.side;
        }
        this._decide(now);
        return this.side;
    }

    /** Position of the carrier in bins, null if there is none. */
    _carrier(expected, binHz) {
        const m = this._mean;
        const r = Math.max(2, Math.round(200 / binHz));
        let k = Math.round(expected);
        const lo = Math.max(1, k - r), hi = Math.min(this._n - 2, k + r);
        for (let i = lo; i <= hi; i++) if (m[i] > m[k]) k = i;
        const median = Array.from(m).sort((x, y) => x - y)[this._n >> 1];
        if (m[k] < median * Math.pow(10, SIDE_CARRIER_DB / 10)) return null;
        const l = Math.log(m[k - 1]), c = Math.log(m[k]), h = Math.log(m[k + 1]);
        const d = 0.5 * (l - h) / (l - 2 * c + h);
        return k + (isFinite(d) ? Math.max(-0.5, Math.min(0.5, d)) : 0);
    }

    /** Statistics of every pair of mirrored bins. */
    _mirror(p, carrier, binHz, widthHz, a) {
        const first = Math.ceil(Math.max(SIDE_SKIP_HZ / binHz, 3));
        const n     = Math.floor(widthHz / binHz) - first + 1;
        if (!this._pairs || this._pairs.length !== n) {
            this._pairs = Array.from({ length: Math.max(0, n) },
                () => ({ u: 0, l: 0, pu: NaN, pl: NaN, uu: 0, ll: 0, ul: 0 }));
        }
        const at = (x) => {
            const i = Math.max(0, Math.min(this._n - 2, Math.floor(x)));
            return p[i] + (x - i) * (p[i + 1] - p[i]);
        };
        this._pairs.forEach((q, i) => {
            const u = at(carrier + first + i), l = at(carrier - first - i);
            q.u  += a * (u - q.u);
            q.l  += a * (l - q.l);
            // Do both sides change together from one spectrum to the next?
            const du = Math.log(u / q.pu), dl = Math.log(l / q.pl);
            q.pu = u;
            q.pl = l;
            if (!isFinite(du) || !isFinite(dl)) return;   // first spectrum
            q.uu += a * (du * du - q.uu);
            q.ll += a * (dl * dl - q.ll);
            q.ul += a * (du * dl - q.ul);
        });
    }

    _decide(now) {
        let signal = 0, up = 0, low = 0;
        for (const q of this._pairs) {
            signal += Math.max(0, Math.min(q.u, q.l) - this._floor);
            // Selective fading also makes one side stronger, but then both still move
            // together from one spectrum to the next. Interference does not.
            const r   = q.uu > 0 && q.ll > 0 ? q.ul / Math.sqrt(q.uu * q.ll) : 0;
            const own = Math.max(0, Math.min(1, (SIDE_SAME_CORR - r) / 0.25));
            if (q.u > SIDE_EXCESS * q.l) up  += (q.u - q.l) * own;
            if (q.l > SIDE_EXCESS * q.u) low += (q.l - q.u) * own;
        }
        const noise = this._floor * this._pairs.length;
        // The audio of the two sidebands adds in voltage, their noise in power
        const both  = 2 * noise + up + low;
        const gain  = { upper: both / (4 * (noise + up)), lower: both / (4 * (noise + low)) };
        const best  = gain.upper > gain.lower ? 'upper' : 'lower';
        const clean = 4 * signal > SIDE_CLEAN * both;
        this.gain   = 10 * Math.log10(gain[best]);
        this.status = 'ok';

        if (this.side === 'both') {
            this._settle(!clean && gain[best] > SIDE_ENTER ? best : 'both', SIDE_ENTER_S, now);
        } else if (gain[best] > SIDE_ENTER && best !== this.side &&
                   gain[best] > SIDE_ENTER * gain[this.side]) {
            this._settle(best, SIDE_ENTER_S, now);
        } else {
            this._settle(gain[this.side] < SIDE_LEAVE ? 'both' : this.side, SIDE_LEAVE_S, now);
        }
    }

    /** Change to a side only if it is wanted for some time without interruption. */
    _settle(side, seconds, now) {
        if (side === this.side) {
            this._pend = null;
        } else if (!this._pend || this._pend.side !== side) {
            this._pend = { side, since: now };
        } else if (now - this._pend.since >= seconds) {
            this.side  = side;
            this._pend = null;
        }
    }
}

class SamSide {
    /**
     * @param {function(number, number)} setEdges    sends the filter edges in Hz
     * @param {function()}               onChange    the display needs an update
     * @param {function(string|null)}    startStation  separate two stations and play this
     *                                                 one ('a' | 'b'), null: back to SAM
     */
    constructor(setEdges, onChange, startStation) {
        this.picker    = new SidebandPicker();
        this.choice    = localStorage.getItem('samSide') || 'auto';   // auto|both|upper|lower
        this.active    = false;
        this._full     = { low: -5000, high: 5000 };
        this._setEdges = setEdges;
        this._onChange = onChange;
        this._startStation = startStation;
        this.station   = null;   // only for the current frequency, not saved
        this._freq     = null;
        this._applied  = 'both';
        this._sentAt   = 0;
    }

    get side() {
        if (this.station) return 'both';
        return this.choice === 'auto' ? this.picker.side : this.choice;
    }

    get edges() {
        return {
            low:  this.side === 'upper' ? -SIDE_CARRIER_HZ : this._full.low,
            high: this.side === 'lower' ?  SIDE_CARRIER_HZ : this._full.high,
        };
    }

    /** A mode was selected: the server starts it with its default filter. */
    setMode(mode) {
        if (this.station) {
            this.station = null;
            this._startStation(null, mode);
        }
        this.active = mode === 'sam';
        this._full  = { low: -5000, high: 5000 };
        this.picker.reset();
        this._applied = 'both';
        this._sentAt  = 0;
        if (this.active) this._apply();
        this._onChange();
    }

    /** @param {string} station  'a' | 'b', '' for normal SAM */
    setStation(station) {
        if (station) {
            this.station  = station;
            this._applied = 'both';
            this._startStation(station, 'sam');
            this._setEdges(this._full.low, this._full.high);
        } else if (this.station) {
            this._leaveStation();
        }
        this._onChange();
    }

    setChoice(choice) {
        this.choice = choice;
        localStorage.setItem('samSide', choice);
        this.picker.reset();
        if (this.active) this._apply();
        this._onChange();
    }

    /** Back to normal SAM: the server starts it with its default filter. */
    _leaveStation() {
        this.station  = null;
        this._applied = 'both';
        this._startStation(null, 'sam');
        this._setEdges(this._full.low, this._full.high);
    }

    /** The user set the filter by hand. Returns the edges to use. */
    userEdges(low, high) {
        if (this.station) {      // both sidebands are needed
            const w = Math.max(-low, high, 2 * SIDE_SKIP_HZ);
            this._full = { low: -w, high: w };
            return this.edges;
        }
        const one = high < SIDE_SKIP_HZ ? 'lower' : low > -SIDE_SKIP_HZ ? 'upper' : null;
        if (one) {
            const w = Math.max(-low, high, 2 * SIDE_SKIP_HZ);
            this._full = { low: -w, high: w };
            if (one !== this.side) {
                this.choice = one;
                localStorage.setItem('samSide', one);
            }
        } else {
            this._full = { low, high };
            if (this.choice !== 'auto') {
                this.choice = 'both';
                localStorage.setItem('samSide', 'both');
            }
            this.picker.reset();
        }
        this._applied = this.side;
        this._sentAt  = Date.now();
        this._onChange();
        return this.edges;
    }

    /** Called with every spectrum; reported = filter edges the server says it uses. */
    onSpectrum(dB, lowHz, binHz, freqHz, reported) {
        if (!this.active) return;
        if (freqHz !== this._freq) {
            this._freq = freqHz;
            this.picker.reset();
            if (this.station) {  // the choice belongs to the stations of the old frequency
                this._leaveStation();
                this._onChange();
            }
        }
        if (this.station) return;
        if (this.choice === 'auto') {
            const width = Math.min(-this._full.low, this._full.high);
            this.picker.update(dB, lowHz, binHz, freqHz, width, Date.now() / 1000);
        }
        const want = this.edges;
        if (this.side !== this._applied) {
            this._apply();
            this._onChange();
        } else if (this.side !== 'both' && Date.now() - this._sentAt > SIDE_RESEND_MS &&
                   (Math.abs(reported.low - want.low) > 1 || Math.abs(reported.high - want.high) > 1)) {
            this._apply();       // e.g. after a reconnect
        }
    }

    _apply() {
        if (this.side === 'both' && this._applied === 'both') return;
        this._applied = this.side;
        this._sentAt  = Date.now();
        this._setEdges(this.edges.low, this.edges.high);
    }

    describe() {
        if (this.choice !== 'auto') return '';
        const p = this.picker;
        if (p.status === 'zoom')       return 'Zoom in: both sidebands must be visible to compare them';
        if (p.status === 'measuring')  return 'Comparing the sidebands ...';
        if (p.status === 'no carrier') return 'No carrier found';
        if (p.side === 'both')         return 'Neither sideband is clearly cleaner: using both';
        return `Interference on the ${p.side === 'upper' ? 'lower' : 'upper'} side: using the ${p.side} sideband`;
    }
}

/** One sideband has half the voltage of both. */
function samSideMakeup(low, high) {
    return low > -SIDE_SKIP_HZ || high < SIDE_SKIP_HZ ? 2 : 1;
}

if (typeof window !== 'undefined') {
    window.SamSide       = SamSide;
    window.samSideMakeup = samSideMakeup;
}
if (typeof module !== 'undefined') module.exports = { SidebandPicker, SamSide, samSideMakeup };
