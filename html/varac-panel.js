// varac-panel.js — HB9VQQ fork
// Optional window with the VarAC stations of the last hour: beacons, CQ calls and messages to all on the VarAC
// calling frequency of the tuned band. Switched on and off under Options, off by default, also opened by a click
// on the VarAC label in the spectrum (hb9vqq-init.js) and closed when that frequency is left, hidden while the band
// category is Broadcast. The Map button shows the stations on a map (varac-map.js). varac-monitor.py on the server
// decodes them and writes varac.json.

window.VaracPanel = class VaracPanel extends FloatingWindow {
  constructor() {
    super();
    this._posKey = 'varac_panel_pos';
    this._on = false; this._data = null; this._rows = []; this._shown = ''; this._busy = false;
    const el = this._el = document.createElement('div');
    el.id = 'varac-panel'; el.hidden = true;
    el.innerHTML = `
      <div class="oap-hdr"><span>VARAC</span><span class="oap-count"></span>
        <button type="button" class="vap-map" title="Show the stations on a map">Map</button>
        <button type="button" class="vap-close" title="Close">\u2715</button></div>
      <div class="vmap" hidden></div>
      <div class="oap-body"><table><tbody></tbody></table></div>
      <div class="oap-filter"></div>`;
    document.body.appendChild(el);
    this._tbody = el.querySelector('tbody');
    el.querySelector('.vap-close').addEventListener('click', () => this.setOn(false));
    this._mapEl = el.querySelector('.vmap');
    this._map = new VaracMap(this._mapEl, s => this._tune(s), s => this._isTuned(s));
    this._mapBtn = el.querySelector('.vap-map');
    this._mapBtn.addEventListener('click', () => this._showMap(this._mapEl.hidden));
    this._showMap(localStorage.getItem('varac_map') === '1');
    this._tbody.addEventListener('click', e => {
      const s = this._rows[e.target.closest('tr')?.dataset.i];
      if (s) this._tune(s);
    });
    this._makeDraggable(el.querySelector('.oap-hdr'));
    this._checkbox = document.getElementById('ckVaracPanel');
    this._checkbox?.addEventListener('change', () => this.setOn(this._checkbox.checked));
    this._category = document.getElementById('band_category');
    this._category?.addEventListener('change', () => this._update());
    // The calling frequencies and the slots for answers, up to 5 x 750 Hz beside them
    const atVarac = hz => {
      const label = FREQ_MARKERS.find(m => m.khz.includes(hz / 1000));
      if (label) return label.label === 'VarAC';
      return FREQ_MARKERS.some(m => m.label === 'VarAC' && m.khz.some(khz => {
        const d = hz - khz * 1000;
        return Math.abs(d) <= 3750 && d % 750 === 0;
      }));
    };
    let was = atVarac(DigitalTune._hz);
    DigitalTune.onChange = hz => {
      const is = atVarac(hz);
      if (was && !is) this.setOn(false);
      was = is;
    };
    setInterval(() => this._load(), 2000);
    setInterval(() => this._update(), 300);   // follows a change of band
    this.setOn(localStorage.getItem('varac_panel') === '1');
  }

  _showMap(on) {
    this._mapEl.hidden = !on;
    this._mapBtn.classList.toggle('on', on);
    localStorage.setItem('varac_map', on ? '1' : '0');
    this._update();
    this._fitHeight();
  }

  // The map makes the window tall: move it up if it ends below the page. Only when it opens, not after a drag
  _fitHeight() {
    if (this._el.hidden || this._mapEl.hidden) return;
    this._fit = !this._data;                                 // again with the first list
    const r = this._el.getBoundingClientRect(), y = Math.max(0, window.innerHeight - r.height);
    if (r.top > y) this._moveTo(r.left, y);
  }

  setOn(on) {
    this._on = on;
    if (this._checkbox) this._checkbox.checked = on;
    localStorage.setItem('varac_panel', on ? '1' : '0');
    this._update();
    this._load();
  }

  async _load() {
    if (this._el.hidden || document.hidden || this._busy) return;
    this._busy = true;
    try {
      const r = await fetch('varac.json', { cache: 'no-store' });
      this._data = r.ok ? await r.json() : null;
    } catch { this._data = null; }
    this._busy = false;
    this._update();
  }

  _update() {
    const show = this._on && this._category?.value !== 'broadcast';
    if (show === this._el.hidden) {
      this._el.hidden = !show;
      if (show) { this._restorePosition(); this._fit = true; }
    }
    if (!show || typeof spectrum === 'undefined') return;
    const d = this._data, now = Date.now() / 1000;
    // 3 minutes: the clocks of server and visitor may differ a little
    const live = d && now - d.updated < 180;
    // Only the tuned band: all amateur HF bands up to 20 m lie within 300 kHz of their VarAC frequency
    const here = khz => Math.abs(spectrum.frequency / 1000 - khz) < 300;
    const rows = (d?.stations || []).filter(s => here(s.khz));
    const heard = (d?.listening || []).filter(here);
    // A CQ shows where the station listens for answers
    const cells = rows.map(s => [s.call, s.kind, s.loc, (s.info || '').replaceAll(',', ''),
                                 String(s.khz + (s.hz || 0) / 1000),
                                 s.snr == null ? '' : (s.snr > 0 ? '+' : '') + s.snr + ' dB',
                                 Math.max(0, Math.round((now - s.time) / 60)) + ' min', s.hz, s.text, this._isTuned(s)]);
    const note = !live ? 'Decoder not running on this receiver'
      : !d.listening.length ? 'Decoder gets no audio'
      : !heard.length ? 'Not decoded on this band, only on ' + d.listening.join(', ') + ' kHz'
      : 'Listening on ' + heard.join(', ') + ' kHz' + (rows.length ? '' : ', nothing heard in the last hour');
    if (!this._mapEl.hidden) this._map.draw(rows, d?.stations || [], now);
    const shown = JSON.stringify([cells, note]);
    this._rows = rows;
    if (shown === this._shown) return;
    this._shown = shown;
    this._tbody.replaceChildren(...cells.flatMap((row, i) => {
      const tr = document.createElement('tr');
      tr.dataset.i = i;
      tr.title = (row[7] ? `Listens ${Math.abs(row[7])} Hz ${row[7] > 0 ? 'above' : 'below'} the calling frequency. ` : '')
                 + (/email|AI|BBS/.test(row[3]) ? 'Offers ' + row[3].replace('EmComm ', '').replaceAll(' ', ', ') + '. ' : '')
                 + (row[9] ? '' : 'Click to tune');
      row.slice(0, 7).forEach(text => tr.appendChild(document.createElement('td')).textContent = text);
      if (row[1] === 'CQ') tr.className = 'vap-cq';
      if (row[9]) tr.style.cursor = 'default';
      if (row[3].includes('EmComm')) tr.cells[3].className = 'vap-em';
      if (!row[8]) return tr;
      const msg = document.createElement('tr');                // a message to all, on its own line
      msg.dataset.i = i;
      msg.title = tr.title;
      msg.style.cursor = tr.style.cursor;
      tr.className = msg.className = 'vap-msg';
      const td = msg.appendChild(document.createElement('td'));
      td.colSpan = 7;
      td.textContent = row[8];
      return [tr, msg];
    }));
    this._el.querySelector('.oap-count').textContent = rows.length;
    this._el.querySelector('.oap-filter').textContent = note;
    if (this._fit) this._fitHeight();
  }

  // A click would change nothing: the page is already set to this station (the usual case for beacons)
  _isTuned(s) {
    return DigitalTune._hz === s.khz * 1000 + (s.hz || 0);
  }

  // Same steps as in onair-panel.js
  _tune(s) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (this._isTuned(s) && document.getElementById('mode').value === 'usb') return;
    const hz = s.khz * 1000 + (s.hz || 0);
    document.getElementById('freq').value = (hz / 1000).toFixed(3);
    setFrequencyW(false, 'usb');
    DigitalTune.set(hz);
    noteLabelMode(hz, 'usb');
  }
};
