// freq-markers.js — HB9VQQ fork
// Marks well-known amateur frequencies (FT8, SSTV, WSPR, ...) in the noise at the bottom of the
// spectrum, just above the waterfall.
// Switched on and off under Options, on by default. Not shown while the band category is
// Broadcast. A click on a label tunes to the
// dial frequency and sets the mode.
//
// Sources: IARU Region 1 HF band plan 2020 (image, QRP, digital voice, emergency, beacons),
// sigidwiki.com (WSPR, JS8) and the usual WSJT-X dial frequencies (FT8, FT4);
// VarAC: published calling frequency list (17 m: some lists say 18107); Olivia: the
// suggested calling frequencies of oliviadigitalmode.org (July 2023) without Region 2 and 10142.5 (16/1000);
// DK0WCY: cq.sk/en/majak-dk0wcy.

// Order = priority when there is no room for all labels. offset and width in kHz: where the
// signals are, seen from the dial frequency (mirrored in LSB); width 0 = a single frequency.
// info, linkText, link: lines and web page for the info box while the mouse is over the label
// rtty: sends RTTY too, the CW window decodes both there (cw-panel.js)
// digital: a click also switches NR, EQ, Notch, RMNoise and Compress off (digital-tune.js)
const FREQ_MARKERS = [
  { label: 'FT8',  name: 'FT8', digital: true, mode: 'usb', offset: 0, width: 3, color: '#ff40ff',
    khz: [1840, 3573, 5357, 7074, 10136, 14074, 18100, 21074, 24915, 28074] },
  { label: 'SSTV', name: 'SSTV, pictures', digital: true, mode: 'ssb', offset: 0, width: 3, color: '#ffa040',
    khz: [3735, 7165, 14230, 21340, 28680] },
  { label: 'FT4',  name: 'FT4', digital: true, mode: 'usb', offset: 0, width: 3, color: '#ff80c0',
    khz: [3575, 7047.5, 10140, 14080, 18104, 21140, 24919, 28180] },
  { label: 'WSPR', name: 'WSPR beacons', digital: true, mode: 'usb', offset: 1.4, width: 0.2, color: '#60ff90',
    khz: [1836.6, 3568.6, 5364.7, 7038.6, 10138.7, 14095.6, 18104.6, 21094.6, 24924.6, 28124.6] },
  { label: 'JS8',  name: 'JS8Call', digital: true, mode: 'usb', offset: 0, width: 3, color: '#b090ff',
    khz: [1842, 3578, 7078, 10130, 14078, 18104, 21078, 24922, 28078] },
  { label: 'PSK31', name: 'PSK31', digital: true, mode: 'usb', offset: 0, width: 3, color: '#70c8ff',
    khz: [1838, 3580, 7040, 14070, 21070, 24920, 28120] },
  { label: 'VarAC', name: 'VarAC chat (VARA), calling frequency', digital: true, mode: 'usb', offset: 0, width: 3, color: '#ffd060',
    khz: [3595, 7105, 10133, 14105, 18106, 21105, 24927, 28105] },
  // 8/250, 250 Hz wide around 1500 Hz audio
  { label: 'OLIVIA', name: 'Olivia 8/250, calling frequency', digital: true, mode: 'usb', offset: 1.375, width: 0.25, color: '#a0e070',
    khz: [1837.5, 3581.5, 7038.5, 7071.5, 10141.5, 14071.5, 18097.5, 21071.5, 24921.5, 28121.5] },
  { label: 'OLIVIA', name: 'Olivia 32/1000, calling frequency', digital: true, mode: 'usb', offset: 1, width: 1, color: '#a0e070',
    khz: [14106] },
  { label: 'NCDXF', name: 'NCDXF/IARU beacons', mode: 'cwu', width: 0, color: '#60ff90',
    khz: [14100, 18110, 21150, 24930, 28200] },
  // 30 m: all day, 80 m: only some hours of the day
  { label: 'DK0WCY', name: 'DK0WCY aurora beacon, space weather in CW and RTTY', mode: 'cwu', width: 0, color: '#60ff90',
    khz: [3579, 10144], rtty: true,
    info: ['Scheggerott near Flensburg, Germany, 30 W', '10144 kHz: all day, 3579 kHz: 07-08 and 15-18 UTC (summer 1 h earlier)'],
    linkText: 'Meaning of the CW report: cq.sk', link: 'https://cq.sk/en/majak-dk0wcy' },
  { label: 'CW QRP', name: 'CW QRP (low power)', mode: 'cwu', width: 0, color: '#40e0e0',
    khz: [1836, 3560, 7030, 10116, 14060, 18086, 21060, 24906, 28060] },
  { label: 'SSB QRP', name: 'SSB QRP (low power)', mode: 'ssb', width: 0, color: '#e8e060',
    khz: [3690, 7090, 14285, 18130, 21285, 24950, 28360] },
  { label: 'DV',   name: 'Digital voice', mode: 'ssb', width: 0, color: '#c0c8d0',
    khz: [3630, 7070, 14130, 18150, 21180, 24960, 28330] },
  { label: 'EMCOM', name: 'Emergency communication', mode: 'ssb', width: 0, color: '#ff7070',
    khz: [3760, 7110, 14300, 18160, 21360] },
];

window.FreqMarkers = class FreqMarkers {
  constructor(spectrumRef) {
    this._spectrum = spectrumRef; this._boxes = []; this._drawn = '';
    this._list = FREQ_MARKERS.flatMap(({ khz, ...m }) => khz.map(dial => {
      const mode = m.mode === 'ssb' ? (dial < 10000 ? 'lsb' : 'usb') : m.mode;
      const low = mode === 'lsb' ? dial - (m.offset || 0) - m.width : dial + (m.offset || 0);
      return { ...m, mode, dial, low, high: low + m.width };
    }));
    this._wrap = document.getElementById('wf-wrap');
    this._canvas = document.createElement('canvas');
    this._canvas.id = 'freq-markers';
    Object.assign(this._canvas.style, { pointerEvents: 'none', zIndex: '2' });
    this._wrap.appendChild(this._canvas);
    this._checkbox = document.getElementById('ckFreqMarkers');
    this._category = document.getElementById('band_category');
    this.on = localStorage.getItem('freq_markers') !== '0';
    if (this._checkbox) {
      this._checkbox.checked = this.on;
      this._checkbox.addEventListener('change', () => {
        this.on = this._checkbox.checked;
        localStorage.setItem('freq_markers', this.on ? '1' : '0');
        this.update();
      });
    }
    this._category?.addEventListener('change', () => this.update());
    const c = spectrumRef.canvas;
    c.addEventListener('mousemove', e => {
      const r = c.getBoundingClientRect();
      const m = e.buttons ? null : this.atPoint(e.clientX - r.left, e.clientY - r.top);
      c.title = m && !m.link ? `${m.name}: ${m.dial} kHz ${m.mode.toUpperCase()}, click to tune` : '';
      if (m) c.style.cursor = 'pointer';
    });
    setInterval(() => this.update(), 250);   // spectrum.js has no event for a new span
    this.update();
  }

  /** The marker whose label is at this point in CSS pixels, or undefined */
  atPoint(x, y) {
    return this._boxes.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.marker;
  }

  update() {
    const { start_freq: start, spanHz: span, spectrumPercent } = this._spectrum;
    const w = this._wrap.offsetWidth, h = this._wrap.offsetHeight, dpr = window.devicePixelRatio || 1;
    const show = this.on && this._category?.value !== 'broadcast' && span > 0 && span <= 5e6;
    const key = [show, start, span, w, h, dpr, spectrumPercent].join();
    if (key === this._drawn) return;
    this._drawn = key;
    this._canvas.width = Math.round(w * dpr); this._canvas.height = Math.round(h * dpr);
    this._boxes = [];
    if (show) this._draw(this._canvas.getContext('2d'), start / 1000, w / (span / 1000), w, h, dpr);
  }

  _draw(ctx, startKhz, pxPerKhz, w, h, dpr) {
    const ROW = 12, ROWS = 3, FOOT = 10;     // in the noise; FOOT = gap to the waterfall
    const specH = Math.round(h * (this._spectrum.spectrumPercent ?? 50) / 100);
    const top = specH - FOOT - ROWS * ROW;
    if (top < 20) return;                    // spectrum too low or switched off
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = 'bold 9px Arial, sans-serif'; ctx.textBaseline = 'middle';
    for (const marker of this._list) {
      const x1 = (marker.low - startKhz) * pxPerKhz, x2 = (marker.high - startKhz) * pxPerKhz;
      if (x2 < 0 || x1 > w) continue;
      const bw = Math.ceil(ctx.measureText(marker.label).width) + 6;
      const x = Math.max(0, Math.min(Math.round(x1), w - bw));
      const row = [...Array(ROWS).keys()].find(r => !this._boxes.some(b =>
        b.row === r && x < b.x + b.w + 2 && x + bw + 2 > b.x));
      if (row === undefined) continue;       // no room: leave it out, more appear when zooming in
      const y = top + (ROWS - 1 - row) * ROW;   // from the bottom up
      this._boxes.push({ x, y, w: bw, h: ROW - 1, row, marker, x1, x2 });
    }
    for (const { marker, x1, x2 } of this._boxes) {
      ctx.fillStyle = marker.color;
      ctx.globalAlpha = x2 - x1 > 3 ? 0.30 : 0.70;
      ctx.fillRect(x1, top, Math.max(1, x2 - x1), specH - top);
    }
    for (const { x, y, w: bw, h: bh, marker } of this._boxes) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#10141c'; ctx.fillRect(x, y, bw, bh);
      ctx.fillStyle = marker.color; ctx.fillRect(x, y, 2, bh);
      ctx.fillText(marker.label, x + 4, y + bh / 2 + 0.5);
    }
  }
};
