// onair-panel.js — HB9VQQ fork
// Optional window that lists all DXpeditions being spotted now, on all bands.
// Switched on and off under Options, off by default. Shown while the band category is Amateur,
// never while it is Broadcast, otherwise if the tuned frequency is in an amateur band. The data comes from dx-cluster.js, so the
// Age, Mode and Spotter Region settings of the DX strip apply here too.

window.OnAirPanel = class OnAirPanel extends FloatingWindow {
  constructor(cluster, overlay, info) {
    super();
    this._posKey = 'onair_panel_pos';
    this._cluster = cluster; this._overlay = overlay; this._info = info;
    this._rows = []; this._shown = ''; this._on = false;
    this._build();
    this._checkbox = document.getElementById('ckOnAirPanel');
    this._checkbox?.addEventListener('change', () => this.setOn(this._checkbox.checked));
    this._category = document.getElementById('band_category');
    this._category?.addEventListener('change', () => this.update());
    // Tuning inside the visible span does not redraw the overlay; also keeps the ages current
    setInterval(() => { if (this._on) this.update(); }, 1000);
    this.setOn(localStorage.getItem('onair_panel') === '1');
  }

  _build() {
    const el = this._el = document.createElement('div');
    el.id = 'onair-panel'; el.hidden = true;
    el.innerHTML = `
      <div class="oap-hdr"><span>DXPEDITIONS ON AIR</span><span class="oap-count"></span>
        <button type="button" title="Close">\u2715</button></div>
      <div class="oap-body"><table><tbody></tbody></table><div class="oap-empty">No DXpedition spotted</div></div>
      <div class="oap-filter"></div>`;
    document.body.appendChild(el);
    this._tbody = el.querySelector('tbody');
    el.querySelector('button').addEventListener('click', () => this.setOn(false));
    const rowOf = e => this._rows[e.target.closest('tr')?.dataset.i];
    this._tbody.addEventListener('click', e => { const s = rowOf(e); if (s) this._tune(s); });
    // Info box beside the window, so that it does not cover the next rows
    this._tbody.addEventListener('mouseover', e => {
      const s = rowOf(e), r = el.getBoundingClientRect();
      if (s) this._info.show(s, r.right, e.clientY - 20, r.left);
    });
    this._tbody.addEventListener('mouseleave', () => this._info.hideSoon());
    this._makeDraggable(el.querySelector('.oap-hdr'));
  }

  setOn(on) {
    this._on = on;
    if (this._checkbox) this._checkbox.checked = on;
    localStorage.setItem('onair_panel', on ? '1' : '0');
    this.update();
  }

  // Band ranges from radio.js, the same as for the band selector
  _onAmateurBand() {
    if (!this._category || this._category.value === 'amateur') return true;
    // The list can say Broadcast while the frequency is still, or also, in an amateur band
    if (this._category.value === 'broadcast') return false;
    return _bandRanges.amateur.some(b => spectrum.frequency >= b.lo && spectrum.frequency <= b.hi);
  }
  _applyVisible() {
    const show = this._on && this._onAmateurBand();
    if (show === !this._el.hidden) return;
    this._el.hidden = !show;
    if (!show) return this._info.hide();
    this._restorePosition();
  }

  // Newest spot per DXpedition, band and mode, with the filters of the DX strip; newest first
  _spots() {
    const { dxpeditions, spotterRegion, maxAge, _spots } = this._cluster;
    const mode = this._overlay.modeFilter, cutoff = Date.now() - maxAge * 60000, newest = new Map();
    for (const s of _spots.values()) {
      const time = Date.parse(s.time);
      if (!(time >= cutoff) || !dxpeditions?.find(s.dx_call)) continue;
      if (spotterRegion !== 'All' && s._continent !== spotterRegion) continue;
      if (mode !== 'ALL' && s.mode !== mode) continue;
      const key = `${s.dx_call}|${Math.floor(s.frequency / 1000)}|${s.mode}`;
      if (!newest.has(key) || time > Date.parse(newest.get(key).time)) newest.set(key, s);
    }
    return [...newest.values()].sort((a, b) =>
      Date.parse(b.time) - Date.parse(a.time) || a.dx_call.localeCompare(b.dx_call) || a.frequency - b.frequency);
  }

  update() {
    this._applyVisible();
    if (this._el.hidden) return;
    const spots = this._spots(), region = this._cluster.spotterRegion, mode = this._overlay.modeFilter;
    const cells = spots.map(s => {
      const min = Math.max(0, Math.round((Date.now() - Date.parse(s.time)) / 60000));
      return [s.dx_call, this._cluster.dxpeditions.find(s.dx_call).entity || '', String(s.frequency),
              s.mode, min + ' min', this._receivable(s)];
    });
    // Rebuild only when something changed: the overlay is redrawn all the time while panning
    const shown = JSON.stringify([cells, region, mode]);
    this._rows = spots;
    if (shown === this._shown) return;
    this._shown = shown;
    this._tbody.replaceChildren(...cells.map((row, i) => {
      const tr = document.createElement('tr');
      tr.dataset.i = i;
      if (!row[5]) { tr.className = 'oap-off'; tr.title = 'Outside the range of this receiver'; }
      row.slice(0, 5).forEach((text, col) => {
        const td = document.createElement('td');
        td.textContent = text;
        if (col === 0 || col === 3) td.style.color = this._overlay._modeColor(row[3]);
        tr.appendChild(td);
      });
      return tr;
    }));
    this._el.querySelector('.oap-count').textContent = spots.length;
    this._el.querySelector('.oap-empty').hidden = spots.length > 0;
    const active = [region !== 'All' && 'Spotters: ' + region, mode !== 'ALL' && 'Mode: ' + mode].filter(Boolean);
    this._el.querySelector('.oap-filter').textContent = active.length ? 'Filter: ' + active.join(', ') : '';
  }

  _receivable(spot) {
    const rate = spectrum.input_samprate;
    return !(rate > 0) || spot.frequency * 1000 < rate / 2;
  }

  // Same steps as recalling a frequency memory: also changes band and centers the spectrum
  _tune(spot) {
    if (!this._receivable(spot) || !ws || ws.readyState !== WebSocket.OPEN) return;
    document.getElementById('freq').value = spot.frequency.toFixed(3);
    setFrequencyW(false);                          // sets the mode by band plan
    if (spot.mode === 'CW') setMode('cwu');
    else if (/^(FT[48]|DIGI)$/.test(spot.mode)) setMode('usb');
  }
};
