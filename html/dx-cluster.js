
window._spotterContinent = function(call) {
  if (!call) return '?';
  const c = call.toUpperCase();
  if (/^(W|K|N|AA|AB|AC|AD|AE|AF|AG|AH|AI|AJ|AK|AL|WA|WB|WC|WD|WE|WF|WG|WH|WI|WJ|WK|WL|WM|WN|WO|WP|WQ|WR|WS|WT|WU|WV|WW|WX|WY|WZ|KA|KB|KC|KD|KE|KF|KG|KH|KI|KJ|KK|KL|KM|KN|KO|KP|KQ|KR|KS|KT|KU|KV|KW|KX|KY|KZ|NA|NB|NC|ND|NE|NF|NG|NH|NI|NJ|NK|NL|NM|NN|NO|NP|NQ|NR|NS|NT|NU|NV|NW|NX|NY|NZ)[0-9]/.test(c)) return 'NA';
  if (/^(VE|VA|VY|VO)/.test(c)) return 'NA';
  if (/^(XE|XF)/.test(c)) return 'NA';
  if (/^(TG|YN|TI|HR|HP|HH|HI|J3|J6|J7|J8|V2|V4|ZF|CO|CM)/.test(c)) return 'NA';
  if (/^(PY|PP|PQ|PR|PS|PT|PU|PV|PW|ZV|ZW|ZX|ZY|ZZ|LU|LW|CE|HC|HJ|HK|CP|OA|OB|OC|YV|YW|CX|ZP|8R|9Y)/.test(c)) return 'SA';
  const m2 = c.match(/^(?:UA|RA|U[A-Z])(\d)/);
  if (m2) { const n=parseInt(m2[1]); return (n===0||n===9)?'AS':'EU'; }
  if (/^(G|M|2E|2I|2J|2M|2W|GD|GI|GJ|GM|GU|GW|F|TM|DL|DA|DB|DC|DD|DE|DF|DG|DH|DJ|DK|DM|DN|DO|DP|DQ|DR|I|IK|IZ|IW|IU|IS|PA|PB|PC|PD|PE|PF|PG|PH|PI|SP|SQ|SR|OK|OL|OM|OE|HB|HB0|ON|OO|OR|OZ|SM|SA|SB|SC|SD|SE|SF|SG|SH|SI|SJ|SK|SL|OH|OF|OG|ES|YL|LY|LA|LB|LC|LD|LE|LF|LG|LH|LJ|LK|TF|EI|EJ|EA|EB|EC|ED|EE|EF|EG|EH|CT|CQ|CR|CS|SV|SW|SX|YO|YP|YQ|YR|LZ|T9|E7|9A|S5|HA|HG|YU|YT|4O)/.test(c)) return 'EU';
  if (/^(JA|JE|JF|JG|JH|JI|JJ|JK|JL|JM|JN|JO|JP|JQ|JR|JS|HL|DS|DT|BY|BA|BD|BG|BH|BJ|BL|BT|BU|BV|VU|AT|AU|AV|AW|HS|E2|UN|UP|UQ|EK|EW|ER|EX|EY|EZ|UK|4J|4K|4L|A4|A6|A7|A9|HZ|OD|YK|4X|4Z|EP|EQ|AP)/.test(c)) return 'AS';
  if (/^(ZS|ZR|ZT|ZU|V5|A2|7P|C9|9J|5H|5X|5Z|7Q|ET|ST|SS|SU|CN|6W|TU|TJ|TR|TT|TL|TZ|XT|5V|5N|D2|D4|D6|J2|J5|S9|3C|3X|5A|ZE|9Q|9U|9X|T5|C5|EL)/.test(c)) return 'AF';
  if (/^(VK|AX|ZL|ZM)/.test(c)) return 'OC';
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
    // HB9VQQ: a DXpedition is often active on several bands and modes at once: keep one spot each.
    // Also one per spotter continent: with the region filter on EU, a newer spot from NA must
    // not replace the one from EU.
    const key = this.dxpeditions?.find(spot.dx_call)
      ? `${spot.dx_call}|${Math.floor(spot.frequency / 1000)}|${spot.mode}|${spot._continent}` : spot.dx_call;
    this._spots.set(key, spot);
  }
  purge() {
    const cutoff = Date.now() - this.maxAge * 60000;
    for (const [call, spot] of this._spots)
      if (Date.parse(spot.time) < cutoff) this._spots.delete(call);
  }
  getSpotsInRange(lowHz, highHz) {
    const out = [];
    for (const spot of this._spots.values()) {
      const hz = spot.frequency * 1000;
      if (hz >= lowHz && hz <= highHz) {
        if (this.spotterRegion === 'All' || spot._continent === this.spotterRegion) out.push(spot);
      }
    }
    return out;
  }
  nearestSpot(freqHz, thresholdHz) {
    let best = null, bestDist = Infinity;
    for (const spot of this._spots.values()) {
      const dist = Math.abs(spot.frequency * 1000 - freqHz);
      if (dist < thresholdHz && dist < bestDist) { bestDist = dist; best = spot; }
    }
    return best;
  }
};
window.DXOverlay = class DXOverlay {
  constructor(canvas, cluster, spectrumRef) {
    this._canvas = canvas; this._ctx = canvas.getContext('2d');
    this._cluster = cluster; this._spectrum = spectrumRef;
    this.enabled = true; this.modeFilter = 'ALL';
    this._labelBoxes = [];
    this._onAirBoxes = [];   // separate: a mouse press on the spectrum empties _labelBoxes
  }
  // HB9VQQ: ON AIR badge under a point given in CSS pixels of the canvas, or null
  onAirAtPoint(cssX, cssY) {
    if (!this.enabled) return null;
    const dpr = this._canvas._dpr || window.devicePixelRatio || 1;
    const k = this._canvas.width / (this._canvas.getBoundingClientRect().width || 1) / dpr;
    const x = cssX * k, y = cssY * k;
    return this._onAirBoxes.find(b => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2)?.spot || null;
  }
  spotAtPoint(cx, cy) {
    for (const b of this._labelBoxes)
      if (cx >= b.x1 && cx <= b.x2 && cy >= b.y1 && cy <= b.y2) return b.spot;
    return null;
  }
  _modeColor(mode) {
    switch (mode) {
      case 'CW':   return '#00ffff';
      case 'SSB':  return '#ffff00';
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
    const dpr = canvas._dpr || window.devicePixelRatio || 1;
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    ctx.globalAlpha = 1;
    this._onAirBoxes = [];
    if (!this.enabled || !this._spectrum.spanHz) return;
    const now = Date.now(), maxAge = this._cluster.maxAge;
    const vis = [], onAir = [];
    for (const spot of this._cluster._spots.values()) {
      if (this.modeFilter !== 'ALL' && spot.mode !== this.modeFilter) continue;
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
    this._labelBoxes = [];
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

// HB9VQQ: info box shown while the mouse is over an ON AIR badge. The texts come from the DX
// cluster and from da6it.de, so they are only ever set as textContent, never as HTML.
window.OnAirInfo = class OnAirInfo {
  constructor(cluster, homeLocator) {
    this._cluster = cluster; this._home = OnAirInfo.locatorToLatLon(homeLocator);
    this._el = document.createElement('div');
    this._el.id = 'onair-info'; this._el.hidden = true;
    document.body.appendChild(this._el);
  }
  static locatorToLatLon(loc) {
    const m = /^([A-R])([A-R])(\d)(\d)(?:([A-X])([A-X]))?$/.exec(String(loc || '').toUpperCase());
    if (!m) return null;
    const c = i => m[i].charCodeAt(0) - 65;
    let lon = c(1) * 20 - 180 + m[3] * 2, lat = c(2) * 10 - 90 + +m[4];
    if (m[5]) { lon += (c(5) + 0.5) / 12; lat += (c(6) + 0.5) / 24; } else { lon += 1; lat += 0.5; }
    return { lat, lon };
  }
  static bearing(a, b) {
    const rad = Math.PI / 180, p1 = a.lat * rad, p2 = b.lat * rad, dl = (b.lon - a.lon) * rad;
    const deg = Math.atan2(Math.sin(dl) * Math.cos(p2),
      Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / rad;
    const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return { deg: Math.round(deg + 360) % 360, km: 12742 * Math.asin(Math.min(1, Math.sqrt(h))) };
  }
  static _ago(time) {
    const min = Math.max(0, Math.round((Date.now() - Date.parse(time)) / 60000));
    return min < 1 ? 'just now' : `${min} min ago`;
  }
  _lines(spot) {
    const d = this._cluster.dxpeditions?.find(spot.dx_call);
    if (!d) return null;
    const out = [['h', spot.dx_call + (d.entity ? ' \u2013 ' + d.entity : '')]];
    out.push(['', `${spot.frequency} kHz ${spot.mode}, spotted by ${spot.spotter} ${OnAirInfo._ago(spot.time)}`]);
    if (spot.comment) out.push(['q', `\u201C${spot.comment}\u201D`]);
    if (this._home && Number.isFinite(d.lat) && Number.isFinite(d.lon)) {
      const b = OnAirInfo.bearing(this._home, d);
      out.push(['', `Bearing ${b.deg}\u00B0, about ${Math.round(b.km / 100) * 100} km`]);
    }
    // where else it is active: newest spot per band and mode, with the region filter
    const region = this._cluster.spotterRegion, others = new Map();
    for (const s of this._cluster._spots.values()) {
      if (DXpeditions.key(s.dx_call) !== DXpeditions.key(spot.dx_call)) continue;
      if (region !== 'All' && s._continent !== region) continue;
      const k = Math.floor(s.frequency / 1000) + s.mode;
      if (k === Math.floor(spot.frequency / 1000) + spot.mode) continue;
      if (!others.has(k) || Date.parse(s.time) > Date.parse(others.get(k).time)) others.set(k, s);
    }
    for (const s of [...others.values()].sort((a, b) => a.frequency - b.frequency))
      out.push(['', `Also: ${s.frequency} kHz ${s.mode}, ${OnAirInfo._ago(s.time)}`]);
    out.push(['d', `${d.start} to ${d.end}` + (d.iota ? `, IOTA ${d.iota}` : '')]);
    if (d.info) out.push(['d', d.info]);
    if (d.qsl) out.push(['d', 'QSL: ' + d.qsl]);
    return out;
  }
  show(spot, clientX, clientY) {
    const lines = this._lines(spot);
    if (!lines) return this.hide();
    this._el.replaceChildren(...lines.map(([cls, text]) => {
      const div = document.createElement('div');
      if (cls) div.className = 'oa-' + cls;
      div.textContent = text;
      return div;
    }));
    this._el.hidden = false;
    // beside the pointer, always inside the window
    const w = this._el.offsetWidth, h = this._el.offsetHeight;
    const x = clientX + 14 + w > window.innerWidth ? clientX - 14 - w : clientX + 14;
    this._el.style.left = Math.max(4, x) + 'px';
    this._el.style.top = Math.max(4, Math.min(clientY + 16, window.innerHeight - h - 4)) + 'px';
  }
  hide() { this._el.hidden = true; }
};
