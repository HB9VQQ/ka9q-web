// digital-tune.js — HB9VQQ fork
// After a click on a digital label in the spectrum (FT8, VarAC, SSTV ..., freq-markers.js) or on a
// row of the VarAC window, NR, EQ, Notch, RMNoise and Compress are not used: they change the tones, which
// matters to visitors who feed the sound into a decoder of their own. The on/off choices stay as
// they are and apply again as soon as another frequency is tuned.

window.DigitalTune = {
  _hz: Number(localStorage.getItem('digital_hz')) || 0,   // kept over a reload

  onChange: null,   // varac-panel.js closes its window with it

  set(hz) {
    this._hz = hz;
    if (hz) localStorage.setItem('digital_hz', hz); else localStorage.removeItem('digital_hz');
    this.onChange?.(hz);
  },

  get active() {
    return !!this._hz && typeof spectrum !== 'undefined' && Math.abs(spectrum.frequency - this._hz) <= 1;
  },

  // Forget it once another frequency is tuned. Not while (re)connecting: the frequency is the
  // default of the new session then.
  check() {
    if (this._hz && window._wsSynced && !this.active) this.set(0);
  },
};
