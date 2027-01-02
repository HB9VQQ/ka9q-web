// rtty-panel.js — HB9VQQ fork
// RttyDecoding: the decoder of rtty-decoder-worker.js, used by the RTTY window here and by the CW window
// (cw-panel.js) on the frequencies of DK0WCY, which sends its report in CW and RTTY.
// RttyPanel: optional window, switched on and off under Options, off by default.

window.RttyDecoding = class RttyDecoding {
  // show({ text, mode, tone }): mode is '' while there is no RTTY signal; fail() when the worker does not load
  constructor(show, fail) { this._show = show; this._fail = fail; this._worker = null; this._run = 0; }
  get running() { return !!this._worker; }
  start() {
    if (this._worker) return;
    const worker = this._worker = new Worker('rtty-decoder-worker.js');
    worker.onerror = e => { console.error('RTTY decoder:', e.message); if (this._worker === worker) { this.stop(); this._fail?.(); } };
    worker.onmessage = ({ data }) => { if (this._worker === worker && data.run === this._run) this._show(data); };
    this.restart();
  }
  stop() { this._worker?.terminate(); this._worker = null; }
  restart() { this._worker?.postMessage({ run: ++this._run }); }
  feed(bytes) { this._worker?.postMessage(new Int16Array(bytes.slice().buffer)); }
};

window.RttyPanel = class RttyPanel extends FloatingWindow {
  constructor() {
    super();
    this._posKey = 'rtty_panel_pos';
    this._lastAudio = 0; this._state = ''; this._tuned = null;
    this._decoding = new RttyDecoding(d => this._add(d), () => { this._failed = true; });
    const el = this._el = document.createElement('div');
    el.id = 'rtty-panel'; el.hidden = true;
    el.innerHTML = `
      <div class="oap-hdr"><span>RTTY DECODER</span><span class="cwp-status"></span>
        <button type="button" class="cwp-clear" title="Clear the text">Clear</button>
        <button type="button" title="Close (open again under Options)">\u2715</button></div>
      <div class="cwp-text"></div>`;
    document.body.appendChild(el);
    this._text = el.querySelector('.cwp-text');
    el.querySelector('.cwp-clear').addEventListener('click', () => { this._text.textContent = ''; });
    el.querySelector('.cwp-clear + button').addEventListener('click', () => this.setOn(false));
    this._makeDraggable(el.querySelector('.oap-hdr'));
    this._checkbox = document.getElementById('ckRttyPanel');
    this._checkbox?.addEventListener('change', () => this.setOn(this._checkbox.checked));
    setInterval(() => this._update(), 300);
    this.setOn(localStorage.getItem('rtty_panel') === '1');
  }

  setOn(on) {
    if (this._checkbox) this._checkbox.checked = on;
    localStorage.setItem('rtty_panel', on ? '1' : '0');
    this._el.hidden = !on;
    this._failed = false; this._state = '';
    if (on) { this._restorePosition(); this._decoding.start(); this._update(); } else this._decoding.stop();
  }

  _update() {
    if (this._el.hidden) return;
    const tuned = document.getElementById('mode').value + (typeof spectrum === 'undefined' ? '' : spectrum.frequency);
    if (tuned !== this._tuned) {                    // another station: new line
      this._tuned = tuned; this._state = '';
      this._decoding.restart();
      if (this._text.textContent && !this._text.textContent.endsWith('\n')) this._text.textContent += '\n';
    }
    this._el.querySelector('.cwp-status').textContent = this._failed ? 'decoder not available'
      : performance.now() - this._lastAudio > 2000 ? 'no audio' : this._state || 'listening\u2026';
  }

  _add({ text, mode, tone }) {
    this._state = mode && `${mode}, ${tone} Hz`;
    if (!text) return;
    const box = this._text, atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
    box.textContent = (box.textContent + text).replace(/^\s+/, '').replace(/\n{3,}/g, '\n\n').slice(-5000);
    if (atEnd) box.scrollTop = box.scrollHeight;
  }

  // 16 bit mono audio of the receiver at 12 kHz, as bytes; called by radio.js
  feed(bytes) {
    this._lastAudio = performance.now();
    if (!this._el.hidden) this._decoding.feed(bytes);
  }
};
