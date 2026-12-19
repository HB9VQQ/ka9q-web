// hb9vqq-ui.js — HB9VQQ fork UI components
// Extracted from radio.html block 1.
// Contains: spec/wf resizer, waterfall resize, UTC clock,
//           analog S-meter canvas renderer, floating S-meter panel.
// Do NOT merge this file with upstream radio.html.


/* ── Canvas painting ── */
const SPAN_LO = 14150000, SPAN_HI = 14350000;
let SPEC_FRAC = 0.40;   // mutable — dragged by spec-resizer

// Position the internal spec/wf split handle to match SPEC_FRAC
function positionSpecResizer() {
  const wrap = document.getElementById('wf-wrap');
  const h    = document.getElementById('spec-resizer');
  if (!wrap || !h) return;
  const frac = (typeof spectrum !== 'undefined' && spectrum.spectrumPercent)
    ? spectrum.spectrumPercent / 100
    : SPEC_FRAC;
  const specH = Math.round(wrap.clientHeight * frac);
  h.style.top = (specH - 2) + 'px';
}

// ── Spec/WF internal split drag ──
(function(){
  const handle  = document.getElementById('spec-resizer');
  const wfWrap  = document.getElementById('wf-wrap');
  const MIN_FRAC = 0.12, MAX_FRAC = 0.80;
  let dragging = false, startY = 0, startFrac = SPEC_FRAC;

  // Redraw DX overlay continuously during spec-resizer drag
  document.addEventListener('mousemove', () => {
    if (!dragging) return;   // only while this handle is dragged, not on every mouse move
    if (window._dxOverlay) requestAnimationFrame(() => window._dxOverlay.draw());
  });

  handle.addEventListener('mousedown', e => {
    dragging  = true;
    startY    = e.clientY;
    startFrac = SPEC_FRAC;
    handle.classList.add('dragging');
    document.body.style.cursor     = 'ns-resize';
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });

  document.addEventListener('mousemove', e => {
    if (!dragging) return;
    const H     = wfWrap.clientHeight;
    const delta = e.clientY - startY;
    SPEC_FRAC   = Math.min(MAX_FRAC, Math.max(MIN_FRAC, startFrac + delta / H));
    positionSpecResizer();
  });

  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('dragging');
    document.body.style.cursor     = '';
    document.body.style.userSelect = '';
    if (typeof spectrum !== 'undefined') {
      spectrum.setSpectrumPercent(Math.round(SPEC_FRAC * 100));
    }
  });

  // Touch
  handle.addEventListener('touchstart', e => {
    dragging  = true;
    startY    = e.touches[0].clientY;
    startFrac = SPEC_FRAC;
    handle.classList.add('dragging');
    e.preventDefault();
  }, { passive: false });

  document.addEventListener('touchmove', e => {
    if (!dragging) return;
    const H     = wfWrap.clientHeight;
    const delta = e.touches[0].clientY - startY;
    SPEC_FRAC   = Math.min(MAX_FRAC, Math.max(MIN_FRAC, startFrac + delta / H));
    positionSpecResizer();
    e.preventDefault();
  }, { passive: false });

  document.addEventListener('touchend', () => {
    dragging = false; handle.classList.remove('dragging');
    if (typeof spectrum !== 'undefined') {
      spectrum.setSpectrumPercent(Math.round(SPEC_FRAC * 100));
    }
  });
})();

const SPOTS = [
  {call:'VK2XX',  freq:14165000, mode:'SSB',  age:3},
  {call:'JA1ABC', freq:14178000, mode:'SSB',  age:9},
  {call:'K1ZZ',   freq:14195000, mode:'CW',   age:1},
  {call:'OZ5AAH', freq:14210000, mode:'FT8',  age:5},
  {call:'5B4AHJ', freq:14225000, mode:'SSB',  age:22},
  {call:'PY2YU',  freq:14238000, mode:'CW',   age:7},
  {call:'4X4DX',  freq:14252000, mode:'RTTY', age:16},
  {call:'ZL2BX',  freq:14270000, mode:'SSB',  age:4},
  {call:'LU3HY',  freq:14288000, mode:'SSB',  age:11},
  {call:'UA9XL',  freq:14302000, mode:'CW',   age:2},
];

const MCOL = {CW:'#00ffff',SSB:'#ffff00',FT8:'#ff40ff',FT4:'#ff40ff',RTTY:'#ff8800'};
const mc = m => MCOL[m]||'#888888';
const ageAlpha = (a,max=30) => Math.max(0.25, 1-(a/max)*0.75);
const f2x = (f,W) => (f-SPAN_LO)/(SPAN_HI-SPAN_LO)*W;

const SIGS = [
  {f:14165000,p:26},{f:14175000,p:18},{f:14178000,p:22},
  {f:14195000,p:52},{f:14210000,p:35},{f:14220000,p:16},
  {f:14225000,p:28},{f:14238000,p:40},{f:14252000,p:44},
  {f:14270000,p:20},{f:14288000,p:30},{f:14302000,p:55},
  {f:14315000,p:18},{f:14330000,p:22},
];

let frame=0;
// ── Demo waterfall animation ──────────────────────────────────────────────
// ── Waterfall resize ──
(function(){
  const handle = document.getElementById('wf-resizer');
  const wfWrap = document.getElementById('wf-wrap');
  const app    = document.getElementById('app');
  const MIN_H  = 80;

  // Set initial height: fill available space minus all fixed strips
  function fixedHeight() {
    let h = 0;
    for (const el of app.children) {
      if (el === wfWrap || el === handle) continue;
      h += el.offsetHeight;
    }
    return h;
  }
  function initHeight() {
    const saved = localStorage.getItem('wf_wrap_height');
    if (saved && parseFloat(saved) > MIN_H) {
      wfWrap.style.height = saved + 'px';
    } else {
      const avail = window.innerHeight - fixedHeight() - handle.offsetHeight;
      wfWrap.style.height = Math.max(MIN_H, avail) + 'px';
    }
  }
  window.addEventListener('load', initHeight);
  window.addEventListener('resize', initHeight);

  let startY = 0, startH = 0, dragging = false;

  // Redraw DX overlay continuously during spec-resizer drag
  document.addEventListener('mousemove', () => {
    if (!dragging) return;   // only while this handle is dragged, not on every mouse move
    if (window._dxOverlay) requestAnimationFrame(() => window._dxOverlay.draw());
  });

  handle.addEventListener('mousedown', e => {
    dragging = true;
    startY   = e.clientY;
    startH   = wfWrap.offsetHeight;
    handle.classList.add('dragging');
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });

  document.addEventListener('mousemove', e => {
    if (!dragging) return;
    const delta = e.clientY - startY;
    const newH  = Math.max(MIN_H, startH + delta);
    wfWrap.style.height = newH + 'px';
  });

  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    localStorage.setItem('wf_wrap_height', wfWrap.offsetHeight);
    if (typeof spectrum !== 'undefined') {
      spectrum.resize();
      if (typeof syncOverlaySize === 'function') syncOverlaySize();
    }
  });

  // Touch support
  handle.addEventListener('touchstart', e => {
    dragging = true;
    startY   = e.touches[0].clientY;
    startH   = wfWrap.offsetHeight;
    handle.classList.add('dragging');
    e.preventDefault();
  }, { passive: false });

  document.addEventListener('touchmove', e => {
    if (!dragging) return;
    const delta = e.touches[0].clientY - startY;
    wfWrap.style.height = Math.max(MIN_H, startH + delta) + 'px';
    e.preventDefault();
  }, { passive: false });

  document.addEventListener('touchend', () => {
    dragging = false;
    handle.classList.remove('dragging');
    if (typeof spectrum !== 'undefined') {
      spectrum.resize();
      if (typeof syncOverlaySize === 'function') syncOverlaySize();
    }
  });
})();


// ── Clock ──
function tick() {
  const n=new Date();
  document.getElementById('clock').textContent =
    n.getUTCHours().toString().padStart(2,'0')+':'+
    n.getUTCMinutes().toString().padStart(2,'0')+':'+
    n.getUTCSeconds().toString().padStart(2,'0')+' UTC';
}
setInterval(tick,1000); tick();


// ── Callsign uppercase ──
const _callInp = document.querySelector('.call-inp'); if (_callInp) _callInp.addEventListener('input',function(){
  const s=this.selectionStart;
  this.value=this.value.toUpperCase();
  this.setSelectionRange(s,s);
});

// ── Audio button ──


// The analog S-meter is drawn by drawAnalogSMeter() in smeter.js. A second,
// unused copy here referenced undefined variables and was overwritten anyway
// (smeter.js is loaded with defer, so it runs later); removed.

// ── Floating S-meter toggle + drag ──
(function(){
  const panel  = document.getElementById('smeter-float');
  const btn    = document.getElementById('smeter-popup-btn');
  const close  = document.getElementById('smeter-float-close');
  const hdr    = document.getElementById('smeter-float-hdr');
  let visible  = false;
  let dragX=0, dragY=0, dragging=false;
  let panelX=0, panelY=0;

  function show() {
    visible = true;
    panel.style.display = 'block';
    btn.style.color        = 'var(--teal)';
    btn.style.borderColor  = 'var(--teal-dim)';
    btn.style.background   = 'rgba(0,212,200,0.08)';
    const box = document.getElementById('analog_smeter_box');
    if (box) box.style.display = 'block';
  }
  function hide() {
    visible = false;
    panel.style.display = 'none';
    btn.style.color       = 'var(--teal-dim)';
    btn.style.borderColor = 'var(--rule2)';
    btn.style.background  = 'var(--ink3)';
    const box = document.getElementById('analog_smeter_box');
    if (box) box.style.display = 'none';
  }

  btn.addEventListener('click', () => visible ? hide() : show());
  close.addEventListener('click', () => {
    hide();
    const ck = document.getElementById('ckAnalogSMeter');
    if (ck) { ck.checked = false; }
    if (typeof setAnalogMeterVisible === 'function') setAnalogMeterVisible(false);
  });

  // Drag
  hdr.addEventListener('mousedown', e => {
    dragging = true;
    const rect = panel.getBoundingClientRect();
    dragX = e.clientX - rect.left;
    dragY = e.clientY - rect.top;
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });
  document.addEventListener('mousemove', e => {
    if (!dragging) return;
    panel.style.right = 'auto';
    panel.style.left  = (e.clientX - dragX) + 'px';
    panel.style.top   = (e.clientY - dragY) + 'px';
  });
  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    document.body.style.userSelect = '';
  });

  // Expose visibility state for external queries
  window._smeterFloatVisible = () => visible;
})();
document.querySelectorAll('.leg').forEach(l=>{
  l.addEventListener('click',function(){this.classList.toggle('on');});
});
