// floating-window.js — HB9VQQ fork
// Shared by the optional windows (onair-panel.js, cw-panel.js, ...): drag by the header,
// remember the position, stay inside the page. Subclasses set this._el and this._posKey.

window.FloatingWindow = class FloatingWindow {
  _makeDraggable(hdr) {
    let dx = 0, dy = 0;
    hdr.addEventListener('pointerdown', e => {
      if (e.target.closest('button, select')) return;
      const r = this._el.getBoundingClientRect();
      dx = e.clientX - r.left; dy = e.clientY - r.top;
      hdr.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    hdr.addEventListener('pointermove', e => {
      if (hdr.hasPointerCapture(e.pointerId)) this._moveTo(e.clientX - dx, e.clientY - dy);
    });
    hdr.addEventListener('lostpointercapture', () => {
      this._keepInside();
      const r = this._el.getBoundingClientRect();
      localStorage.setItem(this._posKey, JSON.stringify([Math.round(r.left), Math.round(r.top)]));
    });
    window.addEventListener('resize', () => this._keepInside());
  }
  _moveTo(x, y) {
    Object.assign(this._el.style, { left: x + 'px', top: y + 'px', right: 'auto' });
  }
  _keepInside() {
    if (this._el.hidden) return;
    const r = this._el.getBoundingClientRect();
    const x = Math.max(0, Math.min(r.left, window.innerWidth - r.width));
    const y = Math.max(0, Math.min(r.top, window.innerHeight - 40));
    if (x !== r.left || y !== r.top) this._moveTo(x, y);
  }
  _restorePosition() {
    try {
      const [x, y] = JSON.parse(localStorage.getItem(this._posKey));
      if (Number.isFinite(x) && Number.isFinite(y)) this._moveTo(x, y);
    } catch { /* not moved yet: position from the style sheet */ }
    this._keepInside();
  }
};
