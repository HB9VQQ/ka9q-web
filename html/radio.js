//
// G0ORX WebSDR using ka9q-radio uddated March 16, 2025 02:44Z WA2N WA2ZKD
//
//
//'use strict'; kills save to local storage with Max Hold among other things
      var ssrc;
      var page_title;
      var band;
      let arr_low;
      let ws = null; // Declare WebSocket as a global variable
      let zoomTableSize = null; // Global variable to store the zoom table size   
      var spectrum;
      let binWidthHz = 20001; // Change from 20000 Hz per bin fixes the zoom = 1 issue on load.  Must be different than a table entry!  WDR 7-3-2025 
      var centerHz = 10000000; // center frequency
      var frequencyHz = 10000000; // tuned frequency
      var lowHz=0;
      var highHz=32400000;
  let binCount = 1620;
  let spanHz = binCount * binWidthHz;
  // Spectrum poll interval in milliseconds (client-side default)
  var spectrumPoll = 100;
      var counter = 0;
      var filter_low = -5000;
      var filter_high = 5000;
      var power = -120;
      var gps_time = 0;
      var input_samples = 0;
      var input_samprate = 0;
      var rf_gain = 0;
      var rf_atten = 0;
      var rf_level_cal = 0;
      var rf_agc = 0;
      var if_power = 0;
      var ad_over = 0;
      var samples_since_over = 0;
      var noise_density_audio = 0;
      var blocks_since_last_poll = 0;
      var last_poll = -1;
      //const webpage_version = "2.72";
      var webserver_version = "";
      var player = new PCMPlayer({
        encoding: '16bitInt',
        channels: 1,
        sampleRate: 12000,
        flushingTime: 250
        });
      // Ensure player volume matches slider after creation
      const volumeSliderInit = document.getElementById('volume_control');
      if (volumeSliderInit) {
        setPlayerVolume(volumeSliderInit.value);
      }

      var pending_range_update = false;
      var target_frequency = frequencyHz;
      var target_center = centerHz;
      var target_preset = "am";
      var target_zoom_level = 14;
      var switchModesByFrequency = false;
      var onlyAutoscaleByButton = false;
      var enableAnalogSMeter = false;
      var enableBandEdges = false;

      /** @type {number} */
      window.skipWaterfallLines = 0; // Set to how many lines to skip drawing waterfall (0 = none)

      function ntohs(value) {
        const buffer = new ArrayBuffer(2);
        const view = new DataView(buffer);
        view.setUint16(0, value);

        const byteArray = new Uint8Array(buffer);
        const result = (byteArray[0] << 8) | byteArray[1];

        return result;
      }

      function ntohf(value) {
        const buffer = new ArrayBuffer(4);
        let view = new DataView(buffer);
        view.setFloat32(0, value);

        const byteArray = new Uint8Array(buffer);
        const result = (byteArray[0] << 24) | (byteArray[1] << 16) | (byteArray[2] << 8) | byteArray[3];

        let b0=byteArray[0];
        let b1=byteArray[1];
        let b2=byteArray[2];
        let b3=byteArray[3];

        byteArray[0]=b3;
        byteArray[1]=b2;
        byteArray[2]=b1;
        byteArray[3]=b0;

        return view.getFloat32(0);
      }

      function ntohl(value) {
        const buffer = new ArrayBuffer(4);
        const view = new DataView(buffer);
        view.setUint32(0, value);

        const byteArray = new Uint8Array(buffer);
        const result = (byteArray[0] << 24) | (byteArray[1] << 16) | (byteArray[2] << 8) | byteArray[3];

        return result;
      }

      function calcFrequencies() {
        lowHz = centerHz - ((binWidthHz * binCount) / 2);
        highHz = centerHz + ((binWidthHz * binCount) / 2);
        spanHz = binCount * binWidthHz;
      }

      function on_ws_open() {
        _wsReconnectDelay = 1000; _wsBanner(null); // HB9VQQ: reconnect succeeded
        var _b = document.getElementById('ws-status-banner'); // HB9VQQ: undo the clickable idle notice
        if (_b) { _b.style.pointerEvents = 'none'; _b.style.cursor = ''; _b.onclick = null; }
        // HB9VQQ: until the server reports our requested frequency, its packets still carry
        // the new session's defaults (10 MHz / center 16.2 MHz): don't treat them as user state
        window._wsSynced = false;
        clearTimeout(window._wsSyncTimer);
        window._wsSyncTimer = setTimeout(function() { window._wsSynced = true; }, 5000);
        // get the SSRC
        ws.send("S:");
        // default to 20 Mtr band
        //document.getElementById('20').click()
        spectrum.setFrequency(1000.0 * parseFloat(document.getElementById("freq").value,10));
        // can we load the saved frequency/zoom/preset here?
        ws.send("M:" + target_preset);
        if (window.rmNoise_updateModeSupport) rmNoise_updateModeSupport(target_preset); // HB9VQQ
        //ws.send("Z:" + (22 - target_zoom_level).toString());
        ws.send("Z:" + (target_zoom_level).toString());
        ws.send("Z:c:" + (target_center / 1000.0).toFixed(3));
        ws.send("F:" + (target_frequency / 1000.0).toFixed(3));
        fetchZoomTableSize(); // Fetch and store the zoom table size
        // Initialize filter edge inputs based on the target preset
        try {
          setFilterEdgesForMode(target_preset);
        } catch (e) {}
  // Attach listeners so spinner/caret presses auto-send
  try { attachEdgeInputListeners(); } catch (e) {}
// ── HB9VQQ BEGIN: first visit — autoscale like the button, once the zoomed spectrum arrives ──
        if (window._firstVisitAutoscale) {
          window._firstVisitAutoscale = false;
          setTimeout(autoscaleButtonPush, 1500);
          setTimeout(autoscaleButtonPush, 4000); // again after averaging settles
        }
// ── HB9VQQ END ──
      }
      
      // Send a request to the server to change the spectrum poll interval (milliseconds).
      function sendSpectrumPoll() {
        const elm = document.getElementById('spectrumPollInput');
        if (!elm) return;
        const v = parseInt(elm.value, 10);
        if (isNaN(v) || v <= 0) {
          console.warn('Invalid spectrum poll value', elm.value);
          return;
        }
        spectrumPoll = v;
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send('r:' + v.toString());
            console.log('Sent spectrum poll request:', v);
          } catch (e) {
            console.error('Failed to send spectrum poll:', e);
          }
        } else {
          console.warn('WebSocket not open, cannot send spectrum poll');
        }
      }
      
      // HB9VQQ: AM and SAM carry the same audio on both sides, so the filter is the same width on
      // both: the edge changed last ('low' | 'high') sets the other one, too.
      let edgeEdited = null;
      const EDGE_MIN_HZ = 300;   // in SAM an edge closer to the carrier means "only the other sideband"
      function coupledEdges(mode, low, high) {
        if (!edgeEdited) return { low, high };
        let width = edgeEdited === 'low' ? -low : high;
        const other = edgeEdited === 'low' ? high : -low;
        if (mode === 'sam' && samSide) {
          if (width < EDGE_MIN_HZ || other < EDGE_MIN_HZ) return { low, high };
          const before = edgeEdited === 'low' ? -samSide.edges.low : samSide.edges.high;
          // stepping out of a single sideband: back to both with the full width
          if (before < EDGE_MIN_HZ && width < 1000) width = other;
        }
        width = Math.max(EDGE_MIN_HZ, width);
        return { low: -width, high: width };
      }

      // Send filter edge settings (low and high) to the server via websocket
      function sendFilterEdges() {
        const lowEl = document.getElementById('filterLowInput');
        const highEl = document.getElementById('filterHighInput');
        if (!lowEl || !highEl) return;
        let low = parseFloat(lowEl.value);
        let high = parseFloat(highEl.value);
        if (isNaN(low) || isNaN(high)) {
          console.warn('Invalid filter edge values', lowEl.value, highEl.value);
          return;
        }
        // ── HB9VQQ BEGIN: clamp AM filter to ±6000 Hz (ka9q-radio hard limit) ──
        const mode = (document.getElementById('mode') && document.getElementById('mode').value || '').toLowerCase();
        if (mode === 'am' || mode === 'sam') {
          low  = Math.max(-6000, Math.min(0, low));
          high = Math.min(6000, Math.max(0, high));
          ({ low, high } = coupledEdges(mode, low, high)); // HB9VQQ
          // HB9VQQ: the sideband selection may narrow one side
          if (mode === 'sam' && samSide) ({ low, high } = samSide.userEdges(low, high));
          lowEl.value  = low;
          highEl.value = high;
        } else if (mode === 'lsb') {
          // LSB: both values must be negative, low < high < 0
          low  = Math.max(-6000, Math.min(-1, low));
          high = Math.max(-6000, Math.min(-1, high));
          if (low > high) { const t = low; low = high; high = t; } // ensure low < high
          lowEl.value  = low;
          highEl.value = high;
        } else if (mode === 'usb') {
          // USB: both values must be positive, 0 < low < high
          low  = Math.max(1, Math.min(6000, low));
          high = Math.max(1, Math.min(6000, high));
          if (low > high) { const t = low; low = high; high = t; } // ensure low < high
          lowEl.value  = low;
          highEl.value = high;
        }
        // ── HB9VQQ END: clamp AM/SSB filter ──
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send('e:' + low.toString() + ':' + high.toString());
            console.log('Sent filter edges:', low, high);
            // Clear manual-dirty flag and update Edge button state when edges are sent
            edgeManualDirty = false;
            updateEdgeButtonState();
          } catch (e) {
            console.error('Failed to send filter edges:', e);
          }
        } else {
          console.warn('WebSocket not open, cannot send filter edges');
        }
      }
      
      // HB9VQQ: an edge of the tuning bar is dragged to hz (offset from the tuned frequency, like the input
      // fields). start = edges at the begin of the drag. The bar follows at once, send = tell the server, too.
      function dragFilterEdge(side, hz, start, send) {
        const mode = document.getElementById('mode').value.toLowerCase(), cw = mode.startsWith('cw');
        const sign = side === 'low' ? -1 : 1, other = side === 'low' ? start.high : start.low;
        const snap = cw ? 10 : 50, minWidth = cw ? 50 : 200;
        let { low, high } = start, v = Math.round(hz / snap) * snap;
        if (mode === 'am' || mode === 'sam') {
          // SAM with one sideband: its edge moves alone, pulling the narrow one out gives both again
          const narrow = sign * start[side] < EDGE_MIN_HZ, single = -sign * other < EDGE_MIN_HZ;
          v = sign * Math.max(narrow ? 1000 : EDGE_MIN_HZ, Math.min(6000, sign * v));
          if (mode === 'am' || !single) { low = -Math.abs(v); high = Math.abs(v); }
          else if (side === 'low') low = v; else high = v;
        } else {
          const min = mode === 'usb' ? 1 : -6000, max = mode === 'lsb' ? -1 : 6000;
          if (side === 'low') low = Math.max(min, Math.min(other - minWidth, v));
          else high = Math.min(max, Math.max(other + minWidth, v));
        }
        const lowEl = document.getElementById('filterLowInput'), highEl = document.getElementById('filterHighInput');
        lowEl.value = low; highEl.value = high;
        const hold = spectrum.filterHold, key = low + ':' + high;
        let sent = hold && hold.dragging ? hold.sent : null;
        if (send && key !== sent) {
          sent = key;
          edgeEdited = side;
          sendFilterEdges();
          low = parseFloat(lowEl.value); high = parseFloat(highEl.value);
        }
        spectrum.filterHold = null;
        spectrum.setFilter(low, high);
        spectrum.filterHold = { low, high, sent, dragging: true, until: Date.now() + 60000 };
        if (spectrum.bin_copy) spectrum.drawSpectrumWaterfall(spectrum.bin_copy, false);
      }

// ── HB9VQQ BEGIN: SAM sideband selection (sam-side.js) ──
      var samSide = window.SamSide ? new SamSide(function(low, high) {
        document.getElementById('filterLowInput').value  = low;
        document.getElementById('filterHighInput').value = high;
        ws.send('e:' + low + ':' + high);
      }, updateSamSideControl, function(station, mode) {
        // Separating two stations needs the I/Q signal; for the user the mode is still SAM
        if (station) {
          if (!coChannel.running) ws.send('M:iq');
          coChannel.start(station);
        } else {
          coChannel.stop(mode);
          if (mode === 'sam') ws.send('M:sam');
        }
      }) : null;
      var coChannel = window.CoChannel ? new CoChannel(updateSamSideControl) : null;
      var amNoise = window.AmNoise ? new AmNoise() : null;   // am-noise.js

      function updateSamSideControl() {
        const box = document.getElementById('sam-controls');
        if (!box || !samSide) return;
        box.style.display = samSide.active && coChannel ? '' : 'none';
        const sel = document.getElementById('sam-station');
        sel.value = samSide.station || '';
        ['a', 'b'].forEach(function(s, i) {
          sel.options[i + 1].textContent = s.toUpperCase() +
            (samSide.station !== s || !coChannel ? '' : coChannel.searching ? ' \u2026' : coChannel.weak ? ' weak' : '');
        });
        sel.title = 'A / B: separates two stations on the same frequency, A is the one with the higher carrier ' +
          '(normal audio until both are found, then about 2 s delay)\n' +
          (samSide.station ? coChannel.describe() : samSide.describe());
      }
// ── HB9VQQ END: SAM sideband selection ──

// ── HB9VQQ BEGIN: WebSocket auto-reconnect with status banner ──
      var _wsReconnectDelay = 1000;   // ms, doubles per failed attempt up to 30 s
      var _wsReconnectTimer = null;
      var _pageUnloading = false;
      window.addEventListener('beforeunload', function() { _pageUnloading = true; });

      function connectWebSocket() {
        ws = new WebSocket(
            (window.location.protocol == 'https:' ? 'wss://' : 'ws://') +
            window.location.host
        );
        ws.onmessage = on_ws_message;
        ws.onopen = on_ws_open;
        ws.onclose = on_ws_close;
        ws.binaryType = "arraybuffer";
        ws.onerror = on_ws_error;
        // HB9VQQ: while (re)connecting, send() throws InvalidStateError and aborted the
        // UI handler that called it (tune, mode, zoom ...). Drop the command instead.
        var sock = ws, rawSend = ws.send.bind(ws);
        ws.send = function(d) { if (sock.readyState === WebSocket.OPEN) rawSend(d); };
      }

      function _wsBanner(text) {
        var b = document.getElementById('ws-status-banner');
        if (!text) { if (b) b.style.display = 'none'; return; }
        if (!b) {
          b = document.createElement('div');
          b.id = 'ws-status-banner';
          b.style.cssText = 'position:fixed;top:40px;left:50%;transform:translateX(-50%);z-index:10000;' +
            'background:#3a1010;color:#ffb0b0;border:1px solid #ff5050;border-radius:4px;' +
            'padding:6px 14px;font:13px monospace;box-shadow:0 2px 8px rgba(0,0,0,.6);pointer-events:none';
          document.body.appendChild(b);
        }
        b.textContent = text;
        b.style.display = '';
      }

      function on_ws_close(evt) {
        console.log("WebSocket closed:", evt);
        // The 5 s sync fallback of this connection must not fire while reconnecting,
        // or saveSettings() would persist the dead session's unsynced view.
        clearTimeout(window._wsSyncTimer);
        if (_pageUnloading || _wsReconnectTimer) return;
        // Remember the current state so on_ws_open restores it on the new connection.
        // Only from a synced connection: one that died early holds server defaults.
        if (window._wsSynced) {
          if (isFinite(frequencyHz) && frequencyHz > 0) target_frequency = frequencyHz;
          if (isFinite(centerHz) && centerHz > 0) target_center = centerHz;
        }
        window._wsSynced = false;
        var m = document.getElementById('mode'); if (m && m.value) target_preset = m.value;
        var z = parseInt(document.getElementById('zoom_level').value); if (isFinite(z)) target_zoom_level = z;
        var btn = document.getElementById('audio_button');
        window._resumeAudioAfterReconnect = !!(btn && btn.value === 'STOP');
        // HB9VQQ: the server closed us for inactivity (code 4000): no auto-reconnect, wait for a click
        if (evt && evt.code === 4000) {
          _wsBanner('Disconnected after a long time without tuning \u2014 click here to reconnect');
          var b = document.getElementById('ws-status-banner');
          b.style.pointerEvents = 'auto'; b.style.cursor = 'pointer';
          b.onclick = function() { b.onclick = null; _wsBanner('Reconnecting \u2026'); connectWebSocket(); };
          return;
        }
        _wsBanner('Connection to receiver lost \u2014 reconnecting in ' + Math.round(_wsReconnectDelay / 1000) + ' s \u2026');
        _wsReconnectTimer = setTimeout(function() {
          _wsReconnectTimer = null;
          _wsReconnectDelay = Math.min(_wsReconnectDelay * 2, 30000);
          _wsBanner('Reconnecting \u2026');
          connectWebSocket();
        }, _wsReconnectDelay);
      }
// ── HB9VQQ END: WebSocket auto-reconnect ──
    
      async function on_ws_message(evt) {
        if(typeof evt.data === 'string') {
          // text data
          //console.log(evt.data);
          let temp=evt.data.toString();
          let args=temp.split(":");
          if(args[0]=='S') { // get our ssrc
            ssrc=parseInt(args[1]);
            // HB9VQQ: audio was on before a reconnect — restart it with the new SSRC
            if (window._resumeAudioAfterReconnect) {
              window._resumeAudioAfterReconnect = false;
              ws.send("A:START:" + ssrc.toString());
            } else if (!window._audioAutoStarted) {
              // HB9VQQ: audio on by default. The server streams right away; the browser
              // only plays once the visitor has interacted with the page (autoplay
              // policy), see _audioUnlock below.
              window._audioAutoStarted = true;
              var _ab = document.getElementById("audio_button");
              if (_ab && _ab.value === "START") audio_start_stop();
            }
          }
        } else if(evt.data instanceof ArrayBuffer) {
          var data = evt.data;
          rx(data.byteLength);
          //console.log("data.byteLength=",data.byteLength);
          // RTP header
          const view = new DataView(evt.data);
          var i=0;
          var n = view.getUint32(i);
          i=i+4;
          //console.log("n=",n.toString(16));
          var w = ntohl(n);
          //console.log("w=",w.toString(16));
          var version = w>>30;
          var pad = (w>>29)&1;
          var extension = (w>>28)&1;
          var cc = (w>>24)&0x0f;
          var type = (w>>16)&0x7f;
          var seq =  w&0xffff;

          n = view.getUint32(i);
          i=i+4;
          var timestamp=ntohl(n);
          n = view.getUint32(i);
          i=i+4;
          var this_ssrc=ntohl(n);
          i=i+(cc *4);
          if(extension) {
            n = view.getUint32(i);
            var ext_len=ntohl(n);
            i=i+4;
            i=i+ext_len;
          }

          // i now points to the start of the data
          var data_length=data.byteLength-i;
          var update=0;
          switch(type) {
            case 0x7F: // SPECTRUM DATA
            const newBinCount = view.getUint32(i, false); i += 4;
            if (binCount != newBinCount) {
              binCount = newBinCount;
              update = 1;
            }
              n = view.getUint32(i);
              i=i+4;
              var hz = ntohl(n);
              if(centerHz!=hz) {
                centerHz=hz;
                update=1;
              }

              n = view.getUint32(i);
              i=i+4;
              hz = ntohl(n);
              if(frequencyHz!=hz) {
                // Suppress server frequency for 3s after restore so our saved freq wins
                if (window._restoreFreqUntil && Date.now() < window._restoreFreqUntil) {
                  var rf = window._restoreFreqHz;
                  frequencyHz = rf;
                  try { ws.send("F:" + (rf/1000).toFixed(3)); } catch(e){}
                } else {
                  window._restoreFreqHz = null;
                  window._restoreFreqUntil = null;
                  window._restoreCenterPackets = 0; // HB9VQQ: else the block below sets center/frequency to null
                  frequencyHz=hz;
                }
                update=1;
              }

              n = view.getUint32(i);
              i=i+4;
              hz = ntohl(n);;
              if(binWidthHz != hz) {
                binWidthHz = hz;
                update = 1;
              }
              if (update && Date.now() < zoomAutoscaleUntil) autoAutoscale(0, true); // HB9VQQ: see zoomAutoscale()

            // newell 12/1/2024, 19:18:05
            // Turns out javascript can do big endian!
            // What a pleasant and unexpected surprise!
            // might want to refactor centerHz, frequencyHz, and binWidthHz, too
            input_samprate = view.getUint32(i,true); i+=4;
            spectrum.input_samprate = input_samprate; 
            rf_agc = view.getUint32(i,true); i+=4;
            input_samples = view.getBigUint64(i,true); i+=8;
            ad_over = view.getBigUint64(i,true); i+=8;
            samples_since_over = view.getBigUint64(i,true); i+=8;
            gps_time = view.getBigUint64(i,true); i+=8;
            blocks_since_last_poll = view.getBigUint64(i,true); i+=8;
            rf_atten = view.getFloat32(i,true); i+=4;
            rf_gain = view.getFloat32(i,true); i+=4;
            rf_level_cal = view.getFloat32(i,true); i+=4;
            if_power = view.getFloat32(i,true); i+=4;
            noise_density_audio = view.getFloat32(i,true); i+=4;
            const z_level = view.getUint32(i,true); i+=4;
            const bin_precision_bytes = view.getUint32(i,true); i+=4;
            const bins_autorange_offset =  view.getFloat32(i,true); i+=4;
            const bins_autorange_gain =  view.getFloat32(i,true); i+=4;

            if(update) {
              calcFrequencies();
              spectrum.setLowHz(lowHz);
              spectrum.setHighHz(highHz);
              // record the server-provided center so the UI can align incoming waterfall rows
              try {
                spectrum._lastServerCenterHz = centerHz;
              } catch (e) {}
              // If the user is left-dragging (previewing a transient center), avoid stomping the
              // spectrum's transient center with the server center; otherwise apply normally.
// HB9VQQ: set the span BEFORE the center. setCenterHz() clamps the center to
// [span/2, nyquist - span/2] using the span it currently holds. With the old wide
// span from the server's first packet (e.g. 32.4 MHz) a 14.185 MHz center was
// clamped to 16.2 MHz; later packets carry the same center, so no update fixed it:
// no frequency scale, "Tuned <-", waterfall shown at the wrong place.
// Take the server center first WITHOUT clamping, so setSpanHz()'s zoom-in check
// ("tuned frequency fell out of view -> send Z:c:<freq>") judges the new window and
// not the stale one (that check recentered on the tuned frequency after F5).
// The frequency too: the same check sent Z:c:<stale frequency> otherwise.
              if (!spectrum._leftDragging) spectrum.centerHz = centerHz;
              spectrum.setFrequency(frequencyHz);
              spectrum.setSpanHz(binWidthHz * binCount);
              if (!spectrum._leftDragging) {
                spectrum.setCenterHz(centerHz);
              }
              if (!window._wsSynced && frequencyHz === target_frequency) window._wsSynced = true; // HB9VQQ
              spectrum.bins = binCount;
// ── HB9VQQ BEGIN: restore saved center/frequency for first N WS packets after init ──
// HB9VQQ: only the frequency is overridden. The center is no longer forced to the tuned
// frequency: on_ws_open sends Z:c:<saved center>, the server applies it, and the
// center it reports always matches the spectrum data (no misaligned view).
              if (window._restoreCenterPackets > 0 && isFinite(window._restoreFreqHz) && window._restoreFreqHz > 0) {
                window._restoreCenterPackets--;
                spectrum.setFrequency(window._restoreFreqHz);
              }
// ── HB9VQQ END: restore saved center/frequency for first N WS packets after init ──
              document.getElementById("zoom_level").max = (input_samprate <= 64800000) ? zoomTableSize-1: zoomTableSize-1; // above and below 64.8 Mhz now can do 15 levels of zoom?
              document.getElementById("zoom_level").value = z_level;
              //console.log("Zoom level=",z_level);
              document.getElementById("freq").value = (frequencyHz / 1000.0).toFixed(3);
              saveSettings();
            }
            var dataBuffer = evt.data.slice(i,data.byteLength);
            if (4 == bin_precision_bytes) {
              const arr = new Float32Array(dataBuffer);
              if (!spectrumIsPlausible(arr)) break; // HB9VQQ
              spectrum.addData(arr);
            }
            else if (2 == bin_precision_bytes) {
              const i16 = new Int16Array(dataBuffer);
              const arr = new Float32Array(binCount);
              for (i = 0; i < binCount; i++) {
                arr[i] = 0.01 * i16[i];
              }
              spectrum.addData(arr);
            }
            else if (1 == bin_precision_bytes) {
              const i8 = new Uint8Array(dataBuffer);
              const arr = new Float32Array(binCount);
              // dynamic autorange of 8 bit bin levels, using offset/gain from webserver
              for (i = 0; i < binCount; i++) {
                arr[i] = bins_autorange_offset + (bins_autorange_gain * i8[i]);
              }
              spectrum.addData(arr);
            }
            // HB9VQQ: compare the sidebands in SAM. Not while paused: bin_copy is stale then
            if (samSide && !spectrum.paused && spectrum.bin_copy) {
              samSide.onSpectrum(spectrum.bin_copy, lowHz, binWidthHz, frequencyHz, { low: filter_low, high: filter_high });
            }

            /*
            if (pending_range_update) {
                pending_range_update = false;
                updateRangeValues();
                saveSettings();
            }
            */

            update_stats();
            break;
            case 0x7E: // Channel Data
              while(i<data.byteLength) {
                var v=view.getInt8(i++);
                var l=view.getInt8(i++);
                switch(v) {
                case 4: // DESCRIPTION
                  dataBuffer = evt.data.slice(i,i+l);
                  let d = new Uint8Array(dataBuffer);
                  let enc = new TextDecoder("utf-8");
                  page_title = enc.decode(d);
                  // ── HB9VQQ BEGIN: page_title: underscore to space, URL to clickable link ──
                  const headingElem = document.getElementById('heading');
                  if (headingElem) {
                      if (/^https?:\/\//i.test(page_title)) {
                          headingElem.innerHTML = `<a href="${page_title}" target="_blank" style="text-decoration: underline; color: inherit;">${page_title}</a>`;
                      } else {
                          headingElem.textContent = page_title.replace(/_/g, ' ');
                      }
                  }
                  document.title = page_title.replace(/_/g, ' ');
                  // ── HB9VQQ END: page_title: underscore to space, URL to clickable link ──
                  i=i+l;
                  break;
                case 39: // LOW_EDGE
                    dataBuffer = evt.data.slice(i,i+l);
                    arr_low = new Float32Array(dataBuffer);
                    filter_low=ntohf(arr_low[0]);
                    i=i+l;
                    break;
                  case 40: // HIGH_EDGE
                    dataBuffer = evt.data.slice(i,i+l);
                    let arr_high = new Float32Array(dataBuffer);
                    filter_high=ntohf(arr_high[0]);
                    i=i+l;
                    break;
                  case 46: // BASEBAND_POWER
                    power=view.getFloat32(i);
                    power = 10.0 * Math.log10(power);
                    i=i+l;
                    break;
                }
              }
              spectrum.setFilter(filter_low,filter_high);
              // HB9VQQ: one sideband alone is 6 dB quieter
              if (samSide) player.setMakeup(samSide.active ? samSideMakeup(filter_low, filter_high) : 1);
              break;
            case 0x7A: // 122 - 16bit PCM Audio at 12000 Hz
              // Audio data 1 channel 12000
              var dataBuffer = evt.data.slice(i,data.byteLength);
              var audio_data=new Uint8Array(dataBuffer,0,data_length);
              // byte swap
              for(i=0;i<data_length;i+=2) {
                var tmp=audio_data[i];
                audio_data[i]=audio_data[i+1];
                audio_data[i+1]=tmp;
              }
              if (window._oliviaPanel) _oliviaPanel.feed(audio_data);
              if (window._rttyPanel) _rttyPanel.feed(audio_data);
              if (window._cwPanel) _cwPanel.feed(audio_data); // HB9VQQ: before RMNoise, which makes the decoding worse
              // push onto audio queue
              if (coChannel) audio_data = coChannel.process(audio_data, timestamp); // HB9VQQ
              if (amNoise && audio_data) audio_data = amNoise.process(audio_data, document.getElementById('mode').value, frequencyHz); // HB9VQQ
              if (audio_data) player.feed(audio_data);
              break;
            default:
              console.log("received unknown type:"+type.toString(16));
              break;
          }
        }
      }

// ── HB9VQQ BEGIN: skip broken spectra ──
      // radiod can answer before it has computed the first spectrum of a new channel. The
      // bins then hold random memory. One such packet hitting the autoscale set the scale to
      // +145 dB, and a NaN in the average blanked the trace.
      function spectrumIsPlausible(bins) {
        for (let k = 0; k < bins.length; k++) {
          if (!(bins[k] > -250 && bins[k] < 50)) return false;   // dBm; also false for NaN
        }
        return true;
      }
// ── HB9VQQ END: skip broken spectra ──

      function on_ws_error(evt) {
        console.log("WebSocket error:", evt);
      }

      function is_touch_enabled() {
        return ( 'ontouchstart' in window ) ||
               ( navigator.maxTouchPoints > 0 ) ||
               ( navigator.msMaxTouchPoints > 0 );
      }
      
      var init = function(){
        settingsReady = false; // Block saves during initialization
        frequencyHz = 10000000;
        centerHz = 10000000;
        binWidthHz = 20001; // Change from 20000 Hz per bin fixes the zoom = 1 issue on load.  Must be different than a table entry!  WDR 7-3-2025
        // ── HB9VQQ BEGIN: Firefox clientHeight fix ──
        (function() { var wfc = document.getElementById("waterfall"); if (wfc && wfc.clientHeight === 0) { var ph = wfc.parentElement ? wfc.parentElement.clientHeight : 0; wfc.style.height = (ph > 0 ? ph : 420) + "px"; } })();
        // ── HB9VQQ END ──
        spectrum = new Spectrum("waterfall", {spectrumPercent: 50, bins: binCount});
        setupFftAvgInput();
        
        // Setup overlay buttons after spectrum is created
        document.addEventListener('DOMContentLoaded', function() {
            if (spectrum && typeof spectrum.setupOverlayButtons === 'function') {
                setTimeout(function() {
                    spectrum.setupOverlayButtons();
                }, 100); // Small delay to ensure DOM is ready
            }
        });
        if (!loadSettings()) {
          console.log("loadSettings() returned false, setting defaults");
          setDefaultSettings(); 
        }
        // HB9VQQ: keep the restored mode
        const onLabel = FREQ_MARKERS.some(m => m.mode === document.getElementById('mode').value && m.khz.includes(spectrum.frequency / 1000));
        if (DigitalTune.active || onLabel) noteLabelMode(spectrum.frequency, document.getElementById('mode').value, null);
        else noteModeSegment(spectrum.frequency);
        noteModeForStep(document.getElementById('mode').value); // HB9VQQ: and the restored step
        spectrum.radio_pointer = this;
        page_title = "";

        //msg=document.getElementById('msg');
        //msg.focus();
        connectWebSocket(); // HB9VQQ: shared with auto-reconnect
        document.getElementById('waterfall').addEventListener("wheel", onWheel, {passive: false});
// HB9VQQ: add panner_control to mouse-wheel adjustable controls
        ['waterfall_max_range','waterfall_min_range','zoom_level','volume_control','panner_control'].forEach(function(id) {
            var el = document.getElementById(id);
            if (el) el.addEventListener('wheel', function(e) { adjustRange(el, e); }, {passive: false});
        });
        document.getElementById('waterfall').addEventListener("keydown", (event) => { spectrum.onKeypress(event); }, false);
        document.getElementById("freq").value = (frequencyHz / 1000.0).toFixed(3);
        document.getElementById('step').value = increment.toString();
        document.getElementById('colormap').value = spectrum.colorIndex;
        document.getElementById('decay_list').value = spectrum.decay.toString();
        document.getElementById('cursor').checked = spectrum.cursor_active;
        document.getElementById('pause').textContent = (spectrum.paused ? "Spectrum Run" : "Spectrum Pause");
        document.getElementById('max_hold').textContent = (spectrum.maxHold ? "Turn hold off" : "Turn hold on");

        // set zoom, preset, spectrum percentage?
        spectrum.setAveraging(spectrum.averaging);
// HB9VQQ: show the loaded/default averaging in the AVG slider and its label (HTML says 10)
        (function() { var ai = document.getElementById('fft_avg_input'), al = document.getElementById('fft_avg_val');
          if (isFinite(spectrum.averaging)) { if (ai) ai.value = spectrum.averaging; if (al) al.textContent = spectrum.averaging; } })();
        spectrum.setColormap(spectrum.colorIndex);
        updateRangeValues();
        player.volume(1.00);
        getVersion();
        settingsReady = true; // Allow saves after initialization
      }

    // removed addevent listener for load and call init in the fetch script in radio.html
    // window.addEventListener('load', init, false);

    var increment=1000;
    // onClick removed — dead code, click-to-tune handled in spectrum.js
    // onMouseDown/onMouseUp/onMouseMove removed — dead code, never registered on waterfall

    function onWheel(e) {
      e.preventDefault();
// HB9VQQ BEGIN: Ctrl+wheel zooms spectrum
      if (e.ctrlKey) {
        if (e.deltaY < 0) zoomin(); else zoomout();
        return;
      }
// HB9VQQ END: Ctrl+wheel zooms spectrum
      if (!spectrum.cursor_active) {
        if(e.deltaY<0) {
          //scroll up
          incrementFrequency();
        } else {
          // scroll down
          decrementFrequency();
        }
      } else {
        if(e.deltaY < 0) {
          spectrum.cursorUp();
        } else {
          spectrum.cursorDown();
        }
      }
      saveSettings();
    }

    function step_changed(value) {
        increment = parseInt(value);
        saveSettings();
    }

    function incrementFrequency(multiplier = 1)
    {
        var value = parseFloat(document.getElementById('freq').value,10);
        value = isNaN(value) ? 0 : (value * 1000.0) + increment * multiplier;
        if (!spectrum.checkFrequencyIsValid(value)) {
            return;
        }
        document.getElementById("freq").value = (value / 1000.0).toFixed(3);
        ws.send("F:" + (value / 1000.0).toFixed(3));
        //document.getElementById("freq").value=value.toString();
        //band.value=document.getElementById('msg').value;
        spectrum.setFrequency(value);
        autoModeOnTune(value);
        spectrum.checkFrequencyAndClearOverlays(value);
        saveSettings();
    }

    function decrementFrequency(multiplier = 1)
    {
        var value = parseFloat(document.getElementById('freq').value,10);
        value = isNaN(value) ? 0 : (value * 1000.0) - increment * multiplier;
        if (!spectrum.checkFrequencyIsValid(value)) {
            console.warn("Requested frequency is out of range: " + value);
            return;
        }
        document.getElementById("freq").value = (value / 1000.0).toFixed(3);
        ws.send("F:" + (value / 1000.0).toFixed(3));
        //document.getElementById("freq").value=value.toString();
        //band.value=document.getElementById('msg').value;
        spectrum.setFrequency(value);
        autoModeOnTune(value);
        spectrum.checkFrequencyAndClearOverlays(value);
        saveSettings();
    }

    function startIncrement(multiplier = 1) {
        incrementFrequency(multiplier);
        counter = setTimeout(function() { counter = setInterval(function() { incrementFrequency(multiplier); }, 150); }, 400);
        saveSettings();
    }

    function stopIncrement() {
        clearTimeout(counter); clearInterval(counter);
    }

    function startDecrement(multiplier = 1) {
        decrementFrequency(multiplier);
        counter = setTimeout(function() { counter = setInterval(function() { decrementFrequency(multiplier); }, 150); }, 400);
        saveSettings();
    }

    function stopDecrement() {
        clearTimeout(counter); clearInterval(counter);
    }

    // ...existing code...

    let incrementing = false;
    let decrementing = false;
    let currentMultiplier = 1;

    // HB9VQQ: global shortcuts must not fire while the user types in a field (RMNoise
    // login, memory description, DX bridge URL...): Space toggled audio and could not be
    // typed, 'f' toggled fullscreen, Shift+Arrow (select text) retuned the radio.
    function _isTypingTarget(e) {
      var t = e.target;
      if (!t || !t.tagName) return false;
      var tag = t.tagName.toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return true;
      if (tag === 'INPUT') {
        var type = (t.type || '').toLowerCase();
        return !['checkbox', 'radio', 'range', 'button', 'submit'].includes(type);
      }
      return false;
    }

    document.addEventListener('keydown', function(e) {
      if (_isTypingTarget(e)) return;
      // Shift + Ctrl + Right Arrow
      if (e.shiftKey && e.ctrlKey && e.code === 'ArrowRight') {
        if (!incrementing) {
          currentMultiplier = 10;
          startIncrement(currentMultiplier);
          incrementing = true;
        }
        e.preventDefault();
      }
      // Shift + Ctrl + Left Arrow
      else if (e.shiftKey && e.ctrlKey && e.code === 'ArrowLeft') {
        if (!decrementing) {
          currentMultiplier = 10;
          startDecrement(currentMultiplier);
          decrementing = true;
        }
        e.preventDefault();
      }
      // Shift + Right Arrow (no Ctrl)
      else if (e.shiftKey && e.code === 'ArrowRight') {
        if (!incrementing) {
          currentMultiplier = 1;
          startIncrement(currentMultiplier);
          incrementing = true;
        }
        e.preventDefault();
      }
      // Shift + Left Arrow (no Ctrl)
      else if (e.shiftKey && e.code === 'ArrowLeft') {
        if (!decrementing) {
          currentMultiplier = 1;
          startDecrement(currentMultiplier);
          decrementing = true;
        }
        e.preventDefault();
      }
    });

    document.addEventListener('keyup', function(e) {
      // Right Arrow
      if (e.code === 'ArrowRight') {
        if (incrementing) {
          stopIncrement();
          incrementing = false;
        }
        e.preventDefault();
      }
      // Left Arrow
      if (e.code === 'ArrowLeft') {
        if (decrementing) {
          stopDecrement();
          decrementing = false;
        }
        e.preventDefault();
      }
    });
 
    // Allow 'f' to toggle spectrum fullscreen even when the waterfall/canvas does not have focus.
    // If the waterfall canvas already has focus, Spectrum.prototype.onKeypress will handle 'f'.
    document.addEventListener('keydown', function(e) {
      if (_isTypingTarget(e)) return;
      if (e.key === 'f' || e.code === 'KeyF') {
        try {
          const waterfall = document.getElementById('waterfall');
          const active = document.activeElement;
          // Only handle here when the waterfall does NOT have focus
          if (!(waterfall && active === waterfall)) {
            if (typeof spectrum !== 'undefined' && spectrum) {
              spectrum.toggleFullscreen();
              e.preventDefault();
            }
          }
        } catch (err) {
          // ignore
        }
      }
    }, false);

    // When an element enters fullscreen, ensure the waterfall canvas receives keyboard focus
    // so subsequent keypresses are handled by Spectrum.prototype.onKeypress.
    document.addEventListener('fullscreenchange', function() {
      try {
        const wf = document.getElementById('waterfall');
        // HB9VQQ: wf-wrap may be fullscreen instead of waterfall canvas
        const fsEl = document.fullscreenElement;
        if (fsEl === wf || fsEl === document.getElementById('wf-wrap')) {
          wf.focus();
        }
      } catch (e) {
        // ignore
      }
    });

    // Space bar toggles audio (calls audio_start_stop defined in radio.html)
    // Placed here next to other keyboard handlers for readability.
    document.addEventListener('keydown', function(e) {
      if (_isTypingTarget(e)) return;
      // Prefer e.code when available; fall back to e.key for older browsers
      if (e.code === 'Space' || e.key === ' ') {
        // If the spectrum is fullscreen, prevent page scrolling but do not toggle audio here.
        // Let Spectrum.prototype.onKeypress handle keys while fullscreen.
        if (typeof spectrum !== 'undefined' && spectrum && spectrum.fullscreen) {
          e.preventDefault();
          return;
        }
        // Prevent default scrolling when Space is pressed and we're handling it
        e.preventDefault();
        try {
          audio_start_stop();
        } catch (err) {
          console.error('audio_start_stop() not available:', err);
        }
      }
    }, false);

    // ...existing code...

    // HB9VQQ: with a mode, that one instead of the mode by band plan (setting both moved the filter back and forth)
    function setFrequencyW(waitToAutoscale = true, mode = null)
    {
        var asCount = 0;
        // need to see how far away we'll move in frequency to set the waitToAutoscale value wdr
        let f = parseFloat(document.getElementById("freq").value,10) * 1000.0;
        if (!spectrum.checkFrequencyIsValid(f)) {
            return;
        }
        stopDecrement();  // stop decrementing if runaway
        stopIncrement();  // stop incrementing if runaway
        let frequencyDifference = Math.abs(spectrum.frequency - f)
        if(frequencyDifference < 100000)
        {
          waitToAutoscale = false;  // No autoscale if we are within 100 kHz  
        } else {
          waitToAutoscale = true;  // Autoscale if we are more than 100 kHz away
          if(frequencyDifference > 3000000) 
            asCount = 0; // set the autoscale counter to 10 for frequencies greater than 3 MHz
          else
            asCount = 3; // set the autoscale counter to 17 between 100 kHz and 3 MHz
        }
        //console.log("setFrequencyW() f= ",f," waitToAutoscale=",waitToAutoscale,"freq diff = ",frequencyDifference, " asCount= ",asCount);
        ws.send("F:" + (f / 1000.0).toFixed(3));
        //document.getElementById("freq").value=document.getElementById('msg').value;
        //band.value=document.getElementById('msg').value;
        spectrum.setFrequency(f);
        spectrum.checkFrequencyAndClearOverlays(f);
        if (!mode) setModeBasedOnFrequencyIfAllowed(f);
        // ── HB9VQQ BEGIN: sync band selector when frequency typed manually ──
        syncBandSelector(f, !mode);
        if (mode && document.getElementById('mode').value !== mode) setMode(mode);
        noteModeSegment(f);
        // ── HB9VQQ END: sync band selector ──
        // ── HB9VQQ BEGIN: re-center spectrum view on frequency change ──
        // Only if it leaves the view, like the server (check_frequency in ka9q-web.c). Otherwise
        // the next packet brings the old center back and the view jumps there and back.
        if (Math.abs(f - spectrum.centerHz) > spectrum.spanHz / 2) spectrum.setCenterHz(f);
        // ── HB9VQQ END: re-center spectrum view ──
        autoAutoscale(asCount,waitToAutoscale);      
        saveSettings();
    }

    // ── HB9VQQ BEGIN: syncBandSelector — update band selector when freq typed manually ──
    // Band edge ranges (Hz). Used to auto-select band and category on manual freq entry.
    const _bandRanges = {
        amateur: [
            { label: "160M", lo:  1800000, hi:  2000000 },
            { label: "80M",  lo:  3500000, hi:  4000000 },
            { label: "60M",  lo:  5060000, hi:  5450000 },
            { label: "40M",  lo:  7000000, hi:  7300000 },
            { label: "30M",  lo: 10100000, hi: 10150000 },
            { label: "20M",  lo: 14000000, hi: 14350000 },
            { label: "17M",  lo: 18068000, hi: 18168000 },
            { label: "15M",  lo: 21000000, hi: 21450000 },
            { label: "12M",  lo: 24890000, hi: 24990000 },
            { label: "10M",  lo: 28000000, hi: 29700000 },
            { label: "6M",   lo: 50000000, hi: 54000000 }
        ],
        broadcast: [
            { label: "LW",   lo:   148500, hi:   283500 },
            { label: "MW",   lo:   525000, hi:  1705000 },
            { label: "120M", lo:  2300000, hi:  2495000 },
            { label: "90M",  lo:  3200000, hi:  3400000 },
            { label: "75M",  lo:  3900000, hi:  4000000 },
            { label: "60M",  lo:  4750000, hi:  5060000 },
            { label: "49M",  lo:  5900000, hi:  6200000 },
            { label: "41M",  lo:  7200000, hi:  7450000 },
            { label: "31M",  lo:  9400000, hi:  9900000 },
            { label: "25M",  lo: 11600000, hi: 12100000 },
            { label: "22M",  lo: 13570000, hi: 13870000 },
            { label: "19M",  lo: 15100000, hi: 15800000 },
            { label: "16M",  lo: 17480000, hi: 17900000 },
            { label: "15M",  lo: 18900000, hi: 19020000 },
            { label: "13M",  lo: 21450000, hi: 21850000 },
            { label: "11M",  lo: 25600000, hi: 26100000 }
        ]
    };
    function syncBandSelector(freqHz, withMode = true) {
        const bandEl = document.getElementById('band');
        const catEl  = document.getElementById('band_category');
        if (!bandEl || !catEl) return;

        // Check amateur bands first, then broadcast
        const categories = ['amateur', 'broadcast'];
        for (const trycat of categories) {
            const ranges = _bandRanges[trycat];
            if (!ranges) continue;
            for (const b of ranges) {
                if (freqHz >= b.lo && freqHz <= b.hi) {
                    // Switch category if needed and repopulate band dropdown
                    if (catEl.value !== trycat) {
                        catEl.value = trycat;
                        catEl.dispatchEvent(new Event('change'));
                    }
                    // Set correct mode unconditionally (bypass switchModesByFrequency guard)
                    if (!withMode) {
                        // the caller sets its own mode
                    } else if (trycat === 'broadcast') {
                        setMode('am');
                    } else {
                        // Amateur: by band plan, else LSB below 10 MHz, USB at/above 10 MHz
                        setMode(amateurMode(freqHz) || (freqHz < 10000000 ? 'lsb' : 'usb'));
                    }
                    // Find option by label and select it
                    setTimeout(function() {
                        for (const opt of bandEl.options) {
                            if (opt.textContent === b.label) {
                                bandEl.value = opt.value;
                                return;
                            }
                        }
                    }, 50); // small delay to allow dropdown repopulation
                    return;
                }
            }
        }
        // Frequency outside all known ranges — leave selector unchanged
    }
    // ── HB9VQQ END: syncBandSelector ──

    function setBand(freq) {
        //console.log("setBand() called with freq=",freq);
        var f = parseInt(freq);
        document.getElementById("freq").value = (freq / 1000.0).toFixed(3);
        if (!spectrum.checkFrequencyIsValid(f)) {
            return;
        }
        spectrum.setFrequency(f);
        spectrum.checkFrequencyAndClearOverlays(f);
        setModeBasedOnFrequencyIfAllowed(f);
        noteModeSegment(f);
        ws.send("F:" + (freq / 1000).toFixed(3));
        autoAutoscale(0, true);  // wait for autoscale
        saveSettings();
    }

    // ── HB9VQQ BEGIN: mode by band plan on the amateur bands ──
    // 'cwu' in the CW segments, 'usb' in the digital ones, 'lsb'/'usb' in the phone ones;
    // null outside the amateur bands. 60 m is USB by convention and not part of SpotMode.PLAN.
    function amateurMode(hz) {
        const khz = hz / 1000;
        if (khz >= 5250 && khz < 5450) return khz >= 5351.5 && khz < 5354 ? 'cwu' : 'usb';
        let kind;
        for (const [from, k] of SpotMode.PLAN) if (khz >= from) kind = k;
        if (!kind) return null;
        if (kind === 'CW') return 'cwu';
        return kind === 'SSB' && khz < 10000 ? 'lsb' : 'usb';
    }

    // Band and mode of the last tuned frequency. The mode is only switched when this changes, so
    // a mode chosen by hand stays while tuning within a segment.
    let _modeSegment = '';
    function modeSegment(hz) {
        // Region 1: broadcasters above 3.8 and 7.2 MHz, leave the mode alone there
        if ((hz >= 3800000 && hz < 4000000) || (hz >= 7200000 && hz < 7300000)) return '';
        const mode = amateurMode(hz);
        return mode ? Math.floor(hz / 1000000) + mode : '';
    }
    function noteModeSegment(hz) { _modeSegment = modeSegment(hz); }

    // After a label in the spectrum (e.g. VarAC on 7105 kHz: USB in the LSB segment): a mode that
    // differs from the band plan belongs to this frequency only, the next tuning step switches back: to the
    // mode of the band plan, or outside the amateur bands to the one before the label.
    let _modeBeforeLabel = null;
    function noteLabelMode(hz, mode, before = document.getElementById('mode').value) {
        if (_modeSegment !== 'label') _modeBeforeLabel = before;
        noteModeSegment(hz);
        if (_modeSegment && mode !== amateurMode(hz)) _modeSegment = 'label';
    }

    // For tuning by click, drag, wheel, arrow keys and the +/- buttons
    function autoModeOnTune(hz, exact = false) {
        const before = _modeSegment;
        noteModeSegment(hz);
        const byPlan = switchModesByFrequency && _modeSegment;
        if (_modeSegment === before || !(byPlan || before === 'label')) return;
        const mode = byPlan ? amateurMode(hz) : _modeBeforeLabel || (hz < 10000000 ? 'lsb' : 'usb');
        if (document.getElementById('mode').value !== mode) (exact ? setMode : setModeAndRoundUp)(mode);
    }
    // ── HB9VQQ END: mode by band plan ──

    function setModeBasedOnFrequencyIfAllowed(f) {
        // Set mode based on frequency
        //console.log("setModeBasedOnFrequencyIfAllowed() called with freq=",f," switchModesByFrequency=",switchModesByFrequency);
        if(switchModesByFrequency ) {
// HB9VQQ BEGIN: broadcast bands always use AM
          const _bc = document.getElementById('band_category');
          if (_bc && _bc.value === 'broadcast') { setMode('am'); return; }
// HB9VQQ END: broadcast bands always use AM
          if (f == 2500000 || f == 5000000 || f == 10000000 || f == 15000000 || f == 20000000 ||f == 25000000) {
              setMode('am');
          } else if (f == 3330000 || f == 7850000) {
              setMode('usb');
          } else if (amateurMode(f)) {
              setMode(amateurMode(f));
          } else if (f < 10000000) {
              setMode('lsb');
          } else {
              setMode('usb');
          }
      }
    
    }

    // HB9VQQ: changing from another mode to SSB sets the step to 100 Hz. Not from LSB to USB or
    // when SSB is set again, so a step chosen by hand in SSB stays.
    let _stepWasSsb = false;
    function noteModeForStep(mode) {
      const was = _stepWasSsb;
      _stepWasSsb = mode === 'lsb' || mode === 'usb';
      return _stepWasSsb && !was;
    }

    function setMode(selected_mode) {
      const toSsb = noteModeForStep(selected_mode);
      if (toSsb) {
        document.getElementById('step').value = '100';
        increment = 100;
      }
      //console.log("setMode() called with selected_mode=", selected_mode);
      document.getElementById('mode').value = selected_mode;
      ws.send("M:" + selected_mode);
      // HB9VQQ: RMNoise only for SSB and CW; assigning .value above fires no change event
      if (window.rmNoise_updateModeSupport) rmNoise_updateModeSupport(selected_mode);
  
      // Determine the new sample rate and number of channels based on the mode
      let newSampleRate = 12000;
      let newChannels = 1;
  
      if (selected_mode === "iq") {
          newChannels = 2; // Stereo for IQ mode
      } else {
          newChannels = 1; // Mono for other modes
      }
  
      if (selected_mode === "fm") {
          newSampleRate = 24000; // Higher sample rate for FM mode
      } else {
          newSampleRate = 12000; // Default sample rate for other modes
      }
  
      // Reinitialize the PCMPlayer with the new configuration
      player.destroy(); // Destroy the existing player instance
      player = new PCMPlayer({
          encoding: '16bitInt',
          channels: newChannels,
          sampleRate: newSampleRate,
          flushingTime: 250
      });
      // Set the player volume to match the slider after reinitializing
      const volumeSlider = document.getElementById('volume_control');
      if (volumeSlider) {
          setPlayerVolume(volumeSlider.value);
      }
      //console.log("setMode() selected_mode=", selected_mode, " newSampleRate=", newSampleRate, " newChannels=", newChannels);
      saveSettings();
  // Update filter edge inputs to sensible defaults for this mode
  setFilterEdgesForMode(selected_mode);
  return toSsb;
  }

    // HB9VQQ: for the mode list and the switch while tuning. Changing to SSB on an amateur band
    // also moves the frequency up to the next full kHz (7120.070 -> 7121.000). Not for typed
    // frequencies, memories, spots and share links: those are meant exactly.
    function setModeAndRoundUp(mode) {
      if (!setMode(mode)) return;
      const hz = Math.round(spectrum.frequency);
      const seg = amateurMode(hz);
      let up = Math.ceil(hz / 1000) * 1000;
      if (!seg || up === hz) return;
      if (amateurMode(up) !== seg) up -= 1000;   // stay in the segment, else the mode flips back
      document.getElementById('freq').value = (up / 1000).toFixed(3);
      ws.send("F:" + (up / 1000).toFixed(3));
      spectrum.setFrequency(up);
      saveSettings();
    }

    function selectMode(mode) {
        let element = document.getElementById('mode');
        element.value = mode;
        ws.send("M:"+mode);
      setFilterEdgesForMode(mode);
      saveSettings();
    }

    // Set filter input values according to mode defaults
    function setFilterEdgesForMode(mode) {
      const lowEl = document.getElementById('filterLowInput');
      const highEl = document.getElementById('filterHighInput');
      if (!lowEl || !highEl) return;
  // Prevent auto-send while programmatically setting values
  suppressEdgeAutoSend = true;
      switch((mode||'').toLowerCase()) {
        case 'cwu':
        case 'cwl':
          lowEl.value = -200;
          highEl.value = 200;
          break;
        case 'usb':
          lowEl.value = 100;
          highEl.value = 2900;
          break;
        case 'lsb':
          lowEl.value = -2900;
          highEl.value = -100;
          break;
        case 'am':
        case 'sam':
          lowEl.value = -5000;
          highEl.value = 5000;
          break;
        case 'fm':
          lowEl.value = -6000;
          highEl.value = 6000;
          break;
        case 'iq':
          lowEl.value = -5000;
          highEl.value = 5000;
          break;
        default:
          // leave as-is
          break;
      }
      // re-enable auto-send after programmatic change
      suppressEdgeAutoSend = false;
      if (samSide) samSide.setMode((mode||'').toLowerCase()); // HB9VQQ
  // programmatic change isn't manual typing
  edgeManualDirty = false;
  updateEdgeButtonState();
    }

    // When the user changes the filter inputs via the UI (spinner carets or keyboard arrows)
    // immediately send the new values to the backend. Programmatic changes are suppressed
    // by the `suppressEdgeAutoSend` flag set above.
    let suppressEdgeAutoSend = false;
    let edgesListenersAttached = false;
    // Whether the user has manually typed values that require pressing the Edge button
    let edgeManualDirty = false;

    function updateEdgeButtonState() {
      try {
        const btn = document.getElementById('edge_button');
        if (!btn) return;
        if (edgeManualDirty) {
          btn.removeAttribute('disabled');
          btn.style.opacity = '';
        } else {
          btn.setAttribute('disabled','disabled');
          btn.style.opacity = '0.6';
        }
      } catch (e) {}
    }

    function attachEdgeInputListeners() {
      if (edgesListenersAttached) return;
      edgesListenersAttached = true;
      const lowEl = document.getElementById('filterLowInput');
      const highEl = document.getElementById('filterHighInput');
      if (!lowEl || !highEl) return;

      // Track the source of the last interaction so we can distinguish manual typing
      // (keyboard) from pointer-based changes (spinner buttons, mouse wheel).
      let lastEdgeInteraction = null; // 'pointer' | 'keyboard'

      // Pointer interactions (mouse/touch/spinner) — mark and send on input
      const pointerStart = function() {
        lastEdgeInteraction = 'pointer';
      };
      lowEl.addEventListener('pointerdown', pointerStart);
      highEl.addEventListener('pointerdown', pointerStart);
      // Clear pointer state on pointerup/cancel so continuous pointer actions are detected
      const pointerEnd = function() { lastEdgeInteraction = null; };
      lowEl.addEventListener('pointerup', pointerEnd);
      highEl.addEventListener('pointerup', pointerEnd);
      lowEl.addEventListener('pointercancel', pointerEnd);
      highEl.addEventListener('pointercancel', pointerEnd);
      // wheel events are pointer-like; keep pointer state for a short timeout after wheel
      let wheelTimer = null;
      const wheelHandler = function() {
        lastEdgeInteraction = 'pointer';
        if (wheelTimer) clearTimeout(wheelTimer);
        wheelTimer = setTimeout(() => { lastEdgeInteraction = null; wheelTimer = null; }, 200);
      };
      lowEl.addEventListener('wheel', wheelHandler, {passive: true});
      highEl.addEventListener('wheel', wheelHandler, {passive: true});

      // Keyboard interaction — mark as keyboard. Arrow keys still cause a send after update.
      const keyHandler = function(e) {
        lastEdgeInteraction = 'keyboard';
        // If the user presses arrow keys we still want immediate action (handled below).
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          if (suppressEdgeAutoSend) return;
          // allow the value to update then send
          setTimeout(() => {
            sendFilterEdges();
            // after auto-send, ensure manual dirty flag is cleared
            edgeManualDirty = false;
            updateEdgeButtonState();
          }, 0);
        }
      };
      lowEl.addEventListener('keydown', keyHandler);
      highEl.addEventListener('keydown', keyHandler);

      // Input handler: only auto-send when the last interaction was pointer (spinner/click/wheel).
      const inputHandler = function(e) {
        if (suppressEdgeAutoSend) return;
        edgeEdited = e.target === lowEl ? 'low' : 'high'; // HB9VQQ
        if (lastEdgeInteraction === 'pointer') {
          sendFilterEdges();
          // pointer-based changes are auto-sent; ensure manual dirty flag is cleared
          edgeManualDirty = false;
          updateEdgeButtonState();
        } else if (lastEdgeInteraction === 'keyboard') {
          // user is typing digits manually -> require explicit press of Edge button
          edgeManualDirty = true;
          updateEdgeButtonState();
        }
        // do not immediately clear lastEdgeInteraction here; pointerEnd or wheel timeout will clear it
      };
      lowEl.addEventListener('input', inputHandler);
      highEl.addEventListener('input', inputHandler);
    }
  
    // HB9VQQ: autoscale after a zoom. The noise floor per bin changes with the zoom, but radiod
    // sends about three more frames of the old zoom, so scaling at once used the old floor.
    // Wait a few frames, and start that wait again when the server confirms the new zoom.
    let zoomAutoscaleUntil = 0;
    function zoomAutoscale() {
      zoomAutoscaleUntil = Date.now() + 3000;
      autoAutoscale(0, true);
    }

    // HB9VQQ: zoom around the tuned frequency. The server keeps its old center as long as the tuned
    // frequency is in view, so the tune line drifted to the edge while zooming in. The center goes
    // first: with the zoom command the server then limits it to the receiver's range.
    function sendZoom(cmd) {
      ws.send("Z:c:" + document.getElementById('freq').value);
      ws.send(cmd);
    }

    function zoomin() {
      // Show warning if overlays are loaded
      if (spectrum && spectrum._overlayTraces && spectrum._overlayTraces.length > 0) {
        //alertOverlayMisalignment();
        spectrum.clearOverlayTrace();
      }
      sendZoom("Z:+:"+document.getElementById('freq').value);
      //console.log("zoomed in from",document.getElementById("zoom_level").valueAsNumber);
      //console.log("zoomin(): ",document.getElementById('freq').value);
      zoomAutoscale();
      saveSettings();
    }

    function zoomout() {
      // Show warning if overlays are loaded
      if (spectrum && spectrum._overlayTraces && spectrum._overlayTraces.length > 0) {
        //alertOverlayMisalignment();
        spectrum.clearOverlayTrace();
      }
      sendZoom("Z:-:"+document.getElementById('freq').value);
      //console.log("zoomed out from ",document.getElementById("zoom_level").valueAsNumber);
      //console.log("zoomout(): ",document.getElementById('freq').value);
      zoomAutoscale();
      saveSettings();
    }

    function bumpAGCWithFM() {
      const originalMode = document.getElementById('mode').value; // Get the currently selected mode
      ws.send("M:fm"); // Switch to FM mode
      //console.log("Switched to FM mode");
    
      // Wait for 500 ms before switching back to the original mode
      setTimeout(() => {
        ws.send("M:" + originalMode); // Switch back to the original mode
        //console.log("Switched back to original mode: " + originalMode);
      }, 100); // 100 ms delay
    }

    function zoomcenter() {
      // Show warning if overlays are loaded
      if (spectrum && spectrum._overlayTraces && spectrum._overlayTraces.length > 0) {
        //alertOverlayMisalignment();
        spectrum.clearOverlayTrace();
      }
  // Send explicit center (kHz) so backend will center on the tuned frequency
  ws.send("Z:c:" + document.getElementById('freq').value);
      //console.log("zoom center at level ",document.getElementById("zoom_level").valueAsNumber);
      zoomAutoscale();
      saveSettings();
    }

    function audioReporter(stats) {
    }

    function setZoom() {
      const v = document.getElementById("zoom_level").valueAsNumber;
      // Show warning if overlays are loaded
      if (spectrum && spectrum._overlayTraces && spectrum._overlayTraces.length > 0) {
        //alertOverlayMisalignment();
        spectrum.clearOverlayTrace();
      }
      sendZoom(`Z:${v}`);
      //console.log("setZoom(): ",v,"zoomControlActive=",zoomControlActive);
      //if(!zoomControlActive)  // Mouse wheel turn on zoom control, autoscale - commented this out just let it autoscale when mouse wheel or drag zoom slider
      zoomAutoscale();
      saveSettings();
    }

    // Show alert when overlays may be misaligned due to zoom/center changes
    function alertOverlayMisalignment() {
      alert("Warning: The loaded overlay traces may no longer align with the spectrum due to a zoom or center change. Clear traces (Clear Data in Options) to remove this warning.");
    }

    window.setZoomDuringTraceLoad = setZoomDuringTraceLoad;
    function setZoomDuringTraceLoad() {
      const v = document.getElementById("zoom_level").valueAsNumber;
      ws.send(`Z:${v}`);
      // No alert for overlay misalignment here
      autoAutoscale(100, false);
      saveSettings();
    }

    function zoomReleased()
    {
      zoomControlActive = false;
      autoAutoscale(0,true);  // we're letting it autoscale all the time, but run it a few times more
      //console.log("Zoom control is inactive");
    }

    let zoomControlActive = false;
    function zoomMouseDown() {
        zoomControlActive = true;
        //console.log("Zoom control is active");
    }

    function zoomMouseUp() {
        zoomControlActive = false;
        //console.log("Zoom control is inactive");
    }

    // HB9VQQ: browsers start an AudioContext only after a user gesture. With audio on
    // by default, resume it on the first click, tap or key press anywhere on the page.
    // _audioUnlockGesture: the gesture in progress is the one that unlocked playback.
    let _audioUnlockGesture = false;
    function _audioUnlock() {
      try {
        if (player && player.audioCtx) {
          _audioUnlockGesture = player.audioCtx.state !== 'running';
          player.audioCtx.resume();
        }
      } catch (e) {}
    }
    ['pointerdown', 'touchstart', 'keydown'].forEach(function(ev) {
      document.addEventListener(ev, _audioUnlock, { capture: true, passive: true });
    });

    async function audio_start_stop()
    {
        // ── HB9VQQ BEGIN: null guard — ws not ready yet ──
        if (!ws) { console.warn('audio_start_stop: ws not ready'); return; }
        // ── HB9VQQ END: null guard — ws not ready yet ──
        var btn = document.getElementById("audio_button");
        // HB9VQQ: audio already runs (default on) but the browser has not allowed
        // playback yet: this click is the first interaction, so just unlock it. Its
        // pointerdown has already resumed the context, so the state alone may say "running".
        const unlockedNow = _audioUnlockGesture;
        _audioUnlockGesture = false;
        if (btn.value === "STOP" && player && player.audioCtx
            && (unlockedNow || player.audioCtx.state !== "running")) {
          player.audioCtx.resume();
          return;
        }
        if(btn.value==="START") {
          btn.value = "STOP";
          btn.innerHTML = "Stop Audio";
          ws.send("A:START:"+ssrc.toString());
          player.resume();
          // Ensure volume is set after resuming audio context
          const volumeSlider = document.getElementById('volume_control');
          if (volumeSlider) setPlayerVolume(volumeSlider.value);
        } else {
          btn.value = "START";
          btn.innerHTML = "Start Audio";
          ws.send("A:STOP:"+ssrc.toString());
        }
    }

function updateRangeValues(){
  //console.log("updateRangeValues() called", spectrum.wf_min_db, spectrum.wf_max_db, spectrum.min_db, spectrum.max_db); 
  document.getElementById("waterfall_min").value = spectrum.wf_min_db;
  document.getElementById("waterfall_max").value = spectrum.wf_max_db;
  document.getElementById("waterfall_min_range").value = spectrum.wf_min_db;
  document.getElementById("waterfall_max_range").value = spectrum.wf_max_db;
  document.getElementById("spectrum_min").value = spectrum.min_db;
  document.getElementById("spectrum_max").value = spectrum.max_db;
  saveSettings();
}

function autoscaleButtonPush() {                      // autoscale button pressed, definitely do autoscale right away
  spectrum.forceAutoscale(100,false); 
  //console.log("autoscaleButtonPush() called with start value 100");
  //pending_range_update = true;
}

function autoAutoscale(autoScaleCounterStart,waitToAutoscale = false) {     // Autoscale commanded by a change other than autoscale button press
  if (!onlyAutoscaleByButton) {
    spectrum.forceAutoscale(autoScaleCounterStart,waitToAutoscale);           
    //pending_range_update = true;
  }
}

function baselineUp() {
  spectrum.baselineUp();
  document.getElementById("spectrum_min").value = spectrum.min_db;
  saveSettings();
}

function baselineDown() {
  spectrum.baselineDown();
  document.getElementById("spectrum_min").value = spectrum.min_db;
  saveSettings();
}

function rangeIncrease() {
  spectrum.rangeIncrease();
  updateRangeValues();
  saveSettings();
}

function rangeDecrease() {
  spectrum.rangeDecrease();
  updateRangeValues();
  saveSettings();
}

function setWaterfallMin() {
  spectrum.wf_min_db = document.getElementById("waterfall_min_range").value;
  //console.log("setWaterfallMin() called with value=",spectrum.wf_min_db);
  document.getElementById("waterfall_min").value = spectrum.wf_min_db;
  saveSettings();
}

function setWaterfallMax() {
  spectrum.wf_max_db = document.getElementById("waterfall_max_range").value;
  //console.log("setWaterfallMax() called with value=",spectrum.wf_max_db);
  document.getElementById("waterfall_max").value = spectrum.wf_max_db;
  saveSettings();
}

function setSpectrumMin() {
  spectrum.min_db = parseFloat(document.getElementById("spectrum_min").value);
  spectrum.setRange(spectrum.min_db, spectrum.max_db);
  saveSettings();
}

function setSpectrumMax() {
  spectrum.max_db = parseFloat(document.getElementById("spectrum_max").value);
  spectrum.setRange(spectrum.min_db, spectrum.max_db);
  saveSettings();
}

function adjustRange(element, event) {
  event.preventDefault(); // Prevent the default scroll behavior

  // Determine the step size based on the element's ID
  let step = 1; // Default step size
// ── HB9VQQ BEGIN: adjustRange: fine step for volume and panner controls ──
  if ((element.id === 'volume_control') || (element.id === 'panner_control')) {
    step = 0.1; // Step size for volume and panner control
// ── HB9VQQ END: adjustRange: fine step for volume and panner controls ──
  }

  const currentValue = parseFloat(element.value);
  //console.log(`Current value: ${currentValue}, Step: ${step}`);
  // Adjust the value based on scroll direction
  if (event.deltaY < 0) {
    // Scrolling up
    element.value = Math.min(currentValue + step, parseFloat(element.max));
  } else {
    // Scrolling down
    element.value = Math.max(currentValue - step, parseFloat(element.min));
  }

  // Trigger the input event to update the value
  const inputEvent = new Event('input');
  element.dispatchEvent(inputEvent);
}

function level_to_string(f) {
  let bin = spectrum.hz_to_bin(f);
  let s = "";
  if ((bin < 0) || (bin >= binCount)) {
    return;
  }

  let amp = -120.0;
  if ((spectrum.averaging > 0) && (typeof spectrum.binsAverage !== 'undefined') && (spectrum.binsAverage.length > 0)) {
    amp = spectrum.binsAverage[bin];
  } else if (spectrum.bin_copy && spectrum.bin_copy.length > bin) {
    amp = spectrum.bin_copy[bin];
  }

  f /= 1e6;
  // Only call toFixed if amp is a finite number
  if (typeof amp === 'number' && isFinite(amp)) {
    s = f.toFixed(6) + " MHz: " + amp.toFixed(1) + " dBm";
  } else {
    s = f.toFixed(6) + " MHz: N/A dBm";
  }
  return s;
}

function formatUptimeDHMS(seconds) {
    seconds = Math.floor(seconds);
    const days = Math.floor(seconds / 86400);
    seconds = seconds % 86400;
    const hours = Math.floor(seconds / 3600);
    seconds = seconds % 3600;
    const minutes = Math.floor(seconds / 60);
    seconds = seconds % 60;
    let str = "";
    if (days > 0) {
        str += days + "d ";
    }
    str += String(hours).padStart(2, '0') + ":"
        + String(minutes).padStart(2, '0') + ":"
        + String(seconds).padStart(2, '0');
    return str;
}

function update_stats() {
  if (spectrum.paused)
    return;

  // GPS time isn't UTC
  var t = Number(gps_time) / 1e9;
  t+=315964800;
  t-=18;
  var smp = Number(input_samples) / Number(input_samprate);

  // Compute filter bandwidth
  const bw = Math.abs(filter_high - filter_low);
 
  computeSUnits(power,spectrum.maxHold);
  // Update the signal bar meter and get the noise power, since it computes it
  var noisePower = updateSMeter(power,noise_density_audio,bw,spectrum.maxHold);

  document.getElementById('gps_time').innerHTML = (new Date(t * 1000)).toTimeString();
  //document.getElementById('adc_samples').innerHTML = "ADC samples: " + (Number(input_samples) / 1e9).toFixed(3) + " G";
  document.getElementById('adc_samp_rate').innerHTML = "Fs in: " + (input_samprate / 1e6).toFixed(3) + " MHz";
  document.getElementById('adc_overs').innerHTML = "Overranges: " + ad_over.toLocaleString();
  let seconds_since_over = Number(samples_since_over) / Number(input_samprate);
  document.getElementById('adc_last_over').innerHTML = "Last overrange: " + formatUptimeDHMS(Number(seconds_since_over));
  document.getElementById('uptime').innerHTML = "Uptime: " + formatUptimeDHMS(smp);
  document.getElementById('rf_gain').innerHTML = "RF Gain: " + rf_gain.toFixed(1) + " dB";
  document.getElementById('rf_attn').innerHTML = "RF Atten: " + rf_atten.toFixed(1) + " dB";
  document.getElementById('rf_cal').innerHTML = "RF lev cal: " + rf_level_cal.toFixed(1) + " dB";
  document.getElementById('rf_agc').innerHTML = (rf_agc==1 ? "RF AGC: enabled" : "RF AGC: disabled");
  document.getElementById('if_power').innerHTML = "A/D: " + if_power.toFixed(1) + " dBFS";
  document.getElementById('noise_density').innerHTML = `N<sub>0</sub>: ${noise_density_audio.toFixed(1)} dBmJ, Noise power at BW ${bw.toLocaleString()}: ${noisePower.toFixed(1)} dBm`;
  document.getElementById('bins').textContent = `Bins: ${binCount.toLocaleString()}`;
  // Show bin width and zoom level
  let zoomLevel = '';
  try {
    const zoomElem = document.getElementById('zoom_level');
    if (zoomElem) {
      if (typeof zoomElem.value !== 'undefined' && zoomElem.value !== '') {
        zoomLevel = zoomElem.value;
      } else if (zoomElem.textContent && zoomElem.textContent.trim() !== '') {
        zoomLevel = zoomElem.textContent.trim();
      }
    }
  } catch (e) {
    // fallback to empty if any error
  }
  document.getElementById('hz_per_bin').textContent = `Bin width: ${binWidthHz.toLocaleString()} Hz` + (zoomLevel !== '' ? `, Zoom: ${zoomLevel}` : '');
  document.getElementById('blocks').innerHTML = "Blocks/poll: " + blocks_since_last_poll.toString();
  // Update the fft_avg_input value (number input)
  const fftAvgInput = document.getElementById('fft_avg_input');
  if (fftAvgInput) {
    fftAvgInput.value = spectrum.averaging;
  }
  document.getElementById('decay').innerHTML = "Decay: " + spectrum.decay.toString();
  document.getElementById("rx_rate").textContent = `RX rate: ${((rx_rate / 1000.0) * 8.0).toFixed(0)} kbps`;
  if (typeof ssrc !== 'undefined') {
    document.getElementById('ssrc').innerHTML = "SSRC: " + ssrc.toString();
  }
  document.getElementById('version').innerHTML = "Version: v" + webserver_version;
  let bin = spectrum.hz_to_bin(spectrum.frequency);
  document.getElementById("cursor_data").textContent = "Tune: " + level_to_string(spectrum.frequency) + " @bin: " + bin.toLocaleString(); 
  // Use Math.round and .toLocaleString for centerHz to avoid floating-point artifacts
  const centerKHz = Math.round(centerHz) / 1000; // rounds , then divides to get kHz 
  document.getElementById("span").textContent = `Span (kHz): ${(lowHz / 1000.0).toLocaleString()} to ${(highHz / 1000.0).toLocaleString()} width: ${((highHz - lowHz)/1000).toLocaleString()} center: ${centerKHz.toLocaleString(undefined, {minimumFractionDigits: 3, maximumFractionDigits: 3})}`;

  // Show reordered info into ge_data left table column 1

  if(!spectrum.cursor_active)
    document.getElementById("ge_data").textContent = `Channel Frequency: ${(spectrum.frequency / 1e3).toLocaleString(3)} kHz | BW: ${Math.abs(filter_high - filter_low).toLocaleString(0)} Hz |`;
  else
  {
    document.getElementById("ge_data").textContent =  "Cursor: " + level_to_string(spectrum.cursor_freq) + " | ";
  }
    // print units in 3rd column
  document.getElementById("pwr_units").textContent = "dBm | Signal:";
  // Show power in 2nd column and S Units in 4th column from computeSUnits function
  return;
}
// --- FFT Averaging input box event handler ---
function setupFftAvgInput() {
  const fftAvgInput = document.getElementById('fft_avg_input');
  if (!fftAvgInput) return;
  // Set min/max if not already set
  fftAvgInput.min = 1;
  fftAvgInput.max = 50; // Set max to 50 for more flexibility
  // Set step to 1 for integer input
  fftAvgInput.step = 1;
  // Set initial value
  fftAvgInput.value = spectrum.averaging;
  // Listen for user changes immediately (caret, typing, etc)
  //console.log(setupFftAvgInput, " called with initial value: ", spectrum.averaging);
  fftAvgInput.addEventListener('input', function () {
    let val = parseInt(fftAvgInput.value, 10);
    //console.log("FFT averaging input changed to: ", val);
    if (isNaN(val) || val < 1) val = 1;
    if (val > fftAvgInput.max) val = fftAvgInput.max;
    if (val !== spectrum.averaging) {
      spectrum.averaging = val;
      if (typeof spectrum.setAveraging === 'function') {
        spectrum.setAveraging(val);
      }
      fftAvgInput.value = val; // Clamp value in UI
      //saveSettings();
      //console.log("FFT averaging set to: ", val);
    }
    //update_stats(); // Refresh UI
  });
}

async function getVersion() {
  const url = "version.json";
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Response status: ${response.status}`);
    }

    const json = await response.json();
    console.log("Webserver version reply: ", json);
    webserver_version = json.Version;
  } catch (error) {
    console.error(error.message);
  }
}

function buildCSV() {
   var t = Number(gps_time) / 1e9;
  t += 315964800;
  t -= 18;
  const smp = Number(input_samples) / Number(input_samprate);
  const data = [
    ["description", `"${document.title}"`],
    ["gps_time", (new Date(t * 1000)).toTimeString()],
    ["adc_samples", (Number(input_samples)).toFixed(0)],
    ["adc_samp_rate", (input_samprate).toFixed(0)],
    ["adc_overs", ad_over.toString()],
    ["adc_last_over", (samples_since_over / BigInt(input_samprate)).toString()],
    ["uptime", smp.toFixed(1)],
    ["rf_gain", rf_gain.toFixed(1)],
    ["rf_attn", rf_atten.toFixed(1)],
    ["rf_cal", rf_level_cal.toFixed(1)],
    ["rf_agc", rf_agc==1],
    ["if_power", if_power.toFixed(1)],
    ["noise_density audio", noise_density_audio.toFixed(1)],
    ["bins", binCount],
    ["bin_width", binWidthHz],
    ["blocks", blocks_since_last_poll.toString()],
    ["fft_avg", spectrum.averaging.toString()],
    ["decay", spectrum.decay.toString()],
    ["baseband_power", power.toFixed(1)],
    ["ssrc", ssrc.toString()],
    ["webserver_version", webserver_version.toString()],
    ["tune_hz", spectrum.frequency],
    ["tune_level", `"${level_to_string(spectrum.frequency)}"`],
    ["cursor_hz", spectrum.cursor_freq],
    ["cursor_level", `"${level_to_string(spectrum.cursor_freq)}"`],
    ["start_hz", lowHz],
    ["stop_hz", highHz],
    ["span_hz", spanHz],
    ["center_hz", centerHz],
    ["waterfall_width", document.getElementById('waterfall').width],
    ["filter_low", filter_low],
    ["filter_high", filter_high],
    ["notes", `"${document.getElementById('note_text').value}"`],
  ];

  var csvContent = data.map(row => row.join(",")).join("\n");

  csvContent += "\n\nBin, Amplitude (dB?), Average (dB?), Max hold (dB?), Min hold (dB?)\n";
  for(let i = 0; i < binCount; i++) {
    let b = (typeof spectrum.bin_copy !== 'undefined') ? spectrum.bin_copy[i].toFixed(3) : "";
    let a = (typeof spectrum.binsAverage !== 'undefined') ? spectrum.binsAverage[i].toFixed(3) : "";
    let m = (typeof spectrum.binsMax !== 'undefined') ? spectrum.binsMax[i].toFixed(3) : "";
    let n = (typeof spectrum.binsMin !== 'undefined') ? spectrum.binsMin[i].toFixed(3) : "";
    csvContent += `${i}, ${b}, ${a}, ${m}, ${n}\n`;
  }
  return csvContent
}

function dumpCSV() {
  var csvFile = "data:text/csv;charset=utf-8," + buildCSV();

  const d = new Date();
  // Format as HH_MM_SS (no fractional seconds)
  const pad = n => String(n).padStart(2, '0');
  const timestring = `${pad(d.getHours())}_${pad(d.getMinutes())}_${pad(d.getSeconds())}`;

  var encodedUri = encodeURI(csvFile);
  var link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", `info_${timestring}.csv`);
  document.body.appendChild(link);
  link.click();
  dumpHTML();
}

function buildScreenshot() {
  const c = document.getElementById("waterfall");
  const i = c.toDataURL();
  const stat = document.getElementById("stat_div").innerHTML.replace(/(\r\n|\n|\r)/gm, "");
  const note = `${document.getElementById('note_text').value}`;
  var htmlContent =
    `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${document.title}</title>
</head>
<body>
  <h1 id="heading">${document.title}</h1>
  <canvas id="waterfall" tabindex="1"></canvas>
  <div id="stat_div"></div>
  <div id="note_div"><textarea id="note_text" class="no-scrollbars"></textarea></div>
  <script>
  window.addEventListener("load", function(){
  const screenshot = "${i.toString()}";
  const canvas = document.getElementById('waterfall');
  canvas.width = ${c.width};
  canvas.height = ${c.height};
  const ctx = canvas.getContext('2d');
  const myImage = new Image();
  myImage.src = screenshot;

  document.getElementById("stat_div").innerHTML = '${stat.toString()}';
  document.getElementById("note_text").value = \`${note}\`;

  myImage.onload = function() {
    ctx.drawImage(myImage, 0, 0);
    }
});

  </script>
  </body>
</html>
`;
  return htmlContent;
}

function dumpHTML() {
  const htmlFile = "data:text/html;charset=utf-8," + buildScreenshot();
  const d = new Date();
  // Format as HH_MM_SS (no fractional seconds)
  const pad = n => String(n).padStart(2, '0');
  const timestring = `${pad(d.getHours())}_${pad(d.getMinutes())}_${pad(d.getSeconds())}`;
  const encodedUri = encodeURI(htmlFile);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", `info_${timestring}.html`);
  document.body.appendChild(link);
  link.click();
}

let settingsReady = false; // Block saves until after settings are loaded and UI is initialized
function saveSettings() {
  if (!settingsReady) return;
// ── HB9VQQ BEGIN: saveSettings: null guard — spectrum not ready on first WS packet ──
  if (!spectrum || !spectrum.frequency) return; // Prevent saves during initialization
  if (window._wsSynced === false) return; // HB9VQQ: don't persist a fresh server session's defaults
// ── HB9VQQ END: saveSettings: null guard — spectrum not ready on first WS packet ──
  localStorage.setItem("tune_hz", spectrum.frequency.toString());
  localStorage.setItem("zoom_level", document.getElementById("zoom_level").valueAsNumber);
  localStorage.setItem("min_db", spectrum.min_db.toString())
  localStorage.setItem("max_db", spectrum.max_db.toString())
  localStorage.setItem("graticuleIncrement", spectrum.graticuleIncrement.toString())
  localStorage.setItem("wf_min_db", spectrum.wf_min_db.toString())
  localStorage.setItem("wf_max_db", spectrum.wf_max_db.toString())
  localStorage.setItem("spectrum_percent", spectrum.spectrumPercent.toString());
  localStorage.setItem("spectrum_center_hz", spectrum.centerHz.toString());
  localStorage.setItem("averaging", spectrum.averaging.toString());
  localStorage.setItem("maxHold", spectrum.maxHold.toString());
  localStorage.setItem("paused", spectrum.paused.toString());
  localStorage.setItem("decay", spectrum.decay.toString());
  localStorage.setItem("cursor_active", spectrum.cursor_active.toString());
  localStorage.setItem("preset", document.getElementById("mode").value);
  localStorage.setItem("step", document.getElementById("step").value.toString());
  const bandEl = document.getElementById("band"); if (bandEl) localStorage.setItem("band", bandEl.value);
  const bandCatEl = document.getElementById("band_category"); if (bandCatEl) localStorage.setItem("band_category", bandCatEl.value);
  const regionEl = document.getElementById("dx-region-sel"); if (regionEl) localStorage.setItem("dx_region", regionEl.value);
  const dxModeEl = document.getElementById("dx-mode-sel"); if (dxModeEl) localStorage.setItem("dx_mode", dxModeEl.value);
  localStorage.setItem("colorIndex", document.getElementById("colormap").value.toString());
  localStorage.setItem("meterIndex", document.getElementById("meter").value.toString());
  localStorage.setItem("cursor_freq", spectrum.cursor_freq.toString());
  const checkMaxEl = document.getElementById("check_max"); if (checkMaxEl) localStorage.setItem("check_max", checkMaxEl.checked.toString()); 
  const checkMinEl = document.getElementById("check_min"); if (checkMinEl) localStorage.setItem("check_min", checkMinEl.checked.toString());
  const cksbEl = document.getElementById("cksbFrequency"); if (cksbEl) localStorage.setItem("switchModesByFrequency", cksbEl.checked.toString());
  const ckonlyEl = document.getElementById("ckonlyAutoscaleButton"); if (ckonlyEl) localStorage.setItem("onlyAutoscaleByButton", ckonlyEl.checked.toString());
  localStorage.setItem("enableAnalogSMeter",enableAnalogSMeter);
  localStorage.setItem("enableBandEdges", enableBandEdges);
  var volumeControlNumber = document.getElementById("volume_control").valueAsNumber;
  //console.log("Saving volume control: ", volumeControl);
  localStorage.setItem("volume_control", volumeControlNumber);
}

function checkMaxMinChanged(){  // Save the check boxes for show max and min
  saveSettings();
}

function setDefaultSettings() {
  console.log("Setting default settings");
// ── HB9VQQ BEGIN: first-visit default = an amateur band (per port via station-config.js) ──
  const _portCfg = (typeof STATION_CONFIG !== 'undefined' && STATION_CONFIG.ports) ? STATION_CONFIG.ports[window.location.port] : null;
  const defHz = (_portCfg && _portCfg.defaultHz) || (typeof STATION_CONFIG !== 'undefined' && STATION_CONFIG.defaultHz) || 14185000;
  const defMode = (_portCfg && _portCfg.defaultMode) || (defHz < 10000000 ? 'lsb' : 'usb');
  const defZoom = (_portCfg && _portCfg.defaultZoom) || (typeof STATION_CONFIG !== 'undefined' && STATION_CONFIG.defaultZoom) || 10;
// ── HB9VQQ END ──
  spectrum.averaging = 15; // HB9VQQ: first-visit default (was 4)
  spectrum.frequency = defHz;
  frequencyHz = defHz;
  target_frequency = defHz;
  spectrum.min_db = -115;
  document.getElementById("spectrum_min").value = spectrum.min_db;
  spectrum.max_db = -35;
  document.getElementById("spectrum_max").value = spectrum.max_db;
  spectrum.wf_min_db = -115;
  spectrum.graticuleIncrement = 10;
  document.getElementById("waterfall_min").value = spectrum.wf_min_db;
  spectrum.wf_max_db = -35;
  document.getElementById("waterfall_max").value = spectrum.wf_max_db;
  spectrum.spectrumPercent = 65;
  spectrum.centerHz = defHz;
  centerHz = spectrum.centerHz;
  target_center = centerHz;
  spectrum.maxHold = true;
  document.getElementById("max_hold").checked = spectrum.maxHold;
  spectrum.paused = false;
  spectrum.decay = 1.01; // HB9VQQ: was 1, which is not in the Decay list (dropdown showed blank); 1.01 is the HTML default
  spectrum.cursor_active = false;
  document.getElementById("mode").value = defMode;
  target_preset = defMode;
  increment = 1000;
// HB9VQQ: show the matching band in the selector (options are populated before init())
  const _bcDef = document.getElementById("band_category");
  const _bDef = document.getElementById("band");
  if (_bcDef && _bDef) {
    const _cat = ['amateur', 'broadcast', 'utility'].find(c => (bandOptions[c] || []).some(o => o.freq === defHz));
    if (_cat) {
      if (_bcDef.value !== _cat) { _bcDef.value = _cat; _bcDef.dispatchEvent(new Event('change')); }
      _bDef.value = String(defHz);
    }
  }
  document.getElementById("colormap").value = 9;
  spectrum.colorIndex = 9;
  document.getElementById("meter").value = 0;
  meterType = 0;
  document.getElementById("zoom_level").value = defZoom;
  target_zoom_level = defZoom;
  window._firstVisitAutoscale = true; // HB9VQQ: autoscale once data flows (see on_ws_open)
  spectrum.cursor_freq = defHz;
  spectrum.check_max = false;
  spectrum.check_min = false;
  switchModesByFrequency = true;
  document.getElementById("cksbFrequency").checked = switchModesByFrequency;
  onlyAutoscaleByButton = false;
  document.getElementById("ckonlyAutoscaleButton").checked = false;
  enableAnalogSMeter = true; // Default to analog S-Meter on
  document.getElementById("ckAnalogSMeter").checked = enableAnalogSMeter;
  setAnalogMeterVisible(enableAnalogSMeter); // Set the visibility of the analog S-Meter based on the default setting
  enableBandEdges = false; // Default to not show band edges
  var beEl = document.getElementById('ckShowBandEdges');
  if (beEl) beEl.checked = enableBandEdges;
  const MEMORY_KEY = 'frequency_memories';
  let memories = Array(20).fill("");
  localStorage.setItem(MEMORY_KEY, JSON.stringify(memories));
  localStorage.setItem("volume_control", 1.0);
  setPlayerVolume(1.0); // set the volue using the exponential scale
  document.getElementById("volume_control").value = 1.0;
}

function loadSettings() {
  console.log(`localStorage.length = ${localStorage.length}`);
// ── HB9VQQ BEGIN: first-visit detection by saved keys, not localStorage.length ──
// Other scripts (smeter.js on DOMContentLoaded, compressor, RMNoise, resizer) write
// their own keys before init() runs, so length > 0 even on a first visit. Restoring
// then yields tune_hz=NaN and preset=null: frequency -0.001, empty mode. A visit that
// hit that bug may also have saved an invalid tune_hz or an empty preset.
  const _savedHz = parseFloat(localStorage.getItem("tune_hz"));
  const _savedPreset = localStorage.getItem("preset");
  const _savedZoom = parseInt(localStorage.getItem("zoom_level"));
  const _savedCenter = parseFloat(localStorage.getItem("spectrum_center_hz"));
  if (!isFinite(_savedHz) || _savedHz <= 0 || !_savedPreset ||
      !isFinite(_savedZoom) || !isFinite(_savedCenter) || _savedCenter <= 0) {
    return false;
  }
// ── HB9VQQ END ──
  spectrum.averaging = parseInt(localStorage.getItem("averaging"));
  spectrum.frequency = parseFloat(localStorage.getItem("tune_hz"));
  frequencyHz = parseFloat(localStorage.getItem("tune_hz"));
  target_frequency = frequencyHz;
  window._restoreFreqHz = frequencyHz;
  window._restoreCenterHz = parseFloat(localStorage.getItem("spectrum_center_hz"));
  window._restoreFreqUntil = Date.now() + 3000;
// HB9VQQ: override server-sent center for first 5 WS packets to restore saved position
  window._restoreCenterPackets = 5; // override server center for first 5 packets
  spectrum.min_db = parseFloat(localStorage.getItem("min_db")) || -120;
  document.getElementById("spectrum_min").value = spectrum.min_db;
  spectrum.max_db = parseFloat(localStorage.getItem("max_db")) || 0;
  document.getElementById("spectrum_max").value = spectrum.max_db;
  spectrum.wf_min_db = parseFloat(localStorage.getItem("wf_min_db")) || -120;
  spectrum.graticuleIncrement = parseFloat(localStorage.getItem("graticuleIncrement"));
  document.getElementById("waterfall_min").value = spectrum.wf_min_db;
  spectrum.wf_max_db = parseFloat(localStorage.getItem("wf_max_db")) || -60;
  document.getElementById("waterfall_max").value = spectrum.wf_max_db;
  spectrum.spectrumPercent = parseFloat(localStorage.getItem("spectrum_percent")) || 50;
  setTimeout(function() { if (typeof positionSpecResizer === "function") positionSpecResizer(); if (spectrum && typeof spectrum.setSpectrumPercent === "function") spectrum.setSpectrumPercent(spectrum.spectrumPercent); }, 300);
  spectrum.centerHz = parseFloat(localStorage.getItem("spectrum_center_hz"));
  centerHz = spectrum.centerHz;
  target_center = centerHz;
  spectrum.maxHold = (localStorage.getItem("maxHold") == "true");
  document.getElementById("max_hold").checked = spectrum.maxHold;
  spectrum.paused = (localStorage.getItem("paused") == "true");
  spectrum.decay = parseFloat(localStorage.getItem("decay"));
  if (!['9999', '1.001', '1.01', '1.1'].includes(String(spectrum.decay))) spectrum.decay = 1.01; // HB9VQQ: old saved 1 / NaN
  spectrum.cursor_active = (localStorage.getItem("cursor_active") == "true");
  document.getElementById("mode").value = localStorage.getItem("preset");
  const savedBandCat = localStorage.getItem("band_category");
  if (savedBandCat) {
    const bc = document.getElementById("band_category");
    if (bc) {
      bc.value = savedBandCat;
// HB9VQQ BEGIN: repopulate band dropdown on restore (fixes LW/MW missing on reload)
      const bandSel = document.getElementById("band");
      if (bandSel && typeof bandOptions !== "undefined" && bandOptions[savedBandCat]) {
        bandSel.innerHTML = "";
        const dummy = document.createElement("option");
        dummy.value = ""; dummy.textContent = "Select:";
        dummy.disabled = true; dummy.selected = true;
        bandSel.appendChild(dummy);
        bandOptions[savedBandCat].forEach(function(opt) {
          const o = document.createElement("option");
          o.value = opt.freq; o.textContent = opt.label;
          bandSel.appendChild(o);
        });
      }
// HB9VQQ END: repopulate band dropdown on restore
    }
  }
  const savedBand = localStorage.getItem("band"); if (savedBand) { const b = document.getElementById("band"); if (b) b.value = savedBand; }
  const savedRegion = localStorage.getItem("dx_region"); if (savedRegion) { const r = document.getElementById("dx-region-sel"); if (r) r.value = savedRegion; }
  const savedDxMode = localStorage.getItem("dx_mode"); if (savedDxMode) { const dm = document.getElementById("dx-mode-sel"); if (dm) dm.value = savedDxMode; } // shown by SpotModeMenu (dx-cluster.js)
  target_preset = localStorage.getItem("preset");
  increment = parseFloat(localStorage.getItem("step")) || 1000; // HB9VQQ: guard NaN when step not saved
  const c = parseInt(localStorage.getItem("colorIndex")) || 9;
  document.getElementById("colormap").value = c;
  spectrum.colorIndex = c;
  const d = parseInt(localStorage.getItem("meterIndex"));
  document.getElementById("meter").value = d;
  meterType = d;
  document.getElementById("zoom_level").value = parseInt(localStorage.getItem("zoom_level"));
  target_zoom_level = parseInt(localStorage.getItem("zoom_level"));
  spectrum.cursor_freq = parseFloat(localStorage.getItem("cursor_freq"));
  spectrum.check_max = check_max.checked = (localStorage.getItem("check_max") == "true");
  spectrum.check_min = check_min.checked = (localStorage.getItem("check_min") == "true");
  switchModesByFrequency = (localStorage.getItem("switchModesByFrequency") == "true");
  document.getElementById("cksbFrequency").checked = switchModesByFrequency;
  onlyAutoscaleByButton = (localStorage.getItem("onlyAutoscaleByButton") == "true");
  document.getElementById("ckonlyAutoscaleButton").checked = onlyAutoscaleByButton;
  enableAnalogSMeter = (localStorage.getItem("enableAnalogSMeter") == "true");
  document.getElementById("ckAnalogSMeter").checked = enableAnalogSMeter;
  setAnalogMeterVisible(enableAnalogSMeter); // Set the visibility of the analog S-Meter based on the saved setting
  // Band edges persistence: mirror analog S-meter behavior
  enableBandEdges = (localStorage.getItem("enableBandEdges") == "true");
  var beEl = document.getElementById('ckShowBandEdges');
  if (beEl) beEl.checked = enableBandEdges;
  // apply to spectrum if present
  if (typeof spectrum !== 'undefined' && spectrum) {
      spectrum.showBandEdges = enableBandEdges;
      spectrum.updateAxes();
  }
  //console.log("Loaded volume settings: ",parseFloat(localStorage.getItem("volume_control")));
  var vc = parseFloat(localStorage.getItem("volume_control"));
  document.getElementById("volume_control").value = vc;
  if (!isFinite(vc)) vc = 0.5; // ── HB9VQQ: guard NaN on first visit ──
  setPlayerVolume(vc); // set the volue using the exponential scale
  return true;
}

var rx_bytes = 0;
var last_rx_interval = Date.now();
var rx_rate = 0;
function rx(x) {
  rx_bytes += x;
  const t = Date.now();
  if ((t - last_rx_interval) > (2 * 1000)) {
    rx_rate = (rx_bytes / (t - last_rx_interval)) * 1000.0;
    rx_bytes = 0;
    last_rx_interval = t;
  }
}

// --- Band Options: must be defined before use ---
const bandOptions = {
    amateur: [
        { label: "160M", freq: 1900000 },
        { label: "80M", freq: 3715000 },
        { label: "60M", freq: 5406500 },
        { label: "40M", freq: 7150000 },
        { label: "30M", freq: 10130000 },
        { label: "20M", freq: 14185000 },
        { label: "17M", freq: 18111000 },
        { label: "15M", freq: 21300000 },
        { label: "12M", freq: 24931000 },
        { label: "10M", freq: 28500000 },
        { label: "6M",  freq: 52000000 }
    ],
    broadcast: [
        { label: "LW",   freq:  216000 },
        { label: "MW",   freq: 1000000 },
        { label: "120M", freq:2397500 },
        { label: "90M", freq: 3300000 },
        { label: "75M", freq: 3950000 },
        { label: "60M", freq: 4905000 },
        { label: "49M", freq: 6050000 },
        { label: "41M", freq: 7375000 },
        { label: "31M", freq: 9650000 },
        { label: "25M", freq: 11850000 },
        { label: "22M", freq: 13720000 },
        { label: "19M", freq: 15450000 },
        { label: "16M", freq: 17690000 },
        { label: "15M", freq: 18960000 },
        { label: "13M", freq: 21650000 },
        { label: "11M", freq: 25850000 }
    ],
    utility: [
        { label: "CHU3330", freq: 3330000 },
        { label: "CHU7850", freq: 7850000 },
        { label: "CHU14.6", freq: 14670000 },
        { label: "WWV2.5", freq: 2500000 },
        { label: "WWV5", freq: 5000000 },
        { label: "WWV10", freq: 10000000 },
        { label: "WWV15", freq: 15000000 },
        { label: "WWV20", freq: 20000000 },
        { label: "WWV25", freq: 25000000 }
    ]
};

// --- Ensure setAnalogMeterVisible is defined before use ---
function setAnalogMeterVisible(visible) {
    //console.log(`Setting analog S-Meter visibility to: ${visible}`);
    const analogBox = document.getElementById("smeter-float");
    if (analogBox) {
        analogBox.style.display = visible ? "block" : "none";
    }
    // Also hide the canvas directly for safety (legacy)
    const meter = document.getElementById("sMeter");
    if (meter) {
        meter.style.display = visible ? "" : "none";
    }
    // Adjust the top table's margin-left based on S meter visibility
    const topTableDiv = document.querySelector('div[style*="justify-content: center"][style*="margin-top: 10px"]');
    if (topTableDiv) {
        if (visible) {
            topTableDiv.style.marginLeft = "0px"; //"-164px";
        } else {
            topTableDiv.style.marginLeft = "0px";
        }
    }
    enableAnalogSMeter = visible; // Update the global variable
    saveSettings();
}

// Ensure a global setShowBandEdges exists so inline onchange handlers won't fail
function setShowBandEdges(checked) {
  try {
    window.enableBandEdges = !!checked;
  } catch (e) {}
  try {
    enableBandEdges = !!checked;
  } catch (e) {}
  try {
    if (typeof spectrum !== 'undefined' && spectrum) {
      spectrum.showBandEdges = !!checked;
      spectrum.updateAxes();
      if (spectrum.bin_copy) spectrum.drawSpectrumWaterfall(spectrum.bin_copy, false);
    }
  } catch (e) {}
  try { localStorage.setItem('enableBandEdges', checked ? 'true' : 'false'); } catch (e) {}
  try { if (typeof saveSettings === 'function') saveSettings(); } catch (e) {}
}

// --- Frequency Memories logic: must be defined before use ---
(function() {
    const MEMORY_KEY = 'frequency_memories';
    // Each memory is now an object: { freq: string, desc: string, mode: string }
    let memories = Array(50).fill(null).map(() => ({ freq: '', desc: '', mode: '' }));

    function loadMemories() {
        const saved = localStorage.getItem(MEMORY_KEY);
        if (saved) {
            try {
                const arr = JSON.parse(saved);
                // Backward compatibility: upgrade from string array to object array
                if (Array.isArray(arr) && arr.length === 50) {
                    if (typeof arr[0] === 'string') {
                        memories = arr.map(f => ({ freq: f, desc: '', mode: '' }));
                    } else {
                        memories = arr.map(m => ({
                            freq: m.freq || '',
                            desc: m.desc || '',
                            mode: m.mode || ''
                        }));
                    }
                }
            } catch (e) {
                memories = Array(50).fill(null).map(() => ({ freq: '', desc: '', mode: '' }));
            }
        } else {
            memories = Array(50).fill(null).map(() => ({ freq: '', desc: '', mode: '' }));
        }
        window.memories = memories;
    }

    function saveMemories() {
        localStorage.setItem(MEMORY_KEY, JSON.stringify(memories));
        window.memories = memories;
    }

    function updateDropdownLabels() {
        const sel = document.getElementById('memory_select');
        if (!sel) return;
        if (sel.options.length !== 50) {
            sel.innerHTML = '';
            for (let i = 0; i < 50; i++) {
                const opt = document.createElement('option');
                opt.value = i;
                opt.textContent = `${i+1}: ---`;
                sel.appendChild(opt);
            }
        }
        // Determine the max width for frequency (e.g., 13 chars for extra padding)
        const PAD_WIDTH = 28;
        for (let i = 0; i < 50; i++) {
            const m = memories[i];
            let freqStr = m.freq ? m.freq : '---';
            // Pad freqStr with non-breaking spaces to PAD_WIDTH
            let padLen = Math.max(0, PAD_WIDTH - freqStr.length);
            let paddedFreq = freqStr + '\u00A0'.repeat(padLen);
            let label = m.freq ? `${i+1}: ${paddedFreq}` : `${i+1}: ---`;
            if (m.desc) label += ` (${m.desc})`;
            sel.options[i].text = label;
            sel.options[i].value = i; // Ensure value is always the index
        }
    }

    // Expose for import/export and UI
    window.memories = memories;
    window.loadMemories = loadMemories;
    window.saveMemories = saveMemories;
    window.updateDropdownLabels = updateDropdownLabels;
})();


// Event handlers for new Spectrum Options Dialog box



function initializeDialogEventListeners() {
  const optionsButton = document.getElementById('OptionsButton'); // The launch button
  const optionsDialog = document.getElementById('optionsDialog'); // The dialog box
  const dialogOverlay = document.getElementById('dialogOverlay'); // The overlay
  const closeButton = document.getElementById('closeXButton'); // The X close button

  // Ensure the elements exist before attaching event listeners
  if (!optionsButton || !optionsDialog || !dialogOverlay || !closeButton) {
    console.error('One or more elements are missing. Ensure optionsDialog.html is loaded correctly.');
    return;
  }

  // Open the options dialog
  optionsButton.addEventListener('click', function () {
    // Get the position of the launch button
    const buttonRect = optionsButton.getBoundingClientRect();

    // Position the dialog just above the launch button
    optionsDialog.style.position = 'fixed';
    optionsDialog.style.transform = 'none';
    optionsDialog.style.left = `${Math.max(10, Math.min(buttonRect.left, window.innerWidth - optionsDialog.offsetWidth - 10))}px`;
    if (buttonRect.top > 300) {
      optionsDialog.style.top = 'auto';
      optionsDialog.style.bottom = `${window.innerHeight - buttonRect.top + 10}px`;
      optionsDialog.style.maxHeight = `${buttonRect.top - 20}px`;
    } else { // no room above the button
      optionsDialog.style.top = '10px';
      optionsDialog.style.bottom = 'auto';
      optionsDialog.style.maxHeight = 'calc(100vh - 20px)';
    }

    // Show the dialog
    optionsDialog.classList.add('open');
    dialogOverlay.classList.add('open');
    
    // Setup the overlay buttons when the dialog is opened
    if (typeof spectrum !== 'undefined' && spectrum && typeof spectrum.setupOverlayButtons === 'function') {
      //console.log('Dialog opened, setting up overlay buttons');
      setTimeout(function() {
        spectrum.setupOverlayButtons();
      }, 50); // Small delay to ensure dialog is fully visible
    } else {
      console.warn('Spectrum not available when opening dialog');
    }
  });

  // Attach the event handler to the close button
  closeButton.addEventListener('click', function () {
    optionsDialog.classList.remove('open');
    dialogOverlay.classList.remove('open');
  });

  // Add event listeners to the checkboxes
  document.getElementById('cksbFrequency').addEventListener('change', function () {
    switchModesByFrequency = this.checked;
    saveSettings();
  });

  document.getElementById('ckonlyAutoscaleButton').addEventListener('change', function () {
    onlyAutoscaleByButton = this.checked;
    saveSettings();
  });

  // Make the dialog box draggable
  makeDialogDraggable(optionsDialog);
}

function makeDialogDraggable(dialog) {
  let isDragging = false;
  let offsetX, offsetY;

  dialog.addEventListener('mousedown', function (e) {
    // Drag by the title bar only, not by the controls
    if (!e.target.closest('.o-head') || e.target.closest('button')) {
      return;
    }
    e.preventDefault(); // no text selection while dragging

    isDragging = true;
    offsetX = e.pageX - dialog.getBoundingClientRect().left - window.scrollX;
    offsetY = e.pageY - dialog.getBoundingClientRect().top - window.scrollY;
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  });

  function onMouseMove(e) {
    if (isDragging) {
      dialog.style.left = `${e.pageX - offsetX}px`;
      dialog.style.top = `${e.pageY - offsetY}px`;
      dialog.style.bottom = 'auto'; // else the dialog is stretched between top and bottom
    }
  }

  function onMouseUp() {
    isDragging = false;
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);
  }
}

function setPlayerVolume(value) {
    // Map slider value [0,1] to gain [0,3] using a perceptual (log-like) curve
    // Use exponent for perceptual mapping (2.5 is a good start)
    const minGain = 0;
    const maxGain = 4;  // 4 is about the maximum gain that prevents clipping during recording on an SSB signal
    const exponent = 2.5;
    const slider = parseFloat(value);
    const gain = minGain + (maxGain - minGain) * Math.pow(slider, exponent);
    player.volume(gain);
    //console.log(`Volume set to: ${gain} (slider: ${slider})`);
  } 

  function setPanner(value) {
    if (typeof player !== 'undefined' && typeof player.pan === 'function') {
        player.pan(parseFloat(value)); // Update the panner value
    } else {
        console.error('Player or pan function is not defined.');
    }
}

let isRecording = false;
function toggleAudioRecording() {
    if (!player) {
        console.error("Player object is not initialized.");
        return;
    }

    // Check if the audio is currently stopped
    const audioButton = document.getElementById("audio_button");
    if (audioButton && audioButton.value === "START") {
      console.error("Cannot start recording because audio is not running.");
      alert("Please start the audio before recording.");
      return;
    }

    if (isRecording) {
      const currentFrequency = frequencyHz / 1000.0; // Convert frequency to kHz
      const currentMode = document.getElementById('mode').value; // Get the current mode
      player.stopRecording(currentFrequency, currentMode); // Pass frequency and mode
      document.getElementById('toggleRecording').innerText = '⏺ Record'; document.getElementById('toggleRecording').classList.remove('recording');
  } else {
      player.startRecording();
      document.getElementById('toggleRecording').innerText = '⏹ Stop Recording'; document.getElementById('toggleRecording').classList.add('recording');
  }

    isRecording = !isRecording;
}

function getZoomTableSize() {
    return new Promise((resolve, reject) => {
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            reject("WebSocket is not open");
            return;
        }

        // Send the command to get the zoom table size
        ws.send("Z:SIZE");

        // Temporary event listener for the ZSIZE response
        function handleZoomTableSize(event) {
            if (typeof event.data === "string" && event.data.startsWith("ZSIZE:")) {
                const size = parseInt(event.data.split(":")[1], 10);
                ws.removeEventListener("message", handleZoomTableSize); // Remove the listener after handling
                resolve(size);
            }
        }

        // Add the temporary event listener
        ws.addEventListener("message", handleZoomTableSize);

        // Handle errors
        ws.addEventListener("error", function (error) {
            ws.removeEventListener("message", handleZoomTableSize); // Clean up the listener
            reject("WebSocket error: " + error);
        }, { once: true });
    });
}

async function fetchZoomTableSize() {
    try {
        const size = await getZoomTableSize(); // Fetch the zoom table size
        zoomTableSize = size; // Store it in the global variable
        //console.log("Zoom table size fetched and stored:", zoomTableSize);

        // Update the max attribute of the zoom_level range control
        const zoomLevelControl = document.getElementById("zoom_level");
        if (zoomLevelControl) {
            zoomLevelControl.max = zoomTableSize - 1; // Set max to table size - 1
        }

        return size; // Return the size for further use if needed
    } catch (error) {
        console.error("Error fetching zoom table size:", error);
        return null; // Return null if there was an error
    }
}

// --- Zoom Table: Expose to global scope ---
// Example: window.zoomTable = [ { index: 0, value: 0, label: 'Zoom 0' }, ... ]
// If already present, skip this block. Otherwise, define it here or fetch from DOM/JS.
// --- Hardcoded zoom table to match ka9q-web.c ---
// This must be available before overlays or zoom logic is used
window.zoomTable = [
  { bin_width: 40000, bin_count: 1620 },
  { bin_width: 20000, bin_count: 1620 },
  { bin_width: 16000, bin_count: 1620 },
  { bin_width: 8000, bin_count: 1620 },
  { bin_width: 4000, bin_count: 1620 },
  { bin_width: 2000, bin_count: 1620 },
  { bin_width: 1000, bin_count: 1620 },
  { bin_width: 800, bin_count: 1620 },
  { bin_width: 400, bin_count: 1620 },
  { bin_width: 200, bin_count: 1620 },
  { bin_width: 120, bin_count: 1620 },
  { bin_width: 80, bin_count: 1620 },
  { bin_width: 40, bin_count: 1620 },
  { bin_width: 20, bin_count: 1620 },
  { bin_width: 10, bin_count: 1620 },
  { bin_width: 5, bin_count: 1620 },
  { bin_width: 2, bin_count: 1620 },
  { bin_width: 1, bin_count: 1620 }
];

function setSkipWaterfallLines(val) {
  val = Math.max(0, Math.min(3, parseInt(val, 10) || 0));
  window.skipWaterfallLines = val;
}

function isFirefox() {
    return navigator.userAgent.toLowerCase().indexOf('firefox') > -1;
}

function isChrome() {
    // Exclude Edge and Opera, which also use Chromium
    return /chrome/i.test(navigator.userAgent) && !/edg/i.test(navigator.userAgent) && !/opr/i.test(navigator.userAgent);
}

// Firefox method: works as you described
function enableBandSelectAlwaysCallsSetBand_Firefox() {
    const bandSelect = document.getElementById('band');
    if (!bandSelect) return;

    bandSelect.addEventListener('mousedown', function (e) {
        if (e.target.tagName === 'OPTION' && e.target.value === bandSelect.value) {
            setTimeout(() => setBand(bandSelect.value), 0);
        }
    });
}

// Chrome/Chromium method: best possible workaround
function enableBandSelectAlwaysCallsSetBand_Chrome() {
    const bandSelect = document.getElementById('band');
    if (!bandSelect) return;

    let lastValue = bandSelect.value;

    // Record the value when the dropdown is opened
    bandSelect.addEventListener('mousedown', function () {
        lastValue = bandSelect.value;
    });

    // On change, update lastValue (normal selection)
    bandSelect.addEventListener('change', function () {
        lastValue = bandSelect.value;
        // setBand is already called by the onchange attribute in HTML
    });

    // When dropdown closes, if value didn't change, call setBand
    bandSelect.addEventListener('blur', function () {
        if (bandSelect.value === lastValue) {
            setBand(bandSelect.value);
        }
    });
}

// Main selector
function enableBandSelectAlwaysCallsSetBand() {
    if (isFirefox()) {
        enableBandSelectAlwaysCallsSetBand_Firefox();
    } 
    /* else {
        enableBandSelectAlwaysCallsSetBand_Chrome();
    }
*/
}

// --- Unified Initialization ---
window.addEventListener('DOMContentLoaded', function() {
    // Move the original OptionsButton DOMContentLoaded handler here, before dialogPlaceholder fetch for order preservation
    var optionsButton = document.getElementById('OptionsButton');
    if (optionsButton) {
        optionsButton.addEventListener('click', function() {
            var dialog = document.getElementById('optionsDialog');
            if (dialog) dialog.classList.add('open');
            var overlay = document.getElementById('dialogOverlay');
            if (overlay) overlay.classList.add('open');
        });
    }

    // Defensive: check for dialogPlaceholder
    var dialogPlaceholder = document.getElementById('dialogPlaceholder');
    if (!dialogPlaceholder) {
        console.error('dialogPlaceholder element missing in HTML.');
        return;
    }
    // Load the dialog box content from optionsDialog.html
    fetch('optionsDialog.html')
        .then(response => response.text())
        .then(data => {
            dialogPlaceholder.innerHTML = data;
            
            // Setup the overlay buttons if spectrum exists
            if (spectrum && typeof spectrum.setupOverlayButtons === 'function') {
                spectrum.setupOverlayButtons();
            }

            // Defensive: check for required dialog elements
            var closeXButton = document.getElementById('closeXButton');
            var optionsDialog = document.getElementById('optionsDialog');
            var dialogOverlay = document.getElementById('dialogOverlay');
            if (closeXButton && optionsDialog && dialogOverlay) {
                closeXButton.onclick = function() {
                    optionsDialog.classList.remove('open');
                    dialogOverlay.classList.remove('open');
                };
            } else {
                console.error('Dialog elements missing after loading optionsDialog.html');
            }

            // Initialize dialog event listeners
            if (typeof initializeDialogEventListeners === "function") {
                initializeDialogEventListeners();
            }
            // Now that all DOM is loaded, call init()
            if (typeof init === "function") {
                init();
            }
            // --- Memories UI Setup ---
            // Defensive: check for required memory elements
            var sel = document.getElementById('memory_select');
            var descBox = document.getElementById('memory_desc');
            var saveBtn = document.getElementById('save_memory');
            var recallBtn = document.getElementById('recall_memory');
            var deleteBtn = document.getElementById('delete_memory');
            var exportBtn = document.getElementById('export_memories');
            var importBtn = document.getElementById('import_memories_btn');
            var importInput = document.getElementById('import_memories');
            if (!sel || !descBox || !saveBtn || !recallBtn || !deleteBtn || !exportBtn || !importBtn || !importInput) {
                console.error('One or more memory UI elements are missing in HTML.');
                return;
            }
            window.loadMemories();
            window.updateDropdownLabels();
            sel.onchange = function() { window.loadMemories(); window.updateDropdownLabels(); descBox.value = window.memories[parseInt(sel.value, 10)].desc || ''; };
            descBox.oninput = function() {
                window.loadMemories();
                var idx = parseInt(sel.value, 10);
                if (!window.memories[idx]) window.memories[idx] = { freq: '', desc: '', mode: '' };
                window.memories[idx].desc = descBox.value.slice(0, 20);
                window.saveMemories();
                // Do NOT updateDropdownLabels here; only update on save
            };
            saveBtn.onclick = function() {
                window.loadMemories();
                var idx = parseInt(sel.value, 10);
                var freq = document.getElementById('freq').value.trim();
                var desc = descBox.value.trim().slice(0, 20);
                var mode = document.getElementById('mode').value;
                if (freq) {
                    window.memories[idx] = { freq, desc, mode };
                    window.saveMemories();
                    window.updateDropdownLabels();
                }
            };
            recallBtn.onclick = function() {
                window.loadMemories();
                var idx = parseInt(sel.value, 10);
                var m = window.memories[idx];
                if (m && m.freq) {
                    document.getElementById('freq').value = m.freq;
                    descBox.value = m.desc || '';
                    setFrequencyW(false);
                    if (m.mode) {
                        document.getElementById('mode').value = m.mode;
                        setMode(m.mode);
                    }
                } else {
                    descBox.value = '';
                }
            };
            deleteBtn.onclick = function() {
                window.loadMemories();
                var idx = parseInt(sel.value, 10);
                window.memories[idx] = { freq: '', desc: '', mode: '' };
                window.saveMemories();
                window.updateDropdownLabels();
                descBox.value = '';
            };
            exportBtn.onclick = function() {
                window.loadMemories();
                var data = JSON.stringify(window.memories, null, 2);
                var blob = new Blob([data], { type: 'application/json' });
                var url = URL.createObjectURL(blob);

                // Use only the IP address (no port) in the filename
                var serverIP = window.location.hostname.replace(/:/g, '_');
                               var filename = `channel_memories_${serverIP}.json`;

                var a = document.createElement('a');
                a.href = url;
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                setTimeout(() => {
                    document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                }, 100);
            };
            importBtn.onclick = function() { importInput.click(); };
            importInput.onchange = function(e) {
                var file = e.target.files[0];
                if (!file) return;
                var reader = new FileReader();
                reader.onload = function(evt) {
                                                                                                                                
                    try {
                        var arr = JSON.parse(evt.target.result);
                        if (Array.isArray(arr) && arr.length === 50) {
                            var newMemories;
                            if (typeof arr[0] === 'string') {
                                newMemories = arr.map(f => ({ freq: f, desc: '', mode: '' }));
                            } else {
                                newMemories = arr.map(m => ({ freq: m.freq || '', desc: m.desc || '', mode: m.mode || '' }));
                            }
                            for (let i = 0; i < 50; i++) {
                                window.memories[i] = newMemories[i];
                            }
                            window.saveMemories();
                            window.updateDropdownLabels();
                            var idx = parseInt(sel.value, 10);
                            var m = window.memories[idx];
                            descBox.value = m && m.desc ? m.desc : '';
                        } else {
                            alert('Invalid channel memories file.');
                        }
                    } catch (e) {
                        alert('Failed to import channel memories: ' + e.message);
                    }
                };
                reader.readAsText(file);
            };
            // Initialize desc box for first memory
            descBox.value = window.memories[parseInt(sel.value, 10)].desc || '';
            // --- END OF ALL INITIALIZATION ---
            settingsReady = true; // Allow saveSettings() from now on
        })
        .catch(error => {
            console.error('Error loading optionsDialog.html:', error);
        });

    // --- Band Selectors ---
    const bandCategory = document.getElementById('band_category');
    const band = document.getElementById('band');
    if (bandCategory && band) {
        bandCategory.addEventListener('change', function() {
            band.innerHTML = '';
            const dummy = document.createElement('option');
            dummy.value = '';
            dummy.textContent = 'Select:';
            dummy.disabled = true;
            dummy.selected = true;
            band.appendChild(dummy);
            const opts = bandOptions[this.value] || [];
            opts.forEach(opt => {
                const o = document.createElement('option');
                o.value = opt.freq;
                o.textContent = opt.label;
                band.appendChild(o);
            });
        });
        band.addEventListener('change', function() {
// HB9VQQ: user changed band — cancel frequency restore immediately
            window._restoreCenterPackets = 0;
            window._restoreFreqHz = null;
            if (this.value) setBand(this.value);
        });
        bandCategory.dispatchEvent(new Event('change'));
    }
});

// Overlay trace functionality has been moved to spectrum.js
function resetSettings() {
  // Clear all local storage for this origin
  localStorage.clear();
  // Reload the current page (preserves URL, reloads from server)
  window.location.reload();
}

let csvMinuteTimer = null;

function handleWriteInfoClickMinimal() {
    const minuteInput = document.getElementById('csvMinuteInput');
    const writeInfoBtn = document.getElementById('csv_out');
    let minutes = parseInt(minuteInput.value, 10) || 0;
    if (minutes > 0) {
        if (csvMinuteTimer) clearInterval(csvMinuteTimer);
        dumpCSV();
        csvMinuteTimer = setInterval(dumpCSV, minutes * 60 * 1000);
        if (writeInfoBtn) {
            writeInfoBtn.textContent = 'Write Info!';
            writeInfoBtn.title = 'Write Info is periodically being written, enter 0 and press again to stop';
        }
        alert(`Write Info timer started: exporting every ${minutes} minute(s).`);
    } else {
        if (csvMinuteTimer) {
            clearInterval(csvMinuteTimer);
            csvMinuteTimer = null;
            dumpCSV();
            if (writeInfoBtn) {
                writeInfoBtn.textContent = 'Write Info';
                writeInfoBtn.title = 'Write Info and/or start/stop periodic info export';
            }
            alert('Write Info timer stopped. One last export completed.');
        } else {
            dumpCSV();
            if (writeInfoBtn) {
                writeInfoBtn.textContent = 'Write Info';
                writeInfoBtn.title = 'Write Info and/or start/stop periodic info export';
            }
            alert('Exporting info file one time.');
        }
    }
}

// Patch event handler setup after dialog load
const origInitDialogEvents = window.initializeDialogEventListeners;
window.initializeDialogEventListeners = function() {
    if (typeof origInitDialogEvents === 'function') origInitDialogEvents();
    const btn = document.getElementById('csv_out');
    if (btn) btn.onclick = handleWriteInfoClickMinimal;
};

// --- Periodic WWV Solar Data Fetch ---
function fetchAndDisplayWWVSolarData() {
    fetch('https://services.swpc.noaa.gov/text/wwv.txt')
        .then(response => response.text())
        .then(text => {
            // Parse Solar Flux
            const fluxMatch = text.match(/Solar flux (\d+)/);
            const aMatch = text.match(/A-index (\d+)/);
            // K-index can be a float, e.g. "K-index at 1200 UTC on 11 July was 4.33"
            const kMatch = text.match(/K-index.*?was ([\d.]+)/);
            // Issued time
            const issuedMatch = text.match(/:Issued:\s*([^\n]+)/);
            let flux = fluxMatch ? fluxMatch[1] : 'N/A';
            let a = aMatch ? aMatch[1] : 'N/A';
            let k = kMatch ? kMatch[1] : 'N/A';
            let issued = issuedMatch ? issuedMatch[1].trim() : '';
            const result = `WWV Flux=${flux}, A=${a}, K=${k}${issued ? " (" + issued + ")" : ""}`;
            const wwvElem = document.getElementById('wwv_solar');
            if (wwvElem) wwvElem.textContent = result;
        })
        .catch(() => {
            const wwvElem = document.getElementById('wwv_solar');
            if (wwvElem) wwvElem.textContent = 'WWV Flux=N/A, A=N/A, K=N/A';
        });
}

// Initial fetch and then every hour, after DOM is ready
window.addEventListener('DOMContentLoaded', function() {
    fetchAndDisplayWWVSolarData();
    setInterval(fetchAndDisplayWWVSolarData, 60 * 60 * 1000);
});