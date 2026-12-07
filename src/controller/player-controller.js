// src/controller/player-controller.js —— 播放控制器（Controller 层）
// 职责：把用户操作翻译成模型事件，把模型状态变化翻译成视图更新。
// 关键：所有播放相关动作都必须经过状态机校验，杜绝"散落 if 判断"和重复音频实例。
(function () {
  'use strict';

  class PlayerController {
    constructor(opts) {
      this.engine = opts.engine;
      this.queue = opts.queue;
      this.fsm = opts.fsm;
      this.view = opts.view;
      this.lib = opts.library;
      this.cfg = opts.config || {};
      this.log = window.Logger;
      this._seeking = false;
      this._lastError = null;
      this.trackSubs = [];        // 曲目切换订阅者（控制器不直接操作视图，只广播事件）
      this._wire();
    }

    // 曲目切换订阅：app 控制器收到后自行刷新列表与歌词
    onTrackChange(cb) { this.trackSubs.push(cb); }
    _emitTrack(track) {
      this.trackSubs.forEach(cb => { try { cb(track); } catch (e) { /* 订阅者异常隔离 */ } });
    }

    _wire() {
      // 引擎事件 -> 状态机 + 视图
      this.engine.on('play', () => {
        // 音频真的开始播了，才确认"播放中"（避免 play() 被拒绝却显示暂停图标）
        this.fsm.fire('PLAY');
        this._sync();
      });
      this.engine.on('pause', () => {
        // 播放结束触发的 pause 不处理，交给 ended
        if (this.engine.time > 0 && this.engine.time < this.engine.duration) {
          if (this.fsm.is(window.PlayerState.PLAYING)) { this.fsm.fire('PAUSE'); this._sync(); }
        }
      });
      this.engine.on('ended', () => this._onEnded());
      this.engine.on('time', (t) => { if (!this._seeking) this.view.updateProgress(t, this.engine.duration); });
      this.engine.on('duration', (d) => this.view.updateDuration(d));
      this.engine.on('loaded', (d) => { this.view.updateDuration(d); });
      this.engine.on('error', (err) => this._onEngineError(err));

      // 状态机变化 -> 视图（视图只根据状态决定按钮可用性，不自己猜）
      this.fsm.onChange((rec) => { this.view.applyState(rec.to, this.queue.isEmpty); });
    }

    // ---------- 对外动作 ----------

    // 双击列表/点击某首 -> 播放
    playAt(index, list) {
      if (list) this.queue.replaceAll(list, null);
      if (this.queue.isEmpty) {
        this.log.warn('空列表播放', '播放队列为空，已忽略');
        this.view.toast('播放列表为空，请先导入音乐');
        return false;
      }
      const track = this.queue.playAt(index);
      if (!track) return false;
      return this._loadAndPlay(track, 0);
    }

    _loadAndPlay(track, startAt) {
      try {
        this.log.info('打开文件', track.path);
        this.engine.load(track);
        this.fsm.fire('OPEN', track.path);
        if (startAt > 0) {
          const seekOnce = () => { this.engine.seek(startAt); this.engine.el.removeEventListener('loadedmetadata', seekOnce); };
          this.engine.el.addEventListener('loadedmetadata', seekOnce);
        }
        this.view.updateNowPlaying(track);
        this._pushMediaSession(track);
        this._emitTrack(track);          // 通知外部：曲目已切换

        // 载入前先校验文件是否真实存在，能在播放前就给出准确提示
        this._verifyFile(track);

        // play() 可能异步失败（设备占用、文件损坏），必须捕获
        const p = this.engine.play();
        if (p && p.catch) {
          p.catch(err => this._onEngineError(err));
        }
        return true;
      } catch (e) {
        this._onEngineError(e);
        return false;
      }
    }

    // 异步校验：不存在 / 是目录 / 大小为 0 都视为不可播放
    async _verifyFile(track) {
      try {
        if (!window.lumi.statFile) return;
        const st = await window.lumi.statFile(track.path);
        if (!st || !st.exists) {
          this.log.error('文件校验失败', '文件不存在 ' + track.path);
          this.fsm.fire('STOP');
          this.view.showError('找不到音频文件，可能已被移动或删除');
          this.engine.stop(false);
        } else if (!st.isFile) {
          this.log.error('文件校验失败', '路径不是文件 ' + track.path);
          this.fsm.fire('STOP');
          this.view.showError('所选路径不是音频文件');
          this.engine.stop(false);
        } else if (st.size === 0) {
          this.log.error('文件校验失败', '文件为空 ' + track.path);
          this.fsm.fire('STOP');
          this.view.showError('音频文件为空或已损坏');
          this.engine.stop(false);
        }
      } catch (e) { /* 校验接口异常不影响播放主流程 */ }
    }

    toggle() {
      const S = window.PlayerState;
      if (this.fsm.is(S.PLAYING)) {
        this.engine.pause();
        return;
      }
      if (this.fsm.is(S.PAUSED) || this.fsm.is(S.STOPPED)) {
        if (!this.queue.current) { this.view.toast('还没有选择歌曲'); return; }
        const p = this.engine.play();
        if (p && p.catch) p.catch(e => this._onEngineError(e));
        return;
      }
      // 空闲状态点播放：尝试从列表第一首开始
      if (this.fsm.is(S.IDLE)) {
        if (this.queue.isEmpty) { this.view.toast('播放列表为空，请先导入音乐'); this.log.warn('空列表播放', 'idle 状态点击播放'); return; }
        this.playAt(this.queue.index >= 0 ? this.queue.index : 0);
      }
    }

    next(manual) {
      const S = window.PlayerState;
      if (!this.fsm.is(S.IDLE)) {
        this.engine.stop(false);
      }
      const idx = this.queue.peekNext();
      if (idx < 0) {
        // 顺序播放到底 -> 回到停止（位置归零）
        this.fsm.fire('STOP');
        this.view.updateProgress(0, this.engine.duration);
        this.log.info('播放结束', '已到列表末尾，回到停止状态');
        return;
      }
      const track = this.queue.playAt(idx);
      if (track) this._loadAndPlay(track, 0);
    }

    prev() {
      if (this.engine.time > 3) { this.engine.seek(0); this.view.updateProgress(0, this.engine.duration); return; }
      const idx = this.queue.peekPrev();
      if (idx < 0) return;
      const track = this.queue.playAt(idx);
      if (track) this._loadAndPlay(track, 0);
    }

    stop() {
      this.engine.stop(false);
      this.fsm.fire('STOP');
      this.view.updateProgress(0, this.engine.duration);
      this.log.info('停止播放', this.queue.current ? this.queue.current.title : '');
    }

    seekTo(sec) {
      this._seeking = true;
      const ok = this.engine.seek(sec);
      this.view.updateProgress(this.engine.time, this.engine.duration);
      this._seeking = false;
      return ok;
    }

    // 用户拖动进度条：先暂停定时刷新，避免与拖动互相干扰
    seekByRatio(r) {
      const d = this.engine.duration;
      if (!d) return;
      this.seekTo(d * r);
    }

    setVolume(v) {
      this.cfg.volume = Math.max(0, Math.min(1, v));
      this.engine.setVolume(this.cfg.volume);
      this.view.updateVolume(this.cfg.volume, this.engine.muted);
      this._persist();
    }

    toggleMute() {
      this.cfg.muted = !this.cfg.muted;
      this.engine.setMuted(this.cfg.muted);
      this.view.updateVolume(this.cfg.volume, this.cfg.muted);
      this._persist();
    }

    cycleMode() {
      const modes = window.PLAY_MODES;
      const i = modes.findIndex(x => x.key === this.queue.mode);
      const m = modes[(i + 1) % modes.length];
      this.queue.setMode(m.key);
      this.cfg.mode = m.key;
      this.view.setMode(m.label);
      this._persist();
      this.log.info('切换播放模式', m.label);
    }

    setMode(key, silent) {
      const m = window.PLAY_MODES.find(x => x.key === key) || window.PLAY_MODES[1];
      this.queue.setMode(m.key);
      this.cfg.mode = m.key;
      this.view.setMode(m.label);
      if (!silent) this._persist();
    }

    // ---------- 内部 ----------

    _onEnded() {
      const S = window.PlayerState;
      if (this.queue.mode === 'one') {
        // 单曲循环：位置归零重播，状态保持播放中
        this.engine.seek(0);
        const p = this.engine.play();
        if (p && p.catch) p.catch(e => this._onEngineError(e));
        this.log.info('单曲循环', this.queue.current ? this.queue.current.title : '');
        return;
      }
      this.log.info('播放结束', this.queue.current ? this.queue.current.title : '');
      this.next(false);
    }

    _onEngineError(err) {
      // 同一个错误在短时间内重复抛出时不重复弹窗（快速连点场景）
      const raw = (err && err.message) || String(err);
      if (this._lastError === raw) return;
      this._lastError = raw;
      setTimeout(() => { this._lastError = null; }, 1500);

      // 浏览器抛的英文原文直接给用户看没意义，翻译成能指导操作的中文
      const msg = this._friendlyMessage(raw, err && err.code);
      this.log.error('播放异常', raw + (err && err.code ? ' [' + err.code + ']' : ''));
      this.fsm.fire('STOP');
      this.view.showError(msg);
      this.engine.stop(false);
    }

    // 把底层英文错误翻译成用户能理解的提示
    _friendlyMessage(raw, code) {
      const r = String(raw || '');
      if (/no supported source|not supported|UNSUPPORTED/i.test(r) || code === 'UNSUPPORTED')
        return '无法播放：文件不存在或格式不受支持';
      if (/decode|DECODE/i.test(r) || code === 'DECODE')
        return '无法播放：音频文件可能已损坏';
      if (/aborted|interrupted/i.test(r))
        return '播放被中断，请重试';
      if (/NotAllowedError|user gesture/i.test(r))
        return '浏览器策略阻止了自动播放，请点击播放按钮';
      if (/device|sink|NOT_FOUND/i.test(r) || code === 'DEVICE')
        return '音频输出设备不可用，请检查系统声音设置';
      if (/NOT_FOUND/i.test(r) || code === 'NOT_FOUND')
        return '找不到音频文件，可能已被移动或删除';
      return '播放出错，请查看运行日志（Ctrl+L）';
    }

    _sync() { this.view.applyState(this.fsm.state, this.queue.isEmpty); }

    _persist() {
      if (window.Store) window.Store.set('config', this.cfg);
    }

    _pushMediaSession(track) {
      try {
        if (!('mediaSession' in navigator)) return;
        navigator.mediaSession.metadata = new window.MediaMetadata({
          title: track.title || '', artist: track.artist || '', album: track.album || '',
          artwork: track.cover ? [{ src: track.cover, sizes: '200x200', type: 'image/png' }] : [],
        });
      } catch (e) { /* MediaSession 不支持时静默降级 */ }
    }
  }

  window.PlayerController = PlayerController;
})();