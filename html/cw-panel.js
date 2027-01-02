// cw-panel.js — HB9VQQ fork
// CW decoder window. Opens by itself in the modes CWU and CWL; once closed it stays closed until
// it is switched on again under Options. The decoding runs in cw-decoder-worker.js, which is
// loaded (16 MB) only when the window is shown for the first time.
// On labels with `rtty` in freq-markers.js (DK0WCY) it listens for RTTY too and shows that while it lasts.
// A click on such a label always opens it; leaving the frequency closes it again, unless it was open before.

window.CwPanel = class CwPanel extends FloatingWindow {
  constructor() {
    super();
    this._posKey = 'cw_panel_pos';
    this._worker = null; this._lastAudio = 0; this._tuned = null; this._state = '';
    this._label = 0; this._away = false;            // see openFor()
    this._rtty = new RttyDecoding(d => this._showRtty(d)); this._inRtty = false;
    this._build();
    this._checkbox = document.getElementById('ckCwPanel');
    this._checkbox?.addEventListener('change', () => this.setOn(this._checkbox.checked));
    // setMode() assigns the mode without an event
    setInterval(() => this.update(), 500);
    this.setOn(localStorage.getItem('cw_panel') !== '0');
  }

  _build() {
    const el = this._el = document.createElement('div');
    el.id = 'cw-panel'; el.hidden = true;
    el.innerHTML = `
      <div class="oap-hdr"><span>CW DECODER</span><span class="cwp-status"></span>
        <button type="button" class="cwp-clear" title="Clear the text">Clear</button>
        <button type="button" title="Close (open again under Options)">\u2715</button></div>
      <div class="cwp-text"><span class="cwp-final"></span><span class="cwp-pending"></span></div>`;
    document.body.appendChild(el);
    this._text = el.querySelector('.cwp-text');
    this._final = el.querySelector('.cwp-final');
    this._pending = el.querySelector('.cwp-pending');
    el.querySelector('.cwp-clear').addEventListener('click', () => {
      this._final.textContent = this._pending.textContent = '';
      this._restart();
    });
    el.querySelector('.cwp-clear + button').addEventListener('click', () => this.setOn(false));
    this._makeDraggable(el.querySelector('.oap-hdr'));
  }

  setOn(on) {
    this._on = on;
    this._label = 0; this._away = false;
    if (this._checkbox) this._checkbox.checked = on;
    localStorage.setItem('cw_panel', on ? '1' : '0');
    this.update();
  }

  // Click on a label: open until another frequency is tuned. hz: already tuned
  openFor(hz) {
    if (!this._label) this._before = !this._el.hidden;
    this._label = hz;
    this.update();
  }

  update() {
    const mode = document.getElementById('mode').value, cw = mode === 'cwu' || mode === 'cwl';
    // not while (re)connecting: the frequency is the default of the new session then
    if (this._label && window._wsSynced && (!cw || Math.abs(spectrum.frequency - this._label) > 200)) {
      this._label = 0;
      this._away = !this._before;
    }
    if (!cw) this._away = false;                    // opens by itself the next time CW is chosen
    const show = cw && (!!this._label || (this._on && !this._away));
    if (show === this._el.hidden) {
      this._el.hidden = !show;
      if (show) { this._restorePosition(); this._start(); }
      this._restart();
    }
    const rtty = show && FREQ_MARKERS.some(m => m.rtty && m.khz.some(khz => Math.abs(spectrum.frequency - khz * 1000) <= 200));
    if (rtty !== this._rtty.running) {
      if (rtty) this._rtty.start(); else this._rtty.stop();
      this._inRtty = false;
    }
    if (!show) return;
    const tuned = mode + spectrum.frequency;
    if (tuned !== this._tuned) { this._tuned = tuned; this._restart(); }
    this._el.querySelector('.cwp-status').textContent =
      this._inRtty ? 'RTTY' : this._state || (performance.now() - this._lastAudio > 2000 ? 'no audio' : '');
  }

  _start() {
    if (this._worker) return;
    this._state = 'loading\u2026';
    const fail = message => {
      console.error('CW decoder:', message);
      this._state = 'not available: ' + message;
      this._worker?.terminate();
      this._worker = null;                         // showing the window again retries
    };
    this._worker = new Worker('cw-decoder-worker.js');
    this._worker.onerror = e => fail(e.message || 'could not load');
    this._worker.onmessage = ({ data }) => {
      if (data.type === 'ready') this._state = '';
      else if (data.type === 'error') fail(data.message);
      else if (data.run === this._run && !this._inRtty) this._show(data);
    };
  }

  // Other station or cleared: what comes next starts on a new line
  _restart() {
    this._run = (this._run || 0) + 1;
    this._worker?.postMessage({ run: this._run });
    this._rtty.restart(); this._inRtty = false;
    if (this._pending.textContent) this._final.textContent += this._pending.textContent;
    this._pending.textContent = '';
    this._newLine = this._final.textContent !== '';
  }

  _showRtty({ text, mode }) {
    if (!mode) {
      if (this._inRtty) this._restart();            // back to CW
      return;
    }
    if (!this._inRtty) {
      this._inRtty = true;
      this._pending.textContent = '';               // what the CW decoder made of the RTTY signal
      this._newLine = this._final.textContent !== '';
      this.update();
    }
    if (text) this._show({ final: text, pending: '' });
  }

  _show({ final, pending }) {
    const atEnd = this._text.scrollHeight - this._text.scrollTop - this._text.clientHeight < 30;
    if (final) {
      let text = this._final.textContent;
      if (this._newLine) { text += '\n'; this._newLine = false; }
      if (!text || text.endsWith('\n')) text += final.trimStart(); else text += final;
      this._final.textContent = text.slice(-5000);
    }
    this._pending.textContent = this._newLine && pending ? '\n' + pending.trimStart() : pending;
    if (atEnd) this._text.scrollTop = this._text.scrollHeight;
  }

  // 16 bit mono audio of the receiver at 12 kHz, as bytes; called by radio.js
  feed(bytes) {
    this._lastAudio = performance.now();
    if (this._el.hidden) return;
    this._rtty.feed(bytes);
    if (!this._worker || this._inRtty) return;
    this._worker.postMessage(new Int16Array(bytes.slice().buffer));
  }
};
