// varac-map.js — HB9VQQ fork
// Map for the VarAC window (varac-panel.js): the heard stations with a known locator, coloured by SNR, and the
// receiver (callsign and locator from station-config.js). The view fits all of them. world-map.json holds land and borders (Natural Earth, public domain) as SVG paths in Mercator
// units, 20 per degree of longitude, and is loaded when the map is opened for the first time.

window.VaracMap = class VaracMap {
  static W = 524; static H = 320;
  static LEVELS = [[0, '#7dff8a', '0 dB and above'], [-10, '#ffd060', '-10 to -1 dB'],
                   [-Infinity, '#ff8a5c', 'below -10 dB']];
  static NO_SNR = '#8fa6bb';

  constructor(el, onPick, isTuned) {
    this._el = el; this._onPick = onPick; this._isTuned = isTuned; this._points = []; this._shown = '';
    el.innerHTML = `
      <div class="vmap-view"><svg class="vmap-land"><path/><path/></svg>
        <svg class="vmap-dots" viewBox="0 0 ${VaracMap.W} ${VaracMap.H}"></svg></div>
      <div class="vmap-legend"></div>`;
    [this._land, this._dots] = el.querySelectorAll('svg');
    this._legend = el.querySelector('.vmap-legend');
    this._dots.addEventListener('click', e => {
      const p = this._points[e.target.closest('g')?.dataset.i];
      if (p?.s) this._onPick(p.s);
    });
  }

  // Centre of a locator with 4 or 6 characters in map units, null if it is not one
  static position(loc) {
    if (!/^[A-R]{2}\d{2}([A-X]{2})?$/i.test(loc || '')) return null;
    const c = [...loc.toUpperCase()].map((ch, i) => i === 2 || i === 3 ? +ch : ch.charCodeAt(0) - 65);
    const lon = c[0] * 20 - 180 + c[2] * 2 + (c.length > 4 ? (c[4] + 0.5) / 12 : 1);
    const lat = Math.max(-80, Math.min(84, c[1] * 10 - 90 + c[3] + (c.length > 4 ? (c[5] + 0.5) / 24 : 0.5)));
    return [(lon + 180) * 20, (180 - 180 / Math.PI * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))) * 20];
  }

  async _loadLand() {
    if (this._loading) return;
    this._loading = true;
    try {
      const r = await fetch('world-map.json');
      if (!r.ok) throw new Error(r.status);
      const w = await r.json();
      const [land, borders] = this._land.children;
      land.setAttribute('d', w.land);
      borders.setAttribute('d', w.borders);
    } catch (e) {
      console.warn('varac-map: no world-map.json', e);       // the stations show without it
      setTimeout(() => { this._loading = false; }, 30000);
    }
  }

  // rows: stations of the tuned band, all: of every band, both newest first
  draw(rows, all, now) {
    this._loadLand();
    const base = call => call.split('-')[0];
    const locs = new Map(), stations = new Map();
    for (const s of all) if (!locs.has(base(s.call)) && VaracMap.position(s.loc)) locs.set(base(s.call), s.loc);
    for (const s of rows) {
      const call = base(s.call), known = stations.get(call);
      if (!known) stations.set(call, { s, call, loc: locs.get(call), snr: s.snr, info: s.info });
      else { known.snr ??= s.snr; known.info ||= s.info; }
    }
    const points = [...stations.values()].filter(p => p.loc);
    for (const p of points) {
      p.min = Math.max(0, Math.round((now - p.s.time) / 60));
      p.title = [p.call, p.loc, p.snr == null ? '' : (p.snr > 0 ? '+' : '') + p.snr + ' dB', p.min + ' min ago', p.info]
        .filter(Boolean).join(', ') + (this._isTuned(p.s) ? '' : '. Click to tune');
    }
    const { callsign: call, locator: loc } = typeof STATION_CONFIG === 'undefined' ? {} : STATION_CONFIG;
    const home = VaracMap.position(loc) ? [{ call, loc, title: `${call}, ${loc}, this receiver` }] : [];
    this._points = [...home, ...points];
    const shown = JSON.stringify([points.map(p => [p.title, p.loc]), stations.size]);
    if (shown === this._shown) return;
    this._shown = shown;
    this._place(this._points);
    this._drawLegend(points, stations.size - points.length);
  }

  _place(points) {
    const { W, H } = VaracMap;
    const pos = points.map(p => VaracMap.position(p.loc));
    const box = pos.length ? pos : [VaracMap.position('IM55'), VaracMap.position('KP25')];   // Europe
    const xs = box.map(p => p[0]), ys = box.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    // Map units per pixel: room for the labels at the edge, at least 30 degrees and at most the world wide
    const k = Math.min(7200 / W, Math.max(600 / W, (x1 - x0) / (W - 130), (y1 - y0) / (H - 50)));
    const fit = (mid, size) => Math.max(0, Math.min(7200 - size, mid - size / 2));
    const left = fit((x0 + x1) / 2, W * k), top = fit((y0 + y1) / 2, H * k);
    this._land.setAttribute('viewBox', [left, top, W * k, H * k].join(' '));

    const dots = pos.map(([x, y]) => [(x - left) / k, (y - top) / k]);
    const taken = dots.map(([x, y]) => [x - 6, y - 6, x + 6, y + 6]);
    const svg = (tag, attrs) => {
      const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const a in attrs) e.setAttribute(a, attrs[a]);
      return e;
    };
    const groups = points.map((p, i) => {
      const [x, y] = dots[i], w = p.call.length * 6.7, g = svg('g', { 'data-i': i });
      g.appendChild(svg('title')).textContent = p.title;
      g.append(svg('circle', { cx: x, cy: y, r: 10, class: 'vmap-hit' }),
               p.s ? svg('circle', { cx: x, cy: y, r: 4.5, fill: VaracMap._color(p.snr) })
                 : svg('path', { d: `M${x},${y - 7}l7,7-7,7-7-7z` }));
      if (!p.s) g.setAttribute('class', 'vmap-home');
      else if (this._isTuned(p.s)) g.style.cursor = 'default';
      // The label goes right, left, above or below the dot; without room only the tooltip names the station
      const free = [[x + 8, y - 6], [x - 8 - w, y - 6], [x - w / 2, y - 19], [x - w / 2, y + 7]].find(([lx, ly]) =>
        lx >= 2 && lx + w <= W - 2 && ly >= 0 && ly + 12 <= H
        && !taken.some((t, j) => j !== i && lx < t[2] && lx + w > t[0] && ly < t[3] && ly + 12 > t[1]));
      if (free) {
        taken.push([free[0], free[1], free[0] + w, free[1] + 12]);
        g.appendChild(svg('text', { x: free[0], y: free[1] + 10 })).textContent = p.call;
      }
      return g;
    });
    this._dots.replaceChildren(...groups.reverse());         // the newest on top
  }

  static _color(snr) {
    return snr == null ? VaracMap.NO_SNR : VaracMap.LEVELS.find(l => snr >= l[0])[1];
  }

  _drawLegend(points, missing) {
    const items = VaracMap.LEVELS.map(l => [l[1], l[2]]);
    if (points.some(p => p.snr == null)) items.push([VaracMap.NO_SNR, 'no SNR']);
    this._legend.replaceChildren(...items.map(([color, text]) => {
      const e = document.createElement('span'), dot = e.appendChild(document.createElement('i'));
      dot.style.background = color;
      e.append(text);
      return e;
    }));
    if (missing) {
      const e = this._legend.appendChild(document.createElement('span'));
      e.textContent = missing + ' without locator';
      e.title = 'CQ calls and messages carry no locator, only beacons do';
    }
  }
};
