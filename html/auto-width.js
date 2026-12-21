/**
 * auto-width.js — narrows the SSB filter while a neighbour reaches into it
 * HB9VQQ Edition
 *
 * Looks at the received spectrum around the tuned frequency.  If a station above
 * the passband reaches into it, the upper filter edge moves to the dip between
 * that station and the wanted voice.  When the neighbour is gone, the filter
 * opens again to the edge set by the user, never wider.
 *
 * The lower edge stays: a neighbour on that side cannot be told from the bass
 * of the wanted voice.
 *
 * All positions are audio frequencies: Hz from the dial towards the sideband.
 */

'use strict';

const AW_TICK_MS      = 250;
const AW_AVG_S        = 5;      // averaging time of the spectrum
const AW_MAX_BIN_HZ   = 160;    // zoomed out further, the dip cannot be resolved
const AW_HIGH_MIN     = 1800;   // the upper edge never goes below
const AW_BEYOND       = [600, 1200];  // Hz above the edge: a neighbour is present here, the wanted voice is not
const AW_SMOOTH_HZ    = 200;    // width of the smoothing window
const AW_STEP_HZ      = 50;
const AW_ABOVE_NOISE  = 3;      // dB, neighbour above the noise floor (its weak middle range, averaged)
const AW_SPLATTER_DB  = 20;     // dB, weaker than this below the passband it is splatter
const AW_DIP_DB       = 6;      // dB, neighbour above the dip
const AW_DIP_TOL_DB   = 3;      // dB, take the outermost position this close to the dip
const AW_MIN_CHANGE   = 200;    // Hz
const AW_NARROW_TICKS = 6;      // 1.5 s
const AW_WIDEN_TICKS  = 48;     // 12 s, longer than a pause in speech

/**
 * Upper filter edge that keeps a neighbour out.
 * @param {function(number): number} level  smoothed level in dB at an audio frequency
 * @param {number} noise  noise floor in dB
 * @param {number} edge   edge set by the user
 * @returns {number}  edge, or a position down to AW_HIGH_MIN
 */
function awFindEdge(level, noise, edge) {
    const max = (from, to) => {
        let m = -Infinity;
        for (let a = from; a <= to; a += AW_STEP_HZ) m = Math.max(m, level(a));
        return m;
    };
    const beyond = max(edge + AW_BEYOND[0], edge + AW_BEYOND[1]);
    if (!(beyond > noise + AW_ABOVE_NOISE)) return edge;
    if (beyond < max(AW_STEP_HZ, edge) - AW_SPLATTER_DB) return edge;

    let dip = Infinity;
    for (let a = edge; a >= AW_HIGH_MIN; a -= AW_STEP_HZ) dip = Math.min(dip, level(a));
    let at = edge;
    while (at > AW_HIGH_MIN && level(at) > dip + AW_DIP_TOL_DB) at -= AW_STEP_HZ;
    return max(at, edge + AW_BEYOND[1]) >= dip + AW_DIP_DB ? at : edge;
}

class AutoWidth {
    constructor() {
        this.enabled = false;
        this._timer  = null;
        this._clear();
    }

    _clear() {
        this._avg     = null;
        this._bins    = null;
        this._active  = false;       // the server runs with narrowed edges
        this._edges   = null;        // { low, high } in use, audio Hz
        this._pending = null;        // change of the upper edge waiting to be confirmed
        this._sent    = null;
    }

    start() {
        this.enabled = true;
        if (!this._timer) this._timer = setInterval(() => this._tick(), AW_TICK_MS);
    }

    stop() {
        this.enabled = false;
        clearInterval(this._timer);
        this._timer = null;
        this._restore();
        this._clear();
    }

    /** Edges set by the user, or null outside USB/LSB. */
    _userEdges() {
        const mode = (document.getElementById('mode').value || '').toLowerCase();
        if (mode !== 'usb' && mode !== 'lsb') return null;
        const a = Math.abs(parseFloat(document.getElementById('filterLowInput').value));
        const b = Math.abs(parseFloat(document.getElementById('filterHighInput').value));
        if (!isFinite(a) || !isFinite(b)) return null;
        return { mode, low: Math.min(a, b), high: Math.max(a, b) };
    }

    _send(mode, low, high) {
        if (typeof ws === 'undefined' || !ws || ws.readyState !== WebSocket.OPEN) return false;
        ws.send(mode === 'lsb' ? `e:${-high}:${-low}` : `e:${low}:${high}`);
        return true;
    }

    _restore() {
        const user = this._userEdges();
        // After a mode change the server has already loaded the edges of the new mode
        if (this._active && user && user.mode === this._mode) this._send(user.mode, user.low, user.high);
        this._active = false;
    }

    _tick() {
        const s    = spectrum;
        const user = this._userEdges();
        const bins = s.bin_copy;
        if (!user || !bins || !bins.length || !(s.spanHz > 0)) {
            if (this._edges) { this._restore(); this._clear(); }
            return;
        }

        // Retuned, or other edges, zoom, connection: start over
        const key = [user.mode, user.low, user.high, s.frequency].join();
        const view = [s.centerHz, s.spanHz, bins.length].join();
        if (key !== this._key || ws !== this._ws) {
            if (ws === this._ws) this._restore();
            this._clear();
            this._key  = key;
            this._ws   = ws;
            this._mode = user.mode;
            this._edges = { low: user.low, high: user.high };
        }
        if (view !== this._view) { this._avg = null; this._view = view; }

        const hz = s.spanHz / bins.length;
        if (hz > AW_MAX_BIN_HZ || bins === this._bins) return;   // too coarse, or no new data
        this._bins = bins;

        // Average the power per bin
        const k = AW_TICK_MS / 1000 / AW_AVG_S;
        if (!this._avg) {
            this._avg = Float64Array.from(bins, (v) => Math.pow(10, v / 10));
            this._n   = 1;
        } else {
            this._n++;
            const w = Math.max(k, 1 / this._n);
            for (let i = 0; i < bins.length; i++) this._avg[i] += w * (Math.pow(10, bins[i] / 10) - this._avg[i]);
        }
        if (this._n < 4) return;

        const sign  = user.mode === 'lsb' ? -1 : 1;
        const start = s.centerHz - s.spanHz / 2;
        const avg   = this._avg;
        const level = (audio) => {
            const c    = (s.frequency + sign * audio - start) / hz;
            const half = Math.max(1, AW_SMOOTH_HZ / 2 / hz);
            const from = Math.max(0, Math.round(c - half));
            const to   = Math.min(avg.length - 1, Math.round(c + half));
            let sum = 0;
            for (let i = from; i <= to; i++) sum += avg[i];
            return to >= from ? 10 * Math.log10(sum / (to - from + 1)) : -Infinity;
        };

        // Noise floor: lower quartile of the 20 kHz around the station
        const around = [];
        for (let a = -10000; a <= 10000; a += 100) {
            const v = level(a);
            if (isFinite(v)) around.push(v);
        }
        around.sort((x, y) => x - y);
        const noise = around[around.length >> 2];

        this._follow(awFindEdge(level, noise, user.high), user.high);

        const high = this._edges.high;
        if (high !== (this._sent || user.high) && this._send(user.mode, user.low, high)) {
            this._sent   = high;
            this._active = high !== user.high;
        }
    }

    /** Move the edge only when the new position holds for a while. */
    _follow(target, open) {
        const diff = target - this._edges.high;
        if (diff === 0 || (Math.abs(diff) < AW_MIN_CHANGE && target !== open)) {
            this._pending = null;
            return;
        }
        const dir = Math.sign(diff);
        let p = this._pending;
        if (!p || p.dir !== dir) p = this._pending = { dir, ticks: 0, at: target };
        p.ticks++;
        // The smallest change seen meanwhile
        p.at = dir < 0 ? Math.max(p.at, target) : Math.min(p.at, target);
        if (p.ticks >= (dir < 0 ? AW_NARROW_TICKS : AW_WIDEN_TICKS)) {
            this._edges.high = p.at;
            this._pending    = null;
        }
    }

    /** Edges in use as audio Hz, or null while not narrowed. */
    get narrowed() {
        return this._active ? this._edges : null;
    }
}

window.autoWidth = new AutoWidth();
