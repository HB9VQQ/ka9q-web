// hb9vqq-init.js — HB9VQQ fork custom initialisation
// Extracted from radio.html. Loaded after dx-cluster.js.
// Do NOT merge this file with upstream radio.html.

// ════════════════════════════════════════════════════
// // ── DX Cluster initialisation ──
// ════════════════════════════════════════════════════

// ── DX Cluster initialisation ──────────────────────────────────────────────
// dxCanvas declared at outer scope so syncOverlaySize() is accessible from
// the window resize listener and wf-resizer mouseup handler.
let dxCanvas;

function syncOverlaySize() {
  if (!dxCanvas || typeof spectrum === 'undefined') return;
  const dpr = window.devicePixelRatio || 1;
  const wfw = document.getElementById('wf-wrap');
  dxCanvas.width  = wfw.offsetWidth;
  dxCanvas.height = wfw.offsetHeight;

  dxCanvas.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
}

function setSolPill(label, value, cssClass) {
  document.querySelectorAll('.sol-pill').forEach(pill => {
    const lbl = pill.querySelector('.lbl');
    if (lbl && lbl.textContent.trim() === label) {
      const val = pill.querySelector('.val');
      if (val) { val.textContent = value; val.className = 'val ' + cssClass; }
    }
  });
}

// spectrum is created inside fetch('optionsDialog.html').then() → init() in radio.js.
// That fetch is async — DOMContentLoaded fires before it resolves, leaving spectrum
// undefined. Poll at 50 ms until spectrum exists before wiring up dx-cluster.
(function waitForSpectrum() {
  if (typeof spectrum === 'undefined' || spectrum === null) {
    setTimeout(waitForSpectrum, 50);
    return;
  }

  const dxCluster = new DXCluster(
    (document.querySelector('.bridge-inp') || {value: ''}).value || (window.STATION_CONFIG && STATION_CONFIG.dxClusterWs) || 'wss://dxmap.hb9vqq.ch/dx-ws',
    30
  );
  dxCanvas = document.getElementById('dx-overlay');
  const dxOverlay = new DXOverlay(dxCanvas, dxCluster, spectrum);
  window._dxOverlay = dxOverlay;

  dxCluster.onUpdate = () => dxOverlay.draw();
  const dxRegionSel = document.getElementById('dx-region-sel');
  if (dxRegionSel) dxRegionSel.addEventListener('change', () => {
    dxCluster.spotterRegion = dxRegionSel.value;
    dxOverlay.draw();
    if (typeof saveSettings === 'function') saveSettings();
  });
  // HB9VQQ: load the DXpedition list first, so that the spots sent on connect are matched too
  dxCluster.dxpeditions = new DXpeditions();
  dxCluster.dxpeditions.load().then(() => dxCluster.connect());
  setInterval(() => dxCluster.dxpeditions.load().then(() => dxOverlay.draw()), 300000);
  // Redraw every 60 s to age-fade spots even when no new spots arrive
  setInterval(() => dxOverlay.draw(), 60000);

  positionSpecResizer();  // position inner handle correctly on first load
  setInterval(positionSpecResizer, 500);  // keep in sync if spectrum changes
  syncOverlaySize();      // canvas defaults to 300×150 until explicitly sized

  // Resize observer: update overlay immediately when wf-wrap changes size
  const _wfWrapEl = document.getElementById('wf-wrap');
  if (_wfWrapEl && window.ResizeObserver) {
    new ResizeObserver(() => {
      spectrum.resize();
      syncOverlaySize();
      if (window._dxOverlay) window._dxOverlay.draw();
    }).observe(_wfWrapEl);
  }

  window.addEventListener('resize', () => {
    if (typeof spectrum !== 'undefined') spectrum.resize();
    syncOverlaySize();
  });

  // HB9VQQ: info box while the mouse is over the callsign of a spot or a label with a web page (DK0WCY)
  const onAirInfo = new OnAirInfo(dxCluster);
  spectrum.canvas.addEventListener('mousemove', e => {
    const rect = spectrum.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const spot = e.buttons ? null : dxOverlay.onAirAtPoint(x, y) || dxOverlay.labelAtPoint(x, y);
    const marker = e.buttons || spot ? null : freqMarkers.atPoint(x, y);
    const station = e.buttons || spot ? null : window._bclOverlay?.atPoint(x, y);
    if (spot) onAirInfo.show(spot, e.clientX, e.clientY);
    else if (station) onAirInfo.showLines(station, _bclOverlay.info(station), e.clientX, e.clientY);
    else if (marker?.link) onAirInfo.showMarker(marker, e.clientX, e.clientY);
    else onAirInfo.hideSoon();
  });
  spectrum.canvas.addEventListener('mouseleave', () => onAirInfo.hideSoon());
  spectrum.canvas.addEventListener('pointerdown', () => onAirInfo.hide());

  // HB9VQQ: optional window with all DXpeditions on air (Options)
  const onAirPanel = new OnAirPanel(dxCluster, dxOverlay, onAirInfo);
  dxOverlay.onDraw = () => onAirPanel.update();

  // HB9VQQ: frequency memories, button in the Tools group
  new MemoriesPanel(document.getElementById('memories-btn'));

  // HB9VQQ: CW decoder window, shown in CWU and CWL (Options)
  window._cwPanel = new CwPanel();
  window._rttyPanel = new RttyPanel();

  // HB9VQQ: VarAC stations decoded on the server (Options)
  const varacPanel = new VaracPanel();
  const oliviaPanel = window._oliviaPanel = new OliviaPanel();

  // HB9VQQ: labels for FT8, SSTV, WSPR ... (Options)
  const freqMarkers = new FreqMarkers(spectrum);

  // Span/centre change polling — spectrum.js fires no events; poll at 500 ms
  let lastStart = null, lastSpan = null;
  setInterval(() => {
    if (spectrum.start_freq !== lastStart || spectrum.spanHz !== lastSpan) {
      lastStart = spectrum.start_freq;
      lastSpan  = spectrum.spanHz;
      dxOverlay.draw();
    }
  }, 500);

  // Status indicator DOM refs
  const dxToggle = document.getElementById('dx-toggle');
  const dxDot    = document.getElementById('dx-dot');
  const dxStatus = document.getElementById('dx-status');

  // Wire DXCluster status → dx-dot / dx-status
  dxCluster.onStatus = (state) => {
    if (dxDot) {
      dxDot.classList.remove('connecting', 'off');
      if (state !== 'connected')
        dxDot.classList.add(state === 'reconnecting' ? 'connecting' : 'off');
    }
    if (dxStatus) dxStatus.textContent =
      state === 'connected'    ? 'Connected'     :
      state === 'reconnecting' ? 'Reconnecting…' : 'Error';
  };

  // DX toggle button
  if (dxToggle) dxToggle.addEventListener('click', () => {
    dxOverlay.enabled = !dxOverlay.enabled;
    dxToggle.classList.toggle('off', !dxOverlay.enabled);
    dxToggle.textContent = dxOverlay.enabled ? '◉ DX SPOTS' : '○ DX SPOTS';
    if (dxDot) {
      dxDot.classList.remove('connecting', 'off');
      if (!dxOverlay.enabled) dxDot.classList.add('off');
    }
    if (dxStatus) dxStatus.textContent = dxOverlay.enabled ? 'Connected' : 'Off';
    dxOverlay.draw();
  });

  // DX strip controls
  const ageSelect  = document.querySelector('.dxg .sel:nth-of-type(1)');
  const bridgeInp = document.querySelector('.bridge-inp');
  if (bridgeInp && !bridgeInp.value) bridgeInp.value = (window.STATION_CONFIG && STATION_CONFIG.dxClusterWs) || 'wss://dxmap.hb9vqq.ch/dx-ws';
  const applyBtn   = document.querySelector('.bridge-inp + .icon-btn');

  if (ageSelect) ageSelect.addEventListener('change', () => {
    dxCluster.maxAge = parseInt(ageSelect.value);
    dxOverlay.draw();
  });
  const modeMenu = new SpotModeMenu(document.getElementById('dx-mode-sel'), () => {
    dxOverlay.modeFilter = modeMenu.chosen;
    dxOverlay.draw();
    if (typeof saveSettings === 'function') saveSettings();
  });
  if (applyBtn) applyBtn.addEventListener('click', () => {
    const url = (document.querySelector('.bridge-inp') || {value: ''}).value;
    if (url) dxCluster.reconnect(url);
  });

  // Click-to-tune: suppress if pointer moved >4px (pan drag)
  let _tuneDownX = 0, _tuneDownY = 0, _tuneDragged = false;
  // ── HB9VQQ BEGIN: pointerdown: cancel restore + track drag start ──
  spectrum.canvas.addEventListener('pointerdown', e => {
    _tuneDownX = e.clientX; _tuneDownY = e.clientY; _tuneDragged = false;
    window._restoreCenterPackets = 0;
  });
  // ── HB9VQQ END: pointerdown: cancel restore + track drag start ──

  // ── Touch: one finger drags like the left mouse button, two fingers zoom ──
  // A tap needs nothing here, the browser sends the mouse events for it.
  (function() {
    const canvas = spectrum.canvas;
    let start = null, dragging = false, pinch = 0;
    const mouse = (type, t) => canvas.dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX: t.clientX, clientY: t.clientY, button: 0, buttons: type === 'mouseup' ? 0 : 1 }));
    const distance = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    let last = null;
    const end = () => { if (dragging) mouse('mouseup', last); start = null; dragging = false; };
    canvas.addEventListener('touchstart', e => {
      end();
      if (e.touches.length === 1) start = last = e.touches[0];
      pinch = e.touches.length === 2 ? distance(e.touches) : 0;
    }, { passive: true });
    canvas.addEventListener('touchmove', e => {
      // preventDefault: else the browser takes it for a fling and swallows the next tap
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        const ratio = distance(e.touches) / pinch;
        if (ratio > 1.4 || ratio < 0.7) { ratio > 1 ? zoomin() : zoomout(); pinch = distance(e.touches); }
        return;
      }
      if (!start) return;
      last = e.touches[0];
      if (!dragging && Math.abs(last.clientX - start.clientX) > 8) { dragging = true; mouse('mousedown', start); }
      if (dragging) { e.preventDefault(); mouse('mousemove', last); }
    }, { passive: false });
    canvas.addEventListener('touchend', end);
    canvas.addEventListener('touchcancel', end);
  })();

  // ── Filter bar drag ──
  (function() {
    let _filterDrag = null; // null | 'low' | 'high' | 'center'
    let _filterStartX = 0, _filterStartFreq = 0;
    let _edgeStart = null, _edgeHz = null, _edgeTimer = null;   // _edgeHz: null until the mouse has moved
    const EDGE_TOL = 8; // px hit tolerance for edges

    function getFilterXs() {
      const cssW = spectrum.canvas.getBoundingClientRect().width;
      const hzpp = spectrum.spanHz / cssW;
      const x0 = ((spectrum.frequency - spectrum.start_freq) + spectrum.filter_low) / hzpp;
      const x1 = ((spectrum.frequency - spectrum.start_freq) + spectrum.filter_high) / hzpp;
      return { x0, x1, hzpp };
    }

    // 'low' | 'high' | 'center' | null. Zoomed out far the bar is too narrow to take an edge, and a label or
    // spot on top of an edge keeps its click.
    function hitFilter(mx, e) {
      const { x0, x1 } = getFilterXs(), w = x1 - x0;
      if (w >= 20 && !targetAt(e)) {
        const inside = Math.min(EDGE_TOL, w / 4), outside = 5;
        if (mx >= x0 - outside && mx <= x0 + inside) return 'low';
        if (mx >= x1 - inside && mx <= x1 + outside) return 'high';
      }
      return mx >= x0 + EDGE_TOL && mx <= x1 - EDGE_TOL ? 'center' : null;
    }

    // At most 10 commands a second: radiod builds a new filter for each
    function moveEdge(hz) {
      _edgeHz = hz;
      dragFilterEdge(_filterDrag, hz, _edgeStart, !_edgeTimer);
      _edgeTimer ??= setTimeout(() => { _edgeTimer = null; if (_edgeHz !== hz) moveEdge(_edgeHz); }, 100);
    }

    spectrum.canvas.addEventListener('mousedown', function(e) {
      if (e.button !== 0) return;
      const specH = spectrum.spectrumHeight || (spectrum.canvas.height * (spectrum.spectrumPercent / 100));
      if (e.offsetY > specH) { _filterDrag = null; return; }
      const mx = e.offsetX;
      _filterDrag = hitFilter(mx, e);
      if (!_filterDrag) return;
      _filterStartX = mx;
      _filterStartFreq = spectrum.frequency;
      _edgeStart = { low: Math.round(spectrum.filter_low), high: Math.round(spectrum.filter_high) };
      _edgeHz = null;
      e.stopImmediatePropagation();
    }, true); // capture phase — fires before spectrum.js

    window.addEventListener('mousemove', function(e) {
      if (!_filterDrag) return;
      const rect = spectrum.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const cssW = rect.width;
      const hzpp = spectrum.spanHz / cssW;
      const dHz = (mx - _filterStartX) * hzpp;
      if (_filterDrag !== 'center') {
        if (_edgeHz === null && Math.abs(mx - _filterStartX) < 3) return;   // a click changes nothing
        moveEdge(_edgeStart[_filterDrag] + dHz);
      } else {
        const newFreq = _filterStartFreq + dHz;
        const step = parseFloat(document.getElementById('step').value) || 100;
        const snapped = Math.round(newFreq / step) * step;
        const snapped_khz = snapped / 1000;
        document.getElementById('freq').value = snapped_khz.toFixed(3);
        spectrum.frequency = snapped;
        if (ws && ws.readyState === WebSocket.OPEN) ws.send('F:' + snapped_khz.toFixed(3));
      }
    });

    window.addEventListener('mouseup', function(e) {
      if (!_filterDrag) return;
      const side = _filterDrag;
      _filterDrag = null;
      if (side === 'center') { autoModeOnTune(spectrum.frequency); return; }
      clearTimeout(_edgeTimer); _edgeTimer = null;
      if (_edgeHz === null) return;
      dragFilterEdge(side, _edgeHz, _edgeStart, true);
      _edgeHz = null;
      Object.assign(spectrum.filterHold, { dragging: false, until: Date.now() + 1000 });
    });

    // Change cursor on hover over filter edges/center
    spectrum.canvas.addEventListener('mousemove', function(e) {
      if (_filterDrag) return;
      const specH = spectrum.spectrumHeight || (spectrum.canvas.height * (spectrum.spectrumPercent / 100));
      if (e.offsetY > specH) { spectrum.canvas.style.cursor = ''; return; }
      const mx = e.offsetX;
      const hit = hitFilter(mx, e);
      spectrum.canvas.style.cursor = hit === 'center' ? 'grab' : hit ? 'ew-resize' : targetAt(e) ? 'pointer' : '';
    });
  })();
  spectrum.canvas.addEventListener('pointermove', e => {
    if (Math.abs(e.clientX - _tuneDownX) > 4 || Math.abs(e.clientY - _tuneDownY) > 4)
      _tuneDragged = true;
  });
  // ── HB9VQQ BEGIN: click-to-tune: DX spot click tunes radio ──
// A label or spot under the mouse: the mouseup in spectrum.js leaves the tuning to the click below. Tuning
// to the clicked place first made the bar jump there and back.
spectrum.clickTarget = e => !_tuneDragged && targetAt(e);
function targetAt(e) {
    const rect = spectrum.canvas.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
    return !!(freqMarkers.atPoint(x, y) || dxOverlay.onAirAtPoint(x, y) || dxOverlay.spotAtPoint(x, y) ||
      window._bclOverlay?.atPoint(x, y));
}
spectrum.canvas.addEventListener('click', e => {
    if (_tuneDragged) return;
    const rect   = spectrum.canvas.getBoundingClientRect();
    const x      = e.clientX - rect.left;
    const y      = e.clientY - rect.top;
    const marker = freqMarkers.atPoint(x, y);
    if (marker && !spectrum.cursor_active) {
      const hz = marker.dial * 1000;
      document.getElementById('freq').value = marker.dial.toFixed(3);
      if (ws && ws.readyState === WebSocket.OPEN) ws.send('F:' + marker.dial.toFixed(3));
      spectrum.setFrequency(hz);
      noteLabelMode(hz, marker.mode);
      if (marker.digital) DigitalTune.set(hz);   // no NR, EQ, Notch, RMNoise and Compress
      if (document.getElementById('mode').value !== marker.mode) setMode(marker.mode);
      else saveSettings();
      if (marker.label === 'VarAC') varacPanel.setOn(true);
      if (marker.label === 'OLIVIA') oliviaPanel.open(hz);
      if (marker.rtty) window._cwPanel.openFor(hz);
      return;
    }
    const spot   = dxOverlay.onAirAtPoint(x, y) || dxOverlay.spotAtPoint(x, y);
    if (spot) {
      const hz = spot.frequency * 1000;
      document.getElementById('freq').value = (hz / 1000).toFixed(3);
      if (ws && ws.readyState === WebSocket.OPEN) ws.send('F:' + (hz / 1000).toFixed(3)); // HB9VQQ: not while reconnecting
      spectrum.setFrequency(hz);
      autoModeOnTune(hz, true);   // the spot's own frequency
      return;
    }
    // Broadcast station: AM, unless SAM is already chosen
    const station = window._bclOverlay?.atPoint(x, y);
    if (station && !spectrum.cursor_active) {
      document.getElementById('freq').value = station.f.toFixed(3);
      if (ws && ws.readyState === WebSocket.OPEN) ws.send('F:' + station.f.toFixed(3));
      spectrum.setFrequency(station.f * 1000);
      noteModeSegment(station.f * 1000);
      if (!['am', 'sam'].includes(document.getElementById('mode').value)) setMode('am');
      else saveSettings();
    }
  });
// ── HB9VQQ END: click-to-tune: DX spot click tunes radio ──

  // HB9VQQ: (second dxCluster.connect() removed — already connected above)
  // Restore saved DX filter settings
  // ── HB9VQQ BEGIN: restore saved DX filter settings (region + mode) ──
const _savedRegion = localStorage.getItem("dx_region");
  if (_savedRegion) { const r = document.getElementById("dx-region-sel"); if (r) { r.value = _savedRegion; dxCluster.spotterRegion = _savedRegion; } }
  modeMenu.set(localStorage.getItem("dx_mode"));
  dxOverlay.modeFilter = modeMenu.chosen;
// ── HB9VQQ END: restore saved DX filter settings (region + mode) ──
})();

// ════════════════════════════════════════════════════
// // ── Solar indices pill updater ──
// ════════════════════════════════════════════════════

// ── Solar indices pill updater ─────────────────────────────────────────────
// Fetches live solar data from DX Map API every 5 minutes.
// setSolPill() is defined in the dx-cluster init block above.
(function updateSolarPills() {
  fetch((window.STATION_CONFIG && STATION_CONFIG.solarApiUrl) || 'https://dxmap.hb9vqq.ch/data/eu_v4.json')
    .then(r => r.json())
    .then(d => {
      const s = d.solar || {};
      // A missing or null value shows as a neutral dash, never as NaN, and never
      // as 0 (null < 1 is true in JS, so a null DRAP would read as CLEAR).
      const pill = (label, raw, format, level) => {
        const v = parseFloat(raw);
        if (Number.isFinite(v)) setSolPill(label, format(v), level(v));
        else setSolPill(label, '–', 'nodata');
      };
      pill('SFI',  s.sfi,         v => Math.round(v),
                                  v => v >= 150 ? 'ok' : v >= 100 ? 'warn' : 'bad');
      pill('KP',   s.kp,          v => Math.round(v),
                                  v => v < 4 ? 'ok' : v < 6 ? 'warn' : 'bad');
      pill('SWS',  s.velocity,    v => Math.round(v) + ' km/s',
                                  v => v < 500 ? 'ok' : v < 600 ? 'warn' : 'bad');
      pill('DRAP', s.drap_sunlit, v => v < 1 ? 'CLEAR' : Math.round(v) + ' MHz',
                                  v => v < 10 ? 'ok' : v < 20 ? 'warn' : 'bad');
    })
    .catch(() => {}); // silently ignore fetch failures — pills keep last value
  setTimeout(updateSolarPills, 5 * 60 * 1000);
})();

// ════════════════════════════════════════════════════
// // Close help modal on click outside
// ════════════════════════════════════════════════════

document.addEventListener("DOMContentLoaded", function() {
  // Close help modal on click outside
  document.getElementById('help-modal').addEventListener('click', function(e) {
    if (e.target === this) this.style.display = 'none';
  });
  // Close on Escape
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') document.getElementById('help-modal').style.display = 'none';
    // Arrow keys tune frequency by step (skip if focus is on an input)
    // HB9VQQ: not with Shift/Ctrl/Alt: radio.js handles Shift(+Ctrl)+Arrow with auto-repeat,
    // and both handlers firing made every Shift+Arrow step twice.
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const tag = document.activeElement ? document.activeElement.tagName : '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      const step = parseFloat(document.getElementById('step').value) || 100;
      const cur = parseFloat(document.getElementById('freq').value) * 1000 || spectrum.frequency;
      const newFreq = cur + (e.key === 'ArrowRight' ? step : -step);
      const newKhz = (newFreq / 1000).toFixed(3);
      document.getElementById('freq').value = newKhz;
      spectrum.frequency = newFreq;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send('F:' + newKhz);
      autoModeOnTune(newFreq);
    }
  });
});

// ── HB9VQQ BEGIN: fullscreen wf-wrap (includes dx-overlay + bcl-overlay) ──
(function overrideFullscreen() {
  function doOverride() {
    if (typeof spectrum === 'undefined' || spectrum === null) {
      setTimeout(doOverride, 100);
      return;
    }
    spectrum.toggleFullscreen = function() {
      if (document.fullscreenElement) {
        document.exitFullscreen();
      } else {
        document.documentElement.requestFullscreen().catch(function(e) {
          console.warn('Fullscreen failed:', e);
        });
      }
    };
    // spectrum.onKeypress only handles m, c, +/-, arrows, s, w, z, Space while
    // spectrum.fullscreen is true. This override never set it, so those keys
    // did nothing. Track the real state (also covers Esc) and give the
    // waterfall keyboard focus, where onKeypress listens.
    document.addEventListener('fullscreenchange', function() {
      var on = !!document.fullscreenElement;
      spectrum.fullscreen = on;
      if (on) {
        var wf = document.getElementById('waterfall');
        if (wf) wf.focus();
      } else if (spectrum.paused) {
        try { spectrum.togglePaused(); } catch (e) {}   // as upstream: resume live view on exit
      }
    });
  }
  doOverride();
})();
// ── HB9VQQ END: fullscreen wf-wrap ──