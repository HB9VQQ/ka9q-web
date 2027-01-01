function PCMPlayer(option) {
    this.init(option);
}

PCMPlayer.prototype.init = function(option) {
    var defaults = {
        encoding: '16bitInt',
        channels: 1,
        sampleRate: 48000,
        flushingTime: 500
    };
    this.option = Object.assign({}, defaults, option);
    this.samples = new Float32Array();
    this.flush = this.flush.bind(this);
    this._destroyed = false;                              // [HB9VQQ] race-condition guard
    this.interval = setInterval(this.flush, this.option.flushingTime);
    this.maxValue = this.getMaxValue();
    this.typedArray = this.getTypedArray();
    this.createContext();
};

PCMPlayer.prototype.getMaxValue = function () {
    var encodings = {
        '8bitInt': 128,
        '16bitInt': 32768,
        '32bitInt': 2147483648,
        '32bitFloat': 1
    }

    return encodings[this.option.encoding] ? encodings[this.option.encoding] : encodings['16bitInt'];
};

PCMPlayer.prototype.getTypedArray = function () {
    var typedArrays = {
        '8bitInt': Int8Array,
        '16bitInt': Int16Array,
        '32bitInt': Int32Array,
        '32bitFloat': Float32Array
    }

    return typedArrays[this.option.encoding] ? typedArrays[this.option.encoding] : typedArrays['16bitInt'];
};

PCMPlayer.prototype.createContext = function() {
    this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();

    // context needs to be resumed on iOS and Safari (or it will stay in "suspended" state)
    this.audioCtx.resume();

    this.gainNode = this.audioCtx.createGain();
    this.gainNode.gain.value = 1;

    // [HB9VQQ] Phase 4b: expose AudioContext + gainNode globally so rmnoise.js can
    // load the AudioWorklet.
    window.rmNoiseAudioCtx = this.audioCtx;
    window.rmNoiseGainNode = this.gainNode;
    window._pcmPlayer = this;  // [HB9VQQ] exposed for toggleCompressor()

    // [HB9VQQ] Phase 4b: if RMNoise is already enabled (reconnect after mode change),
    // initialise or reconnect the worklet to the new context/gainNode now.
    if (window.rmNoiseBridge && window.rmNoise_ensureWorklet) {
        // A worklet node belongs to the AudioContext it was created in. After a
        // mode change the old context is closed, so drop the stale node and let
        // a new one load in this context (otherwise audio stays silent).
        var _wn = window.rmNoiseBridge.workletNode;
        if (_wn && _wn.context !== this.audioCtx) {
            try { _wn.disconnect(); } catch (_wde) {}
            window.rmNoiseBridge.workletNode = null;
            window.rmNoiseBridge.workletLoading = false;
            _wn = null;
        }
        if (_wn) {
            try { _wn.connect(this.gainNode); } catch (_wce) {}
        } else if (window.rmNoiseBridge.enabled) {
            window.rmNoise_ensureWorklet(this.audioCtx);
        }
    }

    // [HB9VQQ] StereoPannerNode: gainNode → _pannerNode → compressorNode → destination
    this._pannerNode = this.audioCtx.createStereoPanner();
    this._pannerNode.pan.value = 0;

    // [HB9VQQ] DynamicsCompressorNode — off by default, inserted after panner
    this._compressorNode = this.audioCtx.createDynamicsCompressor();
    this._compressorNode.threshold.value = -24;
    this._compressorNode.knee.value      = 10;
    this._compressorNode.ratio.value     = 4;
    this._compressorNode.attack.value    = 0.005;
    this._compressorNode.release.value   = 0.25;
    this._compressorEnabled = false;

    // [HB9VQQ] Level correction for one sideband, see samSideMakeup()
    this._makeupNode = this.audioCtx.createGain();
    this.gainNode.connect(this._makeupNode);

    // Default chain: gainNode → makeup → panner → destination (compressor bypassed)
    this._makeupNode.connect(this._pannerNode);
    this._pannerNode.connect(this.audioCtx.destination);

    // Restore compressor state from localStorage
    if (localStorage.getItem('compressorEnabled') === '1' && !DigitalTune.active) {
        this._enableCompressor();
    }

    // [HB9VQQ] Voice filters, see _routeFilters(): notch off, equalizer on by default
    this._notch = null;
    this._eq = null;
    if (localStorage.getItem('autoNotchEnabled') === '1') this._enableAutoNotch();
    if (localStorage.getItem('autoEqEnabled') !== '0') this._enableAutoEq();

    this.startTime = this.audioCtx.currentTime;
};

// [HB9VQQ] Enable compressor: gainNode → panner → compressor → destination
PCMPlayer.prototype._enableCompressor = function() {
    try { this._pannerNode.disconnect(this.audioCtx.destination); } catch(e) {}
    try { this._pannerNode.connect(this._compressorNode); } catch(e) {}
    try { this._compressorNode.connect(this.audioCtx.destination); } catch(e) {}
    this._compressorEnabled = true;
};

// [HB9VQQ] Disable compressor: gainNode → panner → destination
PCMPlayer.prototype._disableCompressor = function() {
    try { this._pannerNode.disconnect(this._compressorNode); } catch(e) {}
    try { this._compressorNode.disconnect(this.audioCtx.destination); } catch(e) {}
    try { this._pannerNode.connect(this.audioCtx.destination); } catch(e) {}
    this._compressorEnabled = false;
};

// [HB9VQQ] Not used on a digital frequency (digital-tune.js); the saved choice stays
PCMPlayer.prototype.updateCompressor = function() {
    if (this._destroyed) return;
    const on = localStorage.getItem('compressorEnabled') === '1' && !DigitalTune.active;
    if (on === this._compressorEnabled) return;
    if (on) this._enableCompressor(); else this._disableCompressor();
};

// [HB9VQQ] Toggle compressor on/off
PCMPlayer.prototype.setCompressor = function(enabled) {
    if (this._destroyed) return;
    if (enabled) {
        this._enableCompressor();
    } else {
        this._disableCompressor();
    }
    localStorage.setItem('compressorEnabled', enabled ? '1' : '0');
};

// [HB9VQQ] Connect the active voice filters: gainNode → makeup → AutoNotch → AutoEQ → panner
PCMPlayer.prototype._routeFilters = function() {
    var node = this._makeupNode;
    node.disconnect();
    [this._notch, this._eq].forEach(function(fx) {
        if (!fx) return;
        node.connect(fx.input);
        node = fx.output;
        node.disconnect();
    });
    node.connect(this._pannerNode);
};

// [HB9VQQ] Level correction (factor), faded in without a click
PCMPlayer.prototype.setMakeup = function(gain) {
    if (this._destroyed || this._makeup === gain) return;
    this._makeup = gain;
    this._makeupNode.gain.setTargetAtTime(gain, this.audioCtx.currentTime, 0.1);
};

PCMPlayer.prototype._enableAutoEq = function() {
    if (this._eq || !window.AutoEQ || this.option.channels !== 1) return;
    this._eq = new AutoEQ(this.audioCtx);
    this._eq.setTone(localStorage.getItem('autoEqTone'));
    this._routeFilters();
    this._eq.start();
};

PCMPlayer.prototype._disableAutoEq = function() {
    if (!this._eq) return;
    this._eq.stop();
    this._eq.output.disconnect();
    this._eq = null;
    this._routeFilters();
};

PCMPlayer.prototype._enableAutoNotch = function() {
    if (this._notch || !window.AutoNotch || this.option.channels !== 1) return;
    this._notch = new AutoNotch(this.audioCtx);
    this._routeFilters();
    this._notch.start();
};

PCMPlayer.prototype._disableAutoNotch = function() {
    if (!this._notch) return;
    this._notch.stop();
    this._notch.output.disconnect();
    this._notch = null;
    this._routeFilters();
};

// [HB9VQQ] Toggle automatic notch on/off
PCMPlayer.prototype.setAutoNotch = function(enabled) {
    if (this._destroyed) return;
    if (enabled) this._enableAutoNotch(); else this._disableAutoNotch();
    localStorage.setItem('autoNotchEnabled', enabled ? '1' : '0');
};

// [HB9VQQ] Toggle automatic equalizer on/off
PCMPlayer.prototype.setAutoEq = function(enabled) {
    if (this._destroyed) return;
    if (enabled) this._enableAutoEq(); else this._disableAutoEq();
    localStorage.setItem('autoEqEnabled', enabled ? '1' : '0');
};

// [HB9VQQ] Tone of the automatic equalizer: negative = darker, positive = brighter
PCMPlayer.prototype.setAutoEqTone = function(dB) {
    if (this._eq) this._eq.setTone(dB);
    localStorage.setItem('autoEqTone', dB);
};

PCMPlayer.prototype.resume = function() {
    this.audioCtx.resume();
}

PCMPlayer.prototype.isTypedArray = function(data) {
    return (data.byteLength && data.buffer && data.buffer.constructor == ArrayBuffer);
};

PCMPlayer.prototype.feed = function(data) {
    if (this._destroyed) return;       // late packet after destroy(): samples is null
    if (!this.isTypedArray(data)) {
        console.log("feed: not typed array");
        return;
    }
    var fdata = this.getFormatedValue(data);
    var tmp = new Float32Array(this.samples.length + fdata.length);
    tmp.set(this.samples, 0);
    tmp.set(fdata, this.samples.length);
    this.samples = tmp;
    this.audioCtx.resume();
};

PCMPlayer.prototype.getFormatedValue = function(data) {
    var ndata = new this.typedArray(data.buffer),
        float32 = new Float32Array(ndata.length),
        i;
    for (i = 0; i < ndata.length; i++) {
        float32[i] = ndata[i] / this.maxValue;
    }
    return float32;
};

PCMPlayer.prototype.volume = function(volume) {
    this.gainNode.gain.value = volume;
};

// [HB9VQQ] Stereo pan: -1.0 = full left, 0 = centre, +1.0 = full right
PCMPlayer.prototype.pan = function(value) {
    if (this._pannerNode) {
        this._pannerNode.pan.value = Math.max(-1, Math.min(1, value));
    }
};

// [HB9VQQ] Start recording post-gain/post-pan audio to a WebM file.
PCMPlayer.prototype.startRecording = function() {
    if (this._mediaRecorder) return;
    if (!this._pannerNode) return;

    var dest = this.audioCtx.createMediaStreamDestination();
    this._pannerNode.connect(dest);
    this._recordingDest = dest;
    this._recordingChunks = [];

    var self = this;
    this._mediaRecorder = new MediaRecorder(dest.stream);

    this._mediaRecorder.ondataavailable = function(e) {
        if (e.data && e.data.size > 0) {
            self._recordingChunks.push(e.data);
        }
    };

    this._mediaRecorder.onstop = function() {
        if (self._recordingDest) {
            try { self._pannerNode.disconnect(self._recordingDest); } catch (ignore) {}
        }
        var blob = new Blob(self._recordingChunks, { type: 'audio/webm' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'ka9q-recording-' +
            new Date().toISOString().replace(/:/g, '-').replace(/\..+/, '') + '.webm';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        // Revoking right away can cancel the download in Firefox
        setTimeout(function() { URL.revokeObjectURL(url); }, 10000);

        self._recordingChunks = null;
        self._recordingDest   = null;
        self._mediaRecorder   = null;
    };

    this._mediaRecorder.start();
};

// [HB9VQQ] Stop an active recording and trigger download.
PCMPlayer.prototype.stopRecording = function() {
    if (this._mediaRecorder && this._mediaRecorder.state !== 'inactive') {
        this._mediaRecorder.stop();
    }
};

PCMPlayer.prototype.destroy = function() {
    this._destroyed = true;
    if (window._pcmPlayer === this) window._pcmPlayer = null;  // [HB9VQQ] clear stale ref

    if (this._mediaRecorder && this._mediaRecorder.state !== 'inactive') {
        try { this._mediaRecorder.stop(); } catch (ignore) {}
    }

    if (this.interval) {
        clearInterval(this.interval);
        this.interval = null;
    }
    if (this._notch) { this._notch.stop(); this._notch = null; }
    if (this._eq) { this._eq.stop(); this._eq = null; }
    this.samples = null;
    this.audioCtx.close();
    this.audioCtx = null;
};

PCMPlayer.prototype.flush = function() {
    if (this._destroyed) return;       // [HB9VQQ] guard: interval may fire after destroy()
    // [HB9VQQ] Audio is on by default, but until the visitor interacts the browser keeps
    // the context suspended and currentTime stands still. Scheduling buffers then would
    // queue up minutes of delay that play once it resumes: drop them instead.
    if (this.audioCtx.state !== 'running') {
        this.samples = new Float32Array();
        this.startTime = this.audioCtx.currentTime;
        return;
    }
    // ── HB9VQQ BEGIN: rmnoise hook ──
    if (window.rmNoiseBridge && window.rmNoiseBridge.enabled && this.option.channels === 1
            && !window.rmNoiseBridge.bypass) {
        if (window.rmNoiseBridge.workletNode) {
            // null = RMNoise not connected (e.g. its server dropped us): keep the
            // original audio instead of muting it while the worklet has nothing.
            if (window.rmNoise_process(this.samples, this.option.sampleRate) !== null) {
                this.samples = new Float32Array(this.samples.length);
            }
        } else {
            var _rmResult = window.rmNoise_process(this.samples, this.option.sampleRate);
            if (_rmResult !== null) {
                this.samples = _rmResult;
            }
        }
    }
    // ── HB9VQQ END: rmnoise hook ──
    if (!this.samples.length) return;
    var bufferSource = this.audioCtx.createBufferSource(),
        length = this.samples.length / this.option.channels,
        audioBuffer = this.audioCtx.createBuffer(this.option.channels, length, this.option.sampleRate),
        audioData,
        channel,
        offset,
        i,
        decrement;

    for (channel = 0; channel < this.option.channels; channel++) {
        audioData = audioBuffer.getChannelData(channel);
        offset = channel;
        decrement = 50;
        for (i = 0; i < length; i++) {
            audioData[i] = this.samples[offset];
            offset += this.option.channels;
        }
    }

    if (this.startTime < this.audioCtx.currentTime) {
        this.startTime = this.audioCtx.currentTime;
    }
    bufferSource.buffer = audioBuffer;
    bufferSource.connect(this.gainNode);
    bufferSource.start(this.startTime);
    this.startTime += audioBuffer.duration;
    this.samples = new Float32Array();
};
