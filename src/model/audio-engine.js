// src/model/audio-engine.js —— 音频引擎（Model 层）
// 职责：封装 HTMLAudioElement + Web Audio 图，向上只暴露"能力"，不碰任何 DOM 控件。
// 异常一律在此收敛：解码失败/文件缺失/格式不支持统一抛 EngineError，由控制器决定 UI 反馈。
(function () {
  'use strict';

  const FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const PRESETS = {
    none:    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rock:    [5, 4, 3, 1, -1, -1, 1, 2, 3, 4],
    pop:     [-2, 0, 2, 4, 4, 3, 1, -1, -1, -2],
    classic: [4, 3, 2, 1, -1, -1, 0, 1, 2, 3],
    bass:    [7, 6, 5, 4, 2, 0, 0, 0, 0, 0],
    vocal:   [-2, -1, 0, 3, 5, 5, 4, 2, 0, -1],
  };

  // 支持格式白名单（与主进程 AUDIO_EXT 保持一致）
  const SUPPORTED = ['.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac', '.opus', '.ape', '.wma'];

  // 统一异常类型，便于上层用 instanceof 分支处理
  class EngineError extends Error {
    constructor(code, message, cause) {
      super(message);
      this.name = 'EngineError';
      this.code = code;      // NOT_FOUND | UNSUPPORTED | DECODE | DEVICE
      this.cause = cause || null;
    }
  }

  function fileURL(p) {
    if (!p) return '';
    const s = 'file://' + (p[1] === ':' ? '/' + p.replace(/\\/g, '/') : p.replace(/\\/g, '/'));
    return encodeURI(s);
  }

  function extOf(p) {
    const m = /\.[^./\\]+$/.exec(p || '');
    return m ? m[0].toLowerCase() : '';
  }

  class AudioEngine {
    constructor() {
      this.el = new Audio();
      this.el.preload = 'metadata';
      this.ctx = null; this.source = null; this.analyser = null;
      this.master = null; this.eq = [];
      this.volume = 0.8; this.muted = false;
      this.handlers = {};
      this._bound = false;      // Web Audio 图是否已建立（避免重复 createMediaElementSource）
      this._pendingPlay = false;
      this._wire();
    }

    on(ev, cb) { (this.handlers[ev] = this.handlers[ev] || []).push(cb); return this; }
    emit(ev, data) { (this.handlers[ev] || []).forEach(cb => { try { cb(data); } catch (e) { console.error('[Lumi] engine handler error', ev, e); } }); }

    _wire() {
      const el = this.el;
      el.addEventListener('timeupdate', () => this.emit('time', el.currentTime));
      el.addEventListener('durationchange', () => { if (isFinite(el.duration)) this.emit('duration', el.duration); });
      el.addEventListener('loadedmetadata', () => this.emit('loaded', el.duration));
      el.addEventListener('play', () => this.emit('play'));
      el.addEventListener('pause', () => this.emit('pause'));
      el.addEventListener('ended', () => this.emit('ended'));

      // 解码/加载类异常全部收敛成带 code 的 EngineError
      el.addEventListener('error', () => {
        const err = el.error;
        let code = 'DECODE', msg = '音频解码失败';
        if (err) {
          if (err.code === 1) { code = 'ABORTED'; msg = '加载被中止'; }
          else if (err.code === 2) { code = 'NETWORK'; msg = '读取音频文件失败'; }
          else if (err.code === 3) { code = 'DECODE'; msg = '音频解码失败（文件可能损坏或格式不受支持）'; }
          else if (err.code === 4) { code = 'UNSUPPORTED'; msg = '不支持的音频格式'; }
        }
        this.emit('error', new EngineError(code, msg, err));
      });
      el.addEventListener('stalled', () => this.emit('stalled'));
    }

    ensureGraph() {
      if (this._bound) return;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) throw new Error('Web Audio API 不可用');
        this.ctx = new AC();
        // createMediaElementSource 对同一元素只能调用一次，否则抛 InvalidStateError
        this.source = this.ctx.createMediaElementSource(this.el);
        this.master = this.ctx.createGain();
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.8;
        let node = this.source;
        this.eq = [];
        for (let i = 0; i < FREQS.length; i++) {
          const f = this.ctx.createBiquadFilter();
          f.type = 'peaking'; f.frequency.value = FREQS[i]; f.Q.value = 1.0; f.gain.value = 0;
          node.connect(f); node = f; this.eq.push(f);
        }
        node.connect(this.analyser);
        this.analyser.connect(this.master);
        this.master.connect(this.ctx.destination);
        this._bound = true;
        this._applyVolume();
      } catch (e) {
        this._bound = false;
        if (window.Logger) window.Logger.error('音频图建立失败', e.message);
        throw new EngineError('DEVICE', '音频输出设备初始化失败：' + e.message, e);
      }
    }

    // 载入曲目：先做格式与存在性校验，失败抛 EngineError
    load(track) {
      if (!track || !track.path) throw new EngineError('NOT_FOUND', '曲目路径为空');
      const ext = extOf(track.path);
      if (ext && SUPPORTED.indexOf(ext) < 0) {
        throw new EngineError('UNSUPPORTED', '不支持的音频格式：' + ext);
      }
      this.el.src = fileURL(track.path);
      this.el.load();
    }

    async play() {
      if (this._pendingPlay) return;   // 防止连点产生多个并发 play 调用
      if (!this.el.src) throw new EngineError('NOT_FOUND', '尚未载入音频');
      this._pendingPlay = true;
      try {
        this.ensureGraph();
        if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
        await this.el.play();
      } catch (e) {
        // 用户快速暂停时 play() 会以 AbortError 拒绝，这属正常竞态，不当作故障
        if (e && (e.name === 'AbortError' || /interrupted/i.test(e.message || ''))) return;
        throw new EngineError('DEVICE', '播放失败：' + (e.message || e.name), e);
      } finally {
        this._pendingPlay = false;
      }
    }

    pause() { try { this.el.pause(); } catch (e) { /* 已暂停时 pause 无害 */ } }

    stop(alsoUnload) {
      try {
        this.el.pause();
        this.el.currentTime = 0;
        if (alsoUnload) { this.el.removeAttribute('src'); this.el.load(); }
      } catch (e) { /* 卸载阶段异常不影响状态归零 */ }
    }

    seek(sec) {
      if (!isFinite(sec)) return false;
      const d = this.duration;
      if (!d) return false;
      try { this.el.currentTime = Math.max(0, Math.min(sec, d)); return true; }
      catch (e) { return false; }
    }

    get duration() { const d = this.el.duration; return isFinite(d) ? d : 0; }
    get time() { const t = this.el.currentTime; return isFinite(t) ? t : 0; }
    get paused() { return this.el.paused; }
    get hasSrc() { return !!this.el.getAttribute('src'); }

    setVolume(v) { this.volume = Math.max(0, Math.min(1, v)); this._applyVolume(); }
    setMuted(m) { this.muted = !!m; this._applyVolume(); }
    _applyVolume() { if (this.master) this.master.gain.value = this.muted ? 0 : this.volume; }

    setEQ(bands) {
      if (!this._bound) { try { this.ensureGraph(); } catch (e) { return; } }
      for (let i = 0; i < this.eq.length; i++) this.eq[i].gain.value = bands && bands[i] ? bands[i] : 0;
    }
    applyPreset(name) { const b = PRESETS[name]; if (b) this.setEQ(b); return b || null; }
    getPresets() { return PRESETS; }

    getFrequencies(arr) { if (this.analyser) this.analyser.getByteFrequencyData(arr); }
    get freqBins() { return this.analyser ? this.analyser.frequencyBinCount : 0; }

    async setSink(deviceId) {
      try {
        if (this.ctx && this.ctx.setSinkId) await this.ctx.setSinkId(deviceId || '');
        else if (this.el.setSinkId) await this.el.setSinkId(deviceId || '');
        return true;
      } catch (e) {
        if (window.Logger) window.Logger.warn('切换输出设备失败', e.message);
        return false;
      }
    }

    // 程序退出/切歌时调用，释放音频资源，避免句柄泄漏
    dispose() {
      try { this.stop(true); } catch (e) {}
      try { if (this.ctx && this.ctx.state !== 'closed') this.ctx.close(); } catch (e) {}
      this.ctx = null; this._bound = false; this.eq = []; this.analyser = null; this.master = null; this.source = null;
    }
  }

  window.AudioEngine = AudioEngine;
  window.AudioEngineError = EngineError;
  window.EQ_FREQS = FREQS;
  window.AUDIO_SUPPORTED_EXT = SUPPORTED;
})();