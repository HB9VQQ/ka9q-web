// olivia-panel.js — HB9VQQ fork
// Olivia decoder window. Opened by a click on the OLIVIA label in the spectrum (hb9vqq-init.js) and closed when
// that frequency is left. The decoding runs in olivia-decoder-worker.js, only while the window is open.

window.OliviaPanel = class OliviaPanel extends FloatingWindow {
  constructor() {
    super();
    this._posKey = 'olivia_panel_pos';
    this._worker = null; this._run = 0; this._hz = 0; this._lastAudio = 0; this._state = '';
    const el = this._el = document.createElement('div');
    el.id = 'olivia-panel'; el.hidden = true;
    el.innerHTML = `
      <div class="oap-hdr"><span>OLIVIA</span><span class="cwp-status"></span>
        <select title="Tones / bandwidth; Auto finds it">
          ${['Auto', '8/250', '8/500', '16/500', '32/1000', '4/250', '4/125', '16/1000']
            .map(m => `<option value="${m.toLowerCase()}">${m}</option>`).join('')}</select>
        <button type="button" class="olp-clear" title="Clear the text">Clear</button>
        <button type="button" class="olp-close" title="Close and stop the decoder">\u2715</button></div>
      <div class="cwp-text"></div>`;
    document.body.appendChild(el);
    this._text = el.querySelector('.cwp-text');
    this._select = el.querySelector('select');
    this._select.value = localStorage.getItem('olivia_mode') || 'auto';
    if (!this._select.value) this._select.value = 'auto';
    this._select.addEventListener('change', () => {
      localStorage.setItem('olivia_mode', this._select.value);
      this._restart();
    });
    el.querySelector('.olp-clear').addEventListener('click', () => { this._text.textContent = ''; });
    el.querySelector('.olp-close').addEventListener('click', () => this.close());
    this._makeDraggable(el.querySelector('.oap-hdr'));
    setInterval(() => this._update(), 300);
  }

  // hz: the dial frequency of the label, DigitalTune is already set to it
  open(hz) {
    if (!this._el.hidden && hz === this._hz) return;
    this._hz = hz;
    this._text.textContent = '';
    this._el.hidden = false;
    this._restorePosition();
    this._start();
    this._update();
  }

  close() {
    this._el.hidden = true;
    this._worker?.terminate();
    this._worker = null;
  }

  _start() {
    this._worker?.terminate();
    const worker = this._worker = new Worker('olivia-decoder-worker.js');
    worker.onerror = e => {
      console.error('Olivia decoder:', e.message);
      this._state = 'decoder not available';
      worker.terminate();
      if (this._worker === worker) this._worker = null;
    };
    worker.onmessage = ({ data }) => { if (data.run === this._run) this._show(data); };
    this._restart();
  }

  _restart() {
    this._state = '';
    this._worker?.postMessage({ run: ++this._run, mode: this._select.value });
  }

  _update() {
    if (this._el.hidden) return;
    if (DigitalTune._hz !== this._hz || document.getElementById('band_category')?.value === 'broadcast') return this.close();
    this._el.querySelector('.cwp-status').textContent =
      performance.now() - this._lastAudio > 2000 ? 'no audio' : this._state || 'listening\u2026';
  }

  _show({ text, mode, offset }) {
    this._state = `${mode}, ${offset > 0 ? '+' : ''}${Math.round(offset)} Hz`;
    const box = this._text, atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
    let all = box.textContent;
    for (const ch of text) all = ch === '\b' ? all.slice(0, -1) : all + ch;
    box.textContent = all.replace(/^\s+/, '').slice(-5000);
    if (atEnd) box.scrollTop = box.scrollHeight;
  }

  // 16 bit mono audio of the receiver at 12 kHz, as bytes; called by radio.js
  feed(bytes) {
    this._lastAudio = performance.now();
    if (!this._el.hidden) this._worker?.postMessage(new Int16Array(bytes.slice().buffer));
  }
};
