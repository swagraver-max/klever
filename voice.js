'use strict';
/**
 * Голосовой поиск: офлайн-распознавание русской речи (sherpa-onnx,
 * streaming zipformer, модель ~29 МБ лежит в models/vosk-ru-small).
 * Звук приходит из новой вкладки: микрофон → WebAudio (16 кГц, моно) → IPC.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const MODEL_DIR = path.join(__dirname, 'models', 'vosk-ru-small');
const SAMPLE_RATE = 16000;
const REQUIRED_FILES = ['encoder.int8.onnx', 'decoder.onnx', 'joiner.int8.onnx', 'tokens.txt'];

let recognizer = null;
let loadError = null;

function modelReady() {
  return REQUIRED_FILES.every(f => fs.existsSync(path.join(MODEL_DIR, f)));
}

function getRecognizer() {
  if (recognizer) return recognizer;
  if (loadError) throw loadError;
  try {
    if (!modelReady()) throw new Error('Модель распознавания речи не найдена');
    const sherpa = require('sherpa-onnx-node');
    const threads = Math.max(2, Math.min(4, (os.cpus() || []).length || 2));
    recognizer = new sherpa.OnlineRecognizer({
      featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
      modelConfig: {
        transducer: {
          encoder: path.join(MODEL_DIR, 'encoder.int8.onnx'),
          decoder: path.join(MODEL_DIR, 'decoder.onnx'),
          joiner: path.join(MODEL_DIR, 'joiner.int8.onnx')
        },
        tokens: path.join(MODEL_DIR, 'tokens.txt'),
        numThreads: threads,
        provider: 'cpu',
        debug: 0
      },
      decodingMethod: 'greedy_search',
      maxActivePaths: 4,
      enableEndpoint: 0
    });
    return recognizer;
  } catch (e) {
    loadError = e;
    throw e;
  }
}

// Порог громкости (RMS) и тишина, после которой запись останавливается сама.
const SPEECH_RMS = 0.012;
const SILENCE_AFTER_SPEECH_MS = 1400;
const MIN_SPEECH_MS = 180;
const MAX_UTTERANCE_MS = 22000;

class VoiceSession {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.stream = null;
    this.done = false;
    this.lastText = '';
    this.ended = false;
    this.speechMs = 0;
    this.silenceMs = 0;
    this.elapsedMs = 0;
  }

  start() {
    const rec = getRecognizer();
    this.stream = rec.createStream();
    this.done = false;
    this.ended = false;
    this.lastText = '';
    this.speechMs = 0;
    this.silenceMs = 0;
    this.elapsedMs = 0;
    return true;
  }

  _decode() {
    const rec = getRecognizer();
    let guard = 0;
    while (rec.isReady(this.stream) && guard++ < 200) rec.decode(this.stream);
  }

  _text() {
    try {
      const r = getRecognizer().getResult(this.stream);
      return String((r && r.text) || '').replace(/\s+/g, ' ').trim();
    } catch { return ''; }
  }

  accept(samples) {
    if (this.done || !this.stream) return;
    const rec = getRecognizer();
    let f32;
    if (samples instanceof Float32Array) f32 = samples;
    else if (ArrayBuffer.isView(samples)) f32 = new Float32Array(samples.buffer, samples.byteOffset, Math.floor(samples.byteLength / 4));
    else if (samples instanceof ArrayBuffer) f32 = new Float32Array(samples);
    else if (Array.isArray(samples)) f32 = Float32Array.from(samples);
    else return;
    if (!f32.length) return;

    const ms = (f32.length / SAMPLE_RATE) * 1000;
    let sum = 0;
    for (let i = 0; i < f32.length; i++) sum += f32[i] * f32[i];
    const rms = Math.sqrt(sum / f32.length);
    this.elapsedMs += ms;
    if (rms >= SPEECH_RMS) {
      this.speechMs += ms;
      this.silenceMs = 0;
    } else if (this.speechMs > 0) {
      this.silenceMs += ms;
    }

    this.stream.acceptWaveform({ samples: f32, sampleRate: SAMPLE_RATE });
    this._decode();

    const text = this._text();
    if (text && text !== this.lastText) {
      this.lastText = text;
      if (this.handlers.onPartial) this.handlers.onPartial(text);
    }

    // Своя детекция конца фразы: после речи пошла тишина (или фраза слишком длинная).
    // Встроенный endpoint sherpa не используем — он обрывает фразу на коротких паузах.
    const silentEnd = this.speechMs >= MIN_SPEECH_MS && this.silenceMs >= SILENCE_AFTER_SPEECH_MS;
    const tooLong = this.elapsedMs >= MAX_UTTERANCE_MS;
    if (silentEnd || tooLong) {
      const result = this.finish(true);
      if (result && this.handlers.onFinal) this.handlers.onFinal(result);
    }
  }

  /** Stops recognition and returns { text, auto }. Calls onFinal itself? No — caller decides. */
  finish(auto = false) {
    if (this.done || !this.stream) return null;
    try {
      // немного тишины, чтобы дожать последние слова и endpoint
      const rec = getRecognizer();
      this.stream.acceptWaveform({ samples: new Float32Array(SAMPLE_RATE), sampleRate: SAMPLE_RATE });
      this._decode();
      void rec;
    } catch { /* ignore */ }
    const text = this._text() || this.lastText;
    this.done = true;
    this.ended = true;
    const stream = this.stream;
    this.stream = null;
    // освобождаем нативный ресурс потока, если метод доступен
    try { stream && typeof stream.free === 'function' && stream.free(); } catch { /* ignore */ }
    return { text, auto: !!auto };
  }

  cancel() {
    this.done = true;
    this.ended = true;
    this.stream = null;
    this.lastText = '';
  }
}

module.exports = { VoiceSession, getRecognizer, modelReady, SAMPLE_RATE, MODEL_DIR };
