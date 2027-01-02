// HB9VQQ: continent of a spotter for the region filter. Longest prefix wins. Prefixes follow
// the ITU call sign series and the DXCC list, "DA-DR" is a range of the last character.
// Not listed, because the prefix alone does not decide it: 3Y, TO, most of 4U.
const CONTINENT_PREFIXES = {
  EU: '1A 2 3A 3Z 4N 4O 4U1I 4U1V 5P 5Q 7S 8S 9A 9H AM-AO C3 CQ-CU DA-DR E7 EA-EJ EM-EO ER-ES EU-EW ' +
      'F G HA HB HE-HG HV I J4 JW JX LA-LN LX-LZ M OE-OW OY OZ PA-PI S5 SA-SR SV-SZ T7 TA1 TB1 TC1 ' +
      'TF TK TH TM TP TQ TV UR-UZ YL YM1 YO-YR YT YU Z3 Z6 ZA ZB',
  AF: '3B 3C 3DA 3V 3X 5A 5C-5I 5L-5O 5R-5V 5X-5Z 6A 6B 6O 6V 6W 6Z 7P-7R 7T-7Y 9E-9G 9I 9J 9L 9O-9U ' +
      '9X A2 A8 AM8 AM9 AN8 AN9 AO8 AO9 C5 C8 C9 CN CQ3 CQ9 CR3 CR9 CS3 CS9 CT3 CT9 D2-D6 E3 EA8 EA9 EB8 EB9 ' +
      'EC8 EC9 ED8 ED9 EE8 EE9 EF8 EF9 EG8 EG9 EH8 EH9 EL ET FH FR FT IG9 IH9 J2 J5 S0 S7-S9 SS-SU T5 ' +
      'TJ TL TN TR TT TU TY TZ V5 VQ9 XT Z2 Z8 ZD7-ZD9 ZR-ZU',
  AS: '1S 3W 4J-4L 4P-4S 4X 4Z 5B 6C 6K-6N 7J-7O 7Z 8J-8N 8Q 8T-8Z 9K 9M 9N 9V 9W A4-A7 A9 AP-AW B C4 ' +
      'D7-D9 DS DT E2 E4 EK EP EQ EX-EZ H2 HL-HN HS HZ JA-JV JY OD P3 P5-P9 S2 S3 S6 T6 TA-TC UJ-UQ ' +
      'VR VT-VW XU-XW XX9 XY XZ YA YI YK YM ZC4',
  OC: '3D2 4D-4I 4W 5W 7A-7I 8A-8I 9M6 9M8 9W6 9W8 A3 AH AX C2 DU-DZ E5 E6 FK FO FW H4 KH NH WH P2 ' +
      'T2 T3 T8 TX V6-V8 VH-VN VP6 VZ YB-YH YJ ZK-ZM',
  SA: '3G 4M 4T 5J 5K 8R 9Y 9Z AY AZ CA-CE CP CV-CX FY HC HD HF0 HJ HK L2-L9 LO-LW OA-OC P4 PJ PP-PZ ' +
      'VP8 XQ XR YV-YY ZP ZV-ZZ',
  NA: '4A-4C 4U1U 6D-6J 6Y 8P AA-AG AI-AL C6 CF-CK CL CM CO CY CZ FG FJ FM FP FS H3 H6-H9 HH HI HK0 HO-HR HT ' +
      'HU J3 J6-J8 K N OX PJ5-PJ7 T4 TD TE TG TI V2-V4 VA-VG VO VP2 VP5 VP9 VX VY W XA-XP YN YS YV0 ZF',
  AN: 'CE9 RI1AN'
};
const _continentOf = new Map();
for (const [continent, list] of Object.entries(CONTINENT_PREFIXES)) {
  for (const item of list.split(' ')) {
    const [from, to = from] = item.split('-');
    for (let c = from.charCodeAt(from.length - 1); c <= to.charCodeAt(to.length - 1); c++)
      _continentOf.set(from.slice(0, -1) + String.fromCharCode(c), continent);
  }
}
/** The part of a callsign that says where the station is, '' at sea or in the air */
window.callPrefix = function(call) {
  // EA8/DL1ABC and W1AW/KH6: the shorter part says where; DL1ABC/P and RBN's DL1ABC-# do not matter
  const parts = String(call || '').toUpperCase().replace(/-.*$/, '').split('/')
    .filter(p => !/^(P|M|A|QRP|)$/.test(p));
  if (!parts.length || parts.some(p => /^(MM|AM)$/.test(p))) return '';
  const area = parts.slice(1).find(p => /^\d$/.test(p));                     // RA3AAA/9
  const c = parts.filter(p => !/^\d$/.test(p)).reduce((a, b) => b.length < a.length ? b : a, parts[0]);
  return area ? c.replace(/^(\d?[A-Z]+)\d/, '$1' + area) : c;
};
window._spotterContinent = function(call) {
  const c = window.callPrefix(call);
  if (!c) return '?';
  // Russia: call areas 8, 9 and 0 are in Asia, except 8 and 9 with F, G or X (Perm, Komi)
  const ru = /^(?:R[A-Z]?|U[A-I])(\d)([A-Z]?)/.exec(c);
  if (ru && !c.startsWith('RI1AN'))
    return /[089]/.test(ru[1]) && !(ru[1] !== '0' && /[FGX]/.test(ru[2])) ? 'AS' : 'EU';
  for (let n = Math.min(5, c.length); n > 0; n--)
    if (_continentOf.has(c.slice(0, n))) return _continentOf.get(c.slice(0, n));
  return '?';
};
// HB9VQQ: list of DXpeditions, written to dxpeditions.json by dxpeditions-to-json.py.
// A spot counts as a DXpedition only while the expedition runs (UTC dates, both inclusive)
// and only on the full callsign: a bare prefix would mark every resident station.
window.DXpeditions = class DXpeditions {
  constructor(url = 'dxpeditions.json') { this._url = url; this._byCall = new Map(); }
  async load() {
    try {
      const resp = await fetch(this._url, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
      if (!resp.ok) return;
      this.set((await resp.json()).dxpeditions);
    } catch { /* no list: all spots are drawn as normal spots */ }
  }
  set(list) {
    if (!Array.isArray(list)) return;
    this._byCall.clear();
    for (const d of list) {
      const key = DXpeditions.key(d.call);
      if (!this._byCall.has(key)) this._byCall.set(key, []);
      this._byCall.get(key).push(d);
    }
  }
  // KH0/AJ6VJ and AJ6VJ/KH0 are the same station; /P, /M, /MM and /QRP do not matter
  static key(call) {
    return String(call || '').toUpperCase().split('/')
      .filter(p => p && !/^(P|M|MM|QRP)$/.test(p)).sort().join('/');
  }
  find(call, now = Date.now()) {
    const today = new Date(now).toISOString().slice(0, 10);
    return (this._byCall.get(DXpeditions.key(call)) || [])
      .find(d => d.start <= today && today <= d.end) || null;
  }
};
// HB9VQQ: mode of a spot. Most spots do not name it, and the bridge then guesses from a coarse
// table that calls all of 3500-3600 kHz CW, for example. So the page decides it itself.
window.SpotMode = {
  // Dial frequencies in kHz; the signals are up to 3 kHz above. Second line of FT8: DXpeditions.
  FT8: [1840, 3573, 7074, 10136, 14074, 18100, 21074, 24915, 28074,
        3567, 7056, 10131, 14090, 18095, 21091, 24911, 28091],
  FT4: [7047.5, 10140, 14080, 18104, 21140, 24919, 28180],
  // From this frequency in kHz up to the next one (IARU Region 1 band plan, simplified)
  PLAN: [[1800, 'CW'], [1838, 'DIGI'], [1843, 'SSB'], [2000], [3500, 'CW'], [3570, 'DIGI'], [3600, 'SSB'], [4000],
         [7000, 'CW'], [7040, 'DIGI'], [7060, 'SSB'], [7300], [10100, 'CW'], [10130, 'DIGI'], [10150],
         [14000, 'CW'], [14070, 'DIGI'], [14099, 'SSB'], [14350], [18068, 'CW'], [18095, 'DIGI'], [18110, 'SSB'], [18168],
         [21000, 'CW'], [21070, 'DIGI'], [21150, 'SSB'], [21450], [24890, 'CW'], [24911, 'DIGI'], [24930, 'SSB'], [24990],
         [28000, 'CW'], [28070, 'DIGI'], [28190, 'CW'], [28300, 'SSB'], [29700]],
  named(comment) {
    const c = (comment || '').toUpperCase();
    return ['FT8', 'FT4', 'WSPR', 'JS8', 'PSK', 'RTTY', 'DIGI', 'CW', 'SSB'].find(m => c.includes(m));
  },
  // same station within one FT8 passband
  near: (a, b) => a.dx_call === b.dx_call && Math.abs(a.frequency - b.frequency) <= 3,
  of(spot, others) {
    const named = this.named(spot.comment);
    if (named) return named;
    for (const s of others) if (/^FT[48]$/.test(s.mode) && this.near(s, spot)) return s.mode;
    const f = spot.frequency;
    for (const m of ['FT8', 'FT4']) if (this[m].some(dial => f >= dial && f < dial + 3)) return m;
    let mode;
    for (const [from, m] of this.PLAN) if (f >= from) mode = m;
    return mode || spot.mode;   // outside these bands: as the bridge says
  },
};
// HB9VQQ: list to tick the modes of the spots, opened by the Mode button of the DX strip. No mode ticked means all.
// The button's value is what radio.js saves: 'All' or the modes with commas, e.g. 'SSB,RTTY'.
window.SpotModeMenu = class SpotModeMenu {
  static MODES = ['CW', 'SSB', 'FT8', 'FT4', 'RTTY'];
  constructor(button, onChange) {
    this._button = button; this._onChange = onChange; this.chosen = null;
    const el = this._el = document.createElement('div');
    el.id = 'dx-mode-menu'; el.hidden = true;
    for (const m of ['All', ...SpotModeMenu.MODES, 'Other']) {
      const label = document.createElement('label'), box = document.createElement('input');
      box.type = 'checkbox'; box.value = m;
      label.append(box, m);
      if (m === 'Other') label.title = 'All other modes: DIGI, PSK, JS8, WSPR ...';
      el.appendChild(label);
    }
    document.body.appendChild(el);
    this._boxes = [...el.querySelectorAll('input')];
    el.addEventListener('change', e => {
      const ticked = this._boxes.slice(1).filter(b => b.checked).map(b => b.value);
      this.set(e.target.value === 'All' ? '' : ticked.join());
      this._onChange();
    });
    button.addEventListener('click', () => el.hidden ? this._open() : this._close());
    document.addEventListener('pointerdown', e => {
      if (!el.contains(e.target) && !button.contains(e.target)) this._close();
    }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') this._close(); });
    window.addEventListener('resize', () => this._close());
    this.set('');
  }
  // 'All', one mode or several with commas
  set(text) {
    const all = this._boxes.slice(1).map(b => b.value), modes = all.filter(m => (text || '').split(',').includes(m));
    this.chosen = modes.length && modes.length < all.length ? new Set(modes) : null;
    this._boxes.forEach((b, i) => { b.checked = i ? !!this.chosen?.has(b.value) : !this.chosen; });
    this._button.value = this.chosen ? modes.join() : 'All';
    this._button.textContent = this.chosen ? modes.join(', ') : 'All';
  }
  _open() {
    const r = this._button.getBoundingClientRect(), el = this._el;
    el.hidden = false;
    el.style.left = Math.max(0, Math.min(r.left, window.innerWidth - el.offsetWidth)) + 'px';
    el.style.top = Math.max(0, r.top - el.offsetHeight - 4) + 'px';
  }
  _close() { this._el.hidden = true; }
};
window.DXCluster = class DXCluster {
  constructor(wsUrl, maxAgeMinutes = 30) {
    this._url = wsUrl; this.maxAge = maxAgeMinutes;
    this._spots = new Map(); this._ws = null; this.spotterRegion = 'All';
    this._backoff = 1000; this._intentionalClose = false;
    this.onUpdate = null; this.onStatus = null;
    this.dxpeditions = null;   // DXpeditions list, optional
  }
  connect() {
    this._intentionalClose = false;
    // HB9VQQ: one connection only. connect() was called twice at startup (two sockets per
    // visitor), and a replaced socket's onclose scheduled yet another connect().
    if (this._ws && this._ws.readyState <= WebSocket.OPEN) return;
    const ws = this._ws = new WebSocket(this._url);
    this._ws.onopen = () => { this._backoff = 1000; this.onStatus?.('connected'); };
    this._ws.onmessage = e => {
      let parsed; try { parsed = JSON.parse(e.data); } catch { return; }
      if (Array.isArray(parsed)) parsed.forEach(s => this._insertSpot(s));
      else this._insertSpot(parsed);
      this.onUpdate?.();
    };
    this._ws.onerror = () => this.onStatus?.('error');
    this._ws.onclose = () => {
      if (this._intentionalClose || ws !== this._ws) return;
      this.onStatus?.('reconnecting');
      this._backoff = Math.min(this._backoff * 2, 30000);
      setTimeout(() => this.connect(), this._backoff);
    };
  }
  reconnect(newUrl) {
    this._intentionalClose = true; this._ws?.close(); this._ws = null;
    this._url = newUrl; this._backoff = 1000; this.connect();
  }
  _insertSpot(spot) {
    if (!spot || !spot.dx_call) return;
    spot._continent = window._spotterContinent(spot.spotter || '');
    spot.mode = SpotMode.of(spot, this._spots.values());
    // Now that the station is known to use FT8/FT4 here, correct its earlier spots
    if (/^FT[48]$/.test(SpotMode.named(spot.comment)))
      for (const [k, s] of [...this._spots])
        if (s.mode !== spot.mode && !SpotMode.named(s.comment) && SpotMode.near(s, spot)) {
          this._spots.delete(k);
          this._store(s, spot.mode);
        }
    this._store(spot, spot.mode);
  }
  _store(spot, mode) {
    spot.mode = mode;
    // HB9VQQ: a DXpedition is often active on several bands and modes at once: keep one spot each.
    // Also one per spotter continent: with the region filter on EU, a newer spot from NA must
    // not replace the one from EU.
    const key = this.dxpeditions?.find(spot.dx_call)
      ? `${spot.dx_call}|${Math.floor(spot.frequency / 1000)}|${spot.mode}|${spot._continent}` : spot.dx_call;
    // an older spot that arrives later must not replace a newer one
    if (Date.parse(this._spots.get(key)?.time) > Date.parse(spot.time)) return;
    this._spots.set(key, spot);
  }
  // HB9VQQ: keep the spots for the longest Age choice (60 min). Deleting by the chosen age lost
  // them for good: after 15 min and back to 30 min the older ones were missing.
  purge() {
    const cutoff = Date.now() - Math.max(60, this.maxAge) * 60000;
    for (const [call, spot] of this._spots)
      if (Date.parse(spot.time) < cutoff) this._spots.delete(call);
  }
  /** The spots that are not older than the chosen age */
  recent() {
    const cutoff = Date.now() - this.maxAge * 60000;
    return [...this._spots.values()].filter(s => !(Date.parse(s.time) < cutoff));
  }
  getSpotsInRange(lowHz, highHz) {
    const out = [];
    for (const spot of this.recent()) {
      const hz = spot.frequency * 1000;
      if (hz >= lowHz && hz <= highHz) {
        if (this.spotterRegion === 'All' || spot._continent === this.spotterRegion) out.push(spot);
      }
    }
    return out;
  }
};
window.DXOverlay = class DXOverlay {
  constructor(canvas, cluster, spectrumRef) {
    this._canvas = canvas; this._ctx = canvas.getContext('2d');
    this._cluster = cluster; this._spectrum = spectrumRef;
    this.enabled = true;
    this.modeFilter = null;  // Set of the chosen modes (SpotModeMenu), null = all
    this._labelBoxes = []; this._onAirBoxes = [];
    this._lines = [];        // { x, spot } of every line drawn
  }
  _toDrawn(cssX, cssY) {
    const dpr = this._canvas._dpr || window.devicePixelRatio || 1;
    const k = this._canvas.width / (this._canvas.getBoundingClientRect().width || 1) / dpr;
    return [cssX * k, cssY * k];
  }
  // HB9VQQ: ON AIR badge under a point given in CSS pixels of the canvas, or null
  onAirAtPoint(cssX, cssY) {
    if (!this.enabled) return null;
    const [x, y] = this._toDrawn(cssX, cssY);
    return this._onAirBoxes.find(b => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2)?.spot || null;
  }
  // HB9VQQ: spot whose callsign is under a point, or null (spotAtPoint also finds the lines)
  labelAtPoint(cssX, cssY) {
    if (!this.enabled) return null;
    const [x, y] = this._toDrawn(cssX, cssY);
    return this._labelBoxes.find(b => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2)?.spot || null;
  }
  // HB9VQQ: spot whose label is under the point or whose line is at most 5 pixels away, or null.
  // In pixels, not Hz: when zoomed in, a signal 2 kHz beside a spot is far away from it.
  spotAtPoint(cssX, cssY) {
    const [x, y] = this._toDrawn(cssX, cssY);
    const label = this._labelBoxes.find(b => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2);
    if (label) return label.spot;
    let best = null;
    for (const line of this._lines)
      if (Math.abs(line.x - x) <= 5 && !(best && Math.abs(best.x - x) <= Math.abs(line.x - x))) best = line;
    return best && best.spot;
  }
  showsMode(mode) {
    return !this.modeFilter || this.modeFilter.has(SpotModeMenu.MODES.includes(mode) ? mode : 'Other');
  }
  _modeColor(mode) {
    switch (mode) {
      case 'CW':   return '#00ffff';
      case 'SSB':  return '#ffff00';
      case 'DIGI':
      case 'FT8':
      case 'FT4':  return '#ff40ff';
      case 'RTTY': return '#ff8800';
      default:     return '#888888';
    }
  }
  freqToX(freqHz) {
    const dpr = this._canvas._dpr || window.devicePixelRatio || 1;
    const hz_per_pixel = this._spectrum.spanHz / (this._spectrum.canvas.width / dpr);
    if (!hz_per_pixel) return -1;
    return Math.round((freqHz - this._spectrum.start_freq) / hz_per_pixel);
  }
  draw() {
    const ctx = this._ctx, canvas = this._canvas;
    this._cluster.purge();
    this.onDraw?.();   // HB9VQQ: the ON AIR window shows the same spots
    const dpr = canvas._dpr || window.devicePixelRatio || 1;
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    ctx.globalAlpha = 1;
    this._onAirBoxes = []; this._labelBoxes = []; this._lines = [];
    if (!this.enabled || !this._spectrum.spanHz) return;
    const now = Date.now(), maxAge = this._cluster.maxAge;
    const vis = [], onAir = [];
    for (const spot of this._cluster.recent()) {
      if (!this.showsMode(spot.mode)) continue;
      if (this._cluster.spotterRegion !== 'All' && spot._continent !== this._cluster.spotterRegion) continue;
      const x = this.freqToX(spot.frequency * 1000);
      if (x < 0 || x > canvas.width) continue;
      (this._cluster.dxpeditions?.find(spot.dx_call, now) ? onAir : vis).push({ spot, x });
    }
    // region All: only the newest of the spots kept per continent
    const newest = new Map();
    for (const it of onAir) {
      const k = `${it.spot.dx_call}|${Math.floor(it.spot.frequency / 1000)}|${it.spot.mode}`;
      const old = newest.get(k);
      if (!old || Date.parse(it.spot.time) >= Date.parse(old.spot.time)) newest.set(k, it);
    }
    vis.sort((a, b) => a.x - b.x);
    this._lines = [...vis, ...newest.values()];
    const specH = Math.round((canvas.height/dpr) * (this._spectrum.spectrumPercent || 50) / 100);
    const ROW_H = 14, Y0 = 42, ROWS = 3;
    const usedRows = [];
    
    vis.forEach(({ spot, x }, i) => {
      const ageMins = (now - Date.parse(spot.time)) / 60000;
      const alpha   = Math.max(0.3, 1.0 - (ageMins / maxAge) * 0.7);
      const color   = this._modeColor(spot.mode);
      let row = 0;
      if (i > 0 && Math.abs(x - vis[i-1].x) < 90)
        row = (usedRows[i-1] + 1) % ROWS;
      usedRows.push(row);
      const labelY = Y0 + row * ROW_H;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color; ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, Math.round(labelY) + 12);
      ctx.lineTo(x + 0.5, specH - 4);
      ctx.stroke();
      ctx.setLineDash([]);

      // Arrow at spectrum/waterfall boundary
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, specH + 6);
      ctx.lineTo(x - 4, specH);
      ctx.lineTo(x + 4, specH);
      ctx.closePath(); ctx.fill();

      const lbl = '\u25C7' + spot.dx_call;
      ctx.font = 'bold 11px Arial, sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillStyle = color;
      ctx.fillText(lbl, Math.round(x) + 2, Math.round(labelY));
      const tw = ctx.measureText(lbl).width;
      this._labelBoxes.push({ x1: Math.round(x) - 4, y1: Math.round(labelY) - 4, x2: Math.round(x) + 2 + tw + 4, y2: Math.round(labelY) + 20, spot });
    });
    this._drawOnAir([...newest.values()], specH, Y0 + ROWS * ROW_H + 4, now, maxAge);
    ctx.globalAlpha = 1;
    const countEl = document.getElementById('dx-count');
    if (countEl) countEl.textContent = vis.length + newest.size;
  }
  // HB9VQQ: spots of running DXpeditions: red ON AIR badge, own rows below the normal
  // labels, solid line in the mode color, drawn last so that nothing covers them
  _drawOnAir(items, specH, y0, now, maxAge) {
    const ctx = this._ctx, H = 16, ROWS = 3, rowEnd = new Array(ROWS).fill(-Infinity);
    const boxes = [], badges = [];
    items.sort((a, b) => a.x - b.x);
    ctx.textBaseline = 'middle';
    const cssW = this._canvas.width / (this._canvas._dpr || window.devicePixelRatio || 1);
    for (const { spot, x } of items) {
      const color = this._modeColor(spot.mode);
      ctx.font = 'bold 9px Arial, sans-serif';
      const tagW = ctx.measureText('ON AIR').width + 8;
      ctx.font = 'bold 12px Arial, sans-serif';
      const w = tagW + ctx.measureText(spot.dx_call).width + 10;
      const bx = Math.max(0, Math.min(x, cssW - w));   // badge stays inside at the right edge
      let row = rowEnd.findIndex(end => end < bx);
      if (row < 0) row = rowEnd.indexOf(Math.min(...rowEnd));
      rowEnd[row] = bx + w + 4;
      const y = y0 + row * (H + 3);
      ctx.globalAlpha = Math.max(0.6, 1 - (now - Date.parse(spot.time)) / 60000 / maxAge * 0.4);
      ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, y + H); ctx.lineTo(x, specH); ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.moveTo(x, specH + 9); ctx.lineTo(x - 6, specH); ctx.lineTo(x + 6, specH);
      ctx.closePath(); ctx.fill();
      badges.push({ spot, bx, y, w, tagW, color, alpha: ctx.globalAlpha });
    }
    // badges after all lines, so that no line crosses a callsign
    for (const { spot, bx, y, w, tagW, color, alpha } of badges) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#10141c'; ctx.fillRect(bx, y, w, H);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#e0202a'; ctx.fillRect(bx, y, tagW, H);
      ctx.lineWidth = 1; ctx.strokeStyle = '#ff5a5a'; ctx.strokeRect(bx + 0.5, y + 0.5, w - 1, H - 1);
      ctx.font = 'bold 9px Arial, sans-serif'; ctx.fillStyle = '#ffffff';
      ctx.fillText('ON AIR', bx + 4, y + H / 2 + 0.5);
      ctx.font = 'bold 12px Arial, sans-serif'; ctx.fillStyle = color;
      ctx.fillText(spot.dx_call, bx + tagW + 5, y + H / 2 + 0.5);
      boxes.push({ x1: bx - 4, y1: y - 1, x2: bx + w + 2, y2: y + H + 1, spot });
    }
    this._onAirBoxes = boxes.reverse();   // the badge drawn last is on top
    this._labelBoxes.unshift(...boxes);
  }
};

// HB9VQQ: info box shown while the mouse is over the callsign of a spot: country, spotter, QRZ.com
// link, for an ON AIR badge also the data of the DXpedition. The texts come from the DX
// cluster and from da6it.de, so they are only ever set as textContent, never as HTML.
window.OnAirInfo = class OnAirInfo {
  constructor(cluster) {
    this._cluster = cluster; this._spot = null; this._timer = null;
    this._qrz = new Map();     // call -> data of qrz.json, null = service not there or nothing known
    this._qrzOff = false; this._qrzTimer = null;
    this._el = document.createElement('div');
    this._el.id = 'onair-info'; this._el.hidden = true;
    document.body.appendChild(this._el);
    // The box has links: it stays open while the mouse moves into it
    this._el.addEventListener('mouseenter', () => clearTimeout(this._timer));
    this._el.addEventListener('mouseleave', () => this.hideSoon());
  }
  static _ago(time) {
    const min = Math.max(0, Math.round((Date.now() - Date.parse(time)) / 60000));
    return min < 1 ? 'just now' : `${min} min ago`;
  }
  static _webUrl(text) {
    try { const u = new URL(text); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; }
  }
  _lines(spot) {
    const d = this._cluster.dxpeditions?.find(spot.dx_call);
    const q = this._qrz.get(spot.dx_call);
    let country = d?.entity || dxccName(spot.dx_call);
    // special calls like GB2WWA: QRZ knows the part of the United Kingdom
    if (q?.land && q.call === spot.dx_call && (!country || country === 'United Kingdom')) country = q.land;
    const out = [[d ? 'h' : 'n', spot.dx_call + (country ? ' \u2013 ' + country : '')]];
    out.push(['', `${spot.frequency} kHz ${spot.mode}, spotted by ${spot.spotter} ${OnAirInfo._ago(spot.time)}`]);
    if (q?.name) out.splice(1, 0, ['', q.name + (q.call === spot.dx_call ? '' : ` (${q.call})`)]);
    const where = [q?.town, q?.grid].filter(Boolean).join(', ');
    if (where) out.splice(q.name ? 2 : 1, 0, ['', where]);
    if (spot.comment) out.push(['q', `\u201C${spot.comment}\u201D`]);
    // where else it is active: newest spot per band and mode, with the region filter
    const region = this._cluster.spotterRegion, others = new Map();
    for (const s of this._cluster.recent()) {
      if (DXpeditions.key(s.dx_call) !== DXpeditions.key(spot.dx_call)) continue;
      if (region !== 'All' && s._continent !== region) continue;
      const k = Math.floor(s.frequency / 1000) + s.mode;
      if (k === Math.floor(spot.frequency / 1000) + spot.mode) continue;
      if (!others.has(k) || Date.parse(s.time) > Date.parse(others.get(k).time)) others.set(k, s);
    }
    for (const s of [...others.values()].sort((a, b) => a.frequency - b.frequency))
      out.push(['', `Also: ${s.frequency} kHz ${s.mode}, ${OnAirInfo._ago(s.time)}`]);
    if (d) out.push(['d', `${d.start} to ${d.end}` + (d.iota ? `, IOTA ${d.iota}` : '')]);
    if (d?.info) out.push(['d', d.info]);
    if (d?.qsl) out.push(['d', 'QSL: ' + d.qsl]);
    const home = OnAirInfo._webUrl(d?.homepage);
    if (home) out.push(['', 'Homepage: ' + home.hostname.replace(/^www\./, ''), home.href]);
    // QRZ does not find calls like S79/OL1T with the slash as %2F
    const call = spot.dx_call.split('/').map(encodeURIComponent).join('/');
    out.push(['', 'QRZ.com: ' + spot.dx_call, 'https://www.qrz.com/db/' + call]);
    return out;
  }
  // flipX: right edge of the box when there is no room to the right of clientX
  show(spot, clientX, clientY, flipX = clientX) {
    clearTimeout(this._timer);
    if (spot === this._spot && !this._el.hidden) return;   // do not run away from the mouse
    this._spot = spot;
    this._render(spot, clientX, clientY, flipX);
    clearTimeout(this._qrzTimer);
    if (this._qrzOff || this._qrz.has(spot.dx_call)) return;
    // only if the mouse stays: not for every callsign it passes
    this._qrzTimer = setTimeout(async () => {
      if (this._spot !== spot || !await this._loadQrz(spot.dx_call)) return;
      if (this._spot === spot && !this._el.hidden) this._render(spot, clientX, clientY, flipX);
    }, 250);
  }
  // name, town, locator and picture from QRZ.com, if the server has the service (qrz-lookup.py)
  async _loadQrz(call) {
    try {
      const resp = await fetch('qrz.json?call=' + encodeURIComponent(call), { signal: AbortSignal.timeout(25000) });
      if (resp.status === 404) this._qrzOff = true;
      if (!resp.ok) return false;
      const q = await resp.json();
      if (q.error) return false;               // limit reached or QRZ.com down: maybe later
      this._qrz.set(call, q.call ? q : null);
      return !!q.call;
    } catch { return false; }
  }
  // the same box for a label of freq-markers.js that has a web page
  showMarker(marker, clientX, clientY) {
    this.showLines(marker, [['n', marker.name], ['', `${marker.dial} kHz ${marker.mode.toUpperCase()}, click the label to tune`],
      ...marker.info.map(text => ['d', text]), ['', marker.linkText, marker.link]], clientX, clientY);
  }
  // key: what the box is about, it is filled again only when that changes
  showLines(key, lines, clientX, clientY) {
    clearTimeout(this._timer); clearTimeout(this._qrzTimer);
    if (key === this._spot && !this._el.hidden) return;
    this._spot = key;
    this._fill(lines);
    this._place(clientX, clientY, clientX);
  }
  _fill(lines) {
    this._el.classList.toggle('plain', lines[0][0] === 'n');
    this._el.replaceChildren(...lines.map(([cls, text, href]) => {
      const div = document.createElement('div');
      if (cls) div.className = 'oa-' + cls;
      if (href) {
        const a = document.createElement('a');
        a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = text;
        div.appendChild(a);
      } else div.textContent = text;
      return div;
    }));
  }
  _render(spot, clientX, clientY, flipX) {
    this._fill(this._lines(spot));
    const image = OnAirInfo._webUrl(this._qrz.get(spot.dx_call)?.image);
    if (image) {
      const img = document.createElement('img');
      img.referrerPolicy = 'no-referrer'; img.alt = '';
      img.onerror = () => img.remove();
      img.src = image.href;
      this._el.prepend(img);
    }
    this._place(clientX, clientY, flipX);
  }
  _place(clientX, clientY, flipX) {
    this._el.hidden = false;
    // beside the pointer, always inside the window
    const w = this._el.offsetWidth, h = this._el.offsetHeight;
    const x = clientX + 8 + w > window.innerWidth ? flipX - 8 - w : clientX + 8;
    this._el.style.left = Math.max(4, x) + 'px';
    this._el.style.top = Math.max(4, Math.min(clientY + 8, window.innerHeight - h - 4)) + 'px';
  }
  hideSoon() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.hide(), 400);
  }
  hide() { clearTimeout(this._timer); clearTimeout(this._qrzTimer); this._el.hidden = true; this._spot = null; }
};
