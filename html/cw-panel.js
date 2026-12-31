// cw-panel.js — HB9VQQ fork
// CW decoder window. Opens by itself in the modes CWU and CWL; once closed it stays closed until
// it is switched on again under Options. The decoding runs in cw-decoder-worker.js, which is
// loaded (16 MB) only when the window is shown for the first time.

window.CwPanel = class CwPanel extends FloatingWindow {
  // only: 'rmnoise' or 'receiver' decodes just this source (comparison, see the end of the file)
  constructor(only) {
    super();
    this._only = only;
    this._posKey = 'cw_panel_pos' + (only ? '_' + only : '');
    this._worker = null; this._lastAudio = 0; this._lastRm = -Infinity; this._rmNumber = NaN; this._tuned = null; this._state = '';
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
      <div class="oap-hdr"><span>CW DECODER${{ rmnoise: ': WITH RMNOISE', receiver: ': WITHOUT RMNOISE' }[this._only] || ''}</span><span class="cwp-status"></span>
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
    if (this._checkbox) this._checkbox.checked = on;
    localStorage.setItem('cw_panel', on ? '1' : '0');
    this.update();
  }

  update() {
    const mode = document.getElementById('mode').value;
    const show = this._on && (mode === 'cwu' || mode === 'cwl');
    if (show === this._el.hidden) {
      this._el.hidden = !show;
      if (show) { this._restorePosition(); this._start(); }
      this._restart();
    }
    if (!show) return;
    const tuned = mode + spectrum.frequency;
    if (tuned !== this._tuned) { this._tuned = tuned; this._restart(); }
    this._el.querySelector('.cwp-status').textContent =
      this._state || (performance.now() - this._lastAudio > 2000 ? 'no audio'
        : this._source === 'rmnoise' ? 'with RMNoise' : '');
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
      else if (data.run === this._run) this._show(data);
    };
  }

  // Other station or cleared: what comes next starts on a new line
  _restart() {
    this._run = (this._run || 0) + 1;
    this._worker?.postMessage({ run: this._run });
    if (this._pending.textContent) this._final.textContent += this._pending.textContent;
    this._pending.textContent = '';
    this._newLine = this._final.textContent !== '';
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
    // While RMNoise delivers, its output is decoded instead
    const rm = window.rmNoiseBridge;
    if (!this._only && rm && rm.enabled && !rm.bypass && performance.now() - this._lastRm < 1000) return;
    this._decode('receiver', new Int16Array(bytes.slice().buffer));
  }

  // Audio after RMNoise as the visitor hears it (with the mix setting), 12 kHz; called by rmnoise.js
  feedRmNoise(samples, number) {
    const rm = window.rmNoiseBridge;
    if (!rm.enabled || rm.bypass || rm.inputRate !== 12000) return;
    const lost = number - this._rmNumber - 1;
    if (lost < 0 && lost > -50) return;            // too late, already replaced
    this._rmNumber = number;
    this._lastRm = performance.now();
    const toPcm = frame => Int16Array.from(frame, v => Math.max(-32767, Math.min(32767, v * 32767)));
    // A lost frame (48 ms) is as long as a dot: take the received audio for it
    if (lost <= 10) for (let i = lost; i > 0; i--) this._decode('rmnoise', toPcm(this._received(rm, number - i) || samples));
    this._decode('rmnoise', toPcm(samples));
  }

  // Received audio at the time of a frame of RMNoise, whose output is 465 samples late (see rmNoise_blendFrame)
  _received(rm, number) {
    const before = rm.origFrameMap.get(number - 1), frame = rm.origFrameMap.get(number);
    if (!before || !frame) return null;
    const out = new Float32Array(frame.length), late = 465;
    out.set(before.subarray(before.length - late));
    out.set(frame.subarray(0, frame.length - late), late);
    return out;
  }

  _decode(source, pcm) {
    if (this._only && source !== this._only) return;
    this._lastAudio = performance.now();
    if (this._el.hidden || !this._worker) return;
    if (source !== this._source) { this._source = source; this._restart(); }
    this._worker.postMessage(pcm);
  }
};

// Test page radio.html?cwtest: the same reception decoded with and without RMNoise, in two windows
window.CwCompare = class CwCompare {
  constructor() {
    this._panels = ['rmnoise', 'receiver'].map(only => new CwPanel(only));
    if (!localStorage.getItem('cw_panel_pos_receiver')) this._panels[1]._el.style.top = '480px';
  }
  feed(bytes) { this._panels.forEach(p => p.feed(bytes)); }
  feedRmNoise(samples, number) { this._panels.forEach(p => p.feedRmNoise(samples, number)); }
};
