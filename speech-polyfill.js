(() => {
  try {
    const bridge = window.__kleverPermissionBridge;
    if (!bridge || !bridge.speech || window.__kleverSpeechPatched) return;
    window.__kleverSpeechPatched = true;

    let activeRecognition = null;

    function makeResampler(inputRate) {
      if (inputRate === 16000) return (buf) => buf;
      const ratio = inputRate / 16000;
      let pos = 0;
      let carry = new Float32Array(0);
      return (buf) => {
        const data = new Float32Array(carry.length + buf.length);
        data.set(carry, 0);
        data.set(buf, carry.length);
        const outLen = Math.max(0, Math.floor((data.length - 1 - pos) / ratio));
        const out = new Float32Array(outLen);
        for (let i = 0; i < outLen; i++) {
          const p = pos + i * ratio;
          const i0 = Math.floor(p);
          const frac = p - i0;
          const a = data[i0];
          const b = data[Math.min(i0 + 1, data.length - 1)];
          out[i] = a + (b - a) * frac;
        }
        const nextPos = pos + outLen * ratio;
        const keepFrom = Math.floor(nextPos);
        if (keepFrom < data.length) {
          carry = data.slice(keepFrom);
          pos = nextPos - keepFrom;
        } else {
          carry = new Float32Array(0);
          pos = 0;
        }
        return out;
      };
    }

    class KleverSpeechRecognition {
      constructor() {
        this.lang = 'ru-RU';
        this.continuous = false;
        this.interimResults = false;
        this.maxAlternatives = 1;
        this.serviceURI = '';
        this.grammars = { addFromString() {}, addFromURI() {} };
        this.onstart = null;
        this.onend = null;
        this.onerror = null;
        this.onresult = null;
        this.onnomatch = null;
        this.onaudiostart = null;
        this.onaudioend = null;
        this.onsoundstart = null;
        this.onsoundend = null;
        this.onspeechstart = null;
        this.onspeechend = null;
        this._listeners = new Map();
        this._active = false;
        this._done = true;
        this._token = 0;
        this._stream = null;
        this._ctx = null;
        this._source = null;
        this._node = null;
        this._resample = null;
        this._pending = [];
        this._pendingLen = 0;
        this._lastPartial = '';
        this._lastEmittedPartial = '';
        this._soundStarted = false;
      }

      addEventListener(type, fn) {
        if (typeof fn !== 'function') return;
        const arr = this._listeners.get(type) || [];
        if (arr.indexOf(fn) < 0) arr.push(fn);
        this._listeners.set(type, arr);
      }

      removeEventListener(type, fn) {
        const arr = this._listeners.get(type);
        if (!arr) return;
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      }

      dispatchEvent(ev) {
        if (!ev || !ev.type) return false;
        return this._emit(ev.type, ev);
      }

      _emit(type, props) {
        const ev = Object.assign({
          type: type,
          target: this,
          currentTarget: this,
          timeStamp: performance.now(),
          cancelable: false,
          defaultPrevented: false
        }, props || {});
        ev.preventDefault = function () {};
        ev.stopPropagation = function () {};
        const h = this['on' + type];
        if (typeof h === 'function') {
          try { h.call(this, ev); } catch (e) { console.error(e); }
        }
        const arr = this._listeners.get(type);
        if (arr) {
          arr.slice().forEach((fn) => {
            try { fn.call(this, ev); } catch (e) { console.error(e); }
          });
        }
        return true;
      }

      _resultEvent(text, isFinal) {
        const alternative = { transcript: text, confidence: isFinal ? 0.9 : 0.6 };
        const result = [alternative];
        result.isFinal = !!isFinal;
        result.item = function (i) { return this[i] || null; };
        const results = [result];
        results.length = 1;
        results.item = function (i) { return this[i] || null; };
        return { resultIndex: 0, results: results };
      }

      _emitResult(text, isFinal) {
        if (!text) return;
        this._emit('result', this._resultEvent(text, isFinal));
      }

      _cleanupAudio() {
        try {
          if (this._node) this._node.onaudioprocess = null;
        } catch (e) {}
        try { if (this._source) this._source.disconnect(); } catch (e) {}
        try { if (this._node) this._node.disconnect(); } catch (e) {}
        try { if (this._ctx && this._ctx.state !== 'closed') this._ctx.close().catch(() => {}); } catch (e) {}
        try {
          if (this._stream) this._stream.getTracks().forEach((t) => { try { t.stop(); } catch (e) {} });
        } catch (e) {}
        this._node = null;
        this._source = null;
        this._ctx = null;
        this._stream = null;
        this._resample = null;
        this._pending = [];
        this._pendingLen = 0;
      }

      _finishBridge() {
        if (activeRecognition === this) activeRecognition = null;
      }

      _fail(error, message) {
        if (this._done && !this._active) return;
        this._done = true;
        this._active = false;
        this._token++;
        this._cleanupAudio();
        try { bridge.speech.cancel(); } catch (e) {}
        this._emit('audioend');
        this._emit('error', { error: error || 'audio-capture', message: message || '' });
        this._emit('end');
        this._finishBridge();
      }

      _startAudio(token) {
        Promise.resolve(navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        })).then((stream) => {
          if (!this._active || token !== this._token) {
            try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
            return;
          }
          this._stream = stream;
          let ctx;
          try { ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 }); }
          catch (e) { ctx = new (window.AudioContext || window.webkitAudioContext)(); }
          this._ctx = ctx;
          this._resample = makeResampler(ctx.sampleRate || 16000);
          this._source = ctx.createMediaStreamSource(stream);
          this._node = ctx.createScriptProcessor(4096, 1, 1);
          this._pending = [];
          this._pendingLen = 0;
          this._node.onaudioprocess = (e) => {
            if (!this._active || token !== this._token) return;
            try {
              const out = e.outputBuffer.getChannelData(0);
              if (out) out.fill(0);
              const chunk = this._resample(e.inputBuffer.getChannelData(0));
              if (chunk.length) {
                this._pending.push(chunk);
                this._pendingLen += chunk.length;
              }
              if (this._pendingLen >= 1600) {
                const merged = new Float32Array(this._pendingLen);
                let offset = 0;
                for (const c of this._pending) {
                  merged.set(c, offset);
                  offset += c.length;
                }
                this._pending = [];
                this._pendingLen = 0;
                try { bridge.speech.audio(Array.from(merged)); } catch (err) {}
              }
            } catch (err) {}
          };
          this._source.connect(this._node);
          this._node.connect(ctx.destination);
          if (ctx.state === 'suspended') {
            try { ctx.resume().catch(() => {}); } catch (e) {}
          }
          this._emit('audiostart');
        }).catch((err) => {
          if (!this._active || token !== this._token) return;
          const name = err && err.name === 'NotAllowedError' ? 'not-allowed' : 'audio-capture';
          this._fail(name, String((err && err.message) || err || ''));
        });
      }

      start() {
        if (this._active) throw new DOMException('recognition has already started', 'InvalidStateError');
        if (activeRecognition && activeRecognition !== this && activeRecognition._active) {
          try { activeRecognition.abort(); } catch (e) {}
        }
        activeRecognition = this;
        this._active = true;
        this._done = false;
        this._lastPartial = '';
        this._lastEmittedPartial = '';
        this._soundStarted = false;
        const token = ++this._token;
        this._emit('start');
        Promise.resolve(bridge.speech.start()).then((res) => {
          if (!this._active || token !== this._token) {
            try { bridge.speech.cancel(); } catch (e) {}
            return;
          }
          if (!res || !res.ok) {
            this._fail('audio-capture', (res && res.error) || 'Распознавание речи недоступно');
            return;
          }
          this._startAudio(token);
        }).catch((err) => {
          if (this._active && token === this._token) this._fail('audio-capture', String((err && err.message) || err));
        });
      }

      stop() {
        if (!this._active) return;
        this._active = false;
        this._done = true;
        this._token++;
        this._cleanupAudio();
        Promise.resolve(bridge.speech.stop()).then((res) => {
          const text = String((res && res.text) || this._lastPartial || '').trim();
          if (text) {
            this._emit('speechend');
            this._emit('soundend');
            this._emitResult(text, true);
          } else {
            this._emit('error', { error: 'no-speech', message: '' });
          }
          this._emit('audioend');
          this._emit('end');
          this._finishBridge();
        }).catch(() => {
          this._emit('audioend');
          this._emit('error', { error: 'no-speech', message: '' });
          this._emit('end');
          this._finishBridge();
        });
      }

      abort() {
        const wasActive = this._active;
        this._active = false;
        this._done = true;
        this._token++;
        this._cleanupAudio();
        try { bridge.speech.cancel(); } catch (e) {}
        if (wasActive || activeRecognition === this) {
          this._emit('audioend');
          this._emit('end');
        }
        this._finishBridge();
      }

      _onBridgeEvent(ev) {
        if (!ev || typeof ev !== 'object') return;
        if (ev.type === 'partial') {
          if (!this._active) return;
          const text = String(ev.text || '').trim();
          if (!text) return;
          this._lastPartial = text;
          if (!this._soundStarted) {
            this._soundStarted = true;
            this._emit('soundstart');
            this._emit('speechstart');
          }
          if (this.interimResults && text !== this._lastEmittedPartial) {
            this._lastEmittedPartial = text;
            this._emitResult(text, false);
          }
          return;
        }
        if (ev.type === 'result') {
          if (this._done) return;
          this._done = true;
          this._active = false;
          this._token++;
          this._cleanupAudio();
          const text = String(ev.text || this._lastPartial || '').trim();
          if (text) {
            if (!this._soundStarted) {
              this._soundStarted = true;
              this._emit('soundstart');
              this._emit('speechstart');
            }
            this._emit('speechend');
            this._emit('soundend');
            this._emitResult(text, true);
          } else {
            this._emit('error', { error: 'no-speech', message: '' });
          }
          this._emit('audioend');
          this._emit('end');
          this._finishBridge();
          return;
        }
        if (ev.type === 'error') {
          this._fail('audio-capture', String(ev.error || ''));
        }
      }
    }

    try {
      bridge.speech.onEvent((ev) => {
        if (activeRecognition) activeRecognition._onBridgeEvent(ev);
      });
    } catch (e) {}

    try { Object.defineProperty(window, 'SpeechRecognition', { value: KleverSpeechRecognition, configurable: true, writable: true }); }
    catch (e) { try { window.SpeechRecognition = KleverSpeechRecognition; } catch (e2) {} }
    try { Object.defineProperty(window, 'webkitSpeechRecognition', { value: KleverSpeechRecognition, configurable: true, writable: true }); }
    catch (e) { try { window.webkitSpeechRecognition = KleverSpeechRecognition; } catch (e2) {} }
  } catch (e) {}
})();
