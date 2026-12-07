// src/model/player-state.js —— 播放器状态机（实验核心考点）
// 严格实现实验指导书步骤04的状态转换表：
//   空闲  --打开-->   停止
//   停止  --播放-->   播放中
//   播放中 --暂停-->  暂停
//   暂停  --播放-->   播放中
//   播放中 --停止-->  停止
//   暂停  --停止-->   停止
//   播放中 --结束-->  （下一首）播放中 / 停止
(function () {
  'use strict';

  const S = {
    IDLE: 'idle',       // 空闲：没有载入任何曲目
    STOPPED: 'stopped', // 停止：已载入曲目，位置归零
    PLAYING: 'playing', // 播放中
    PAUSED: 'paused',   // 暂停：保留当前位置
  };

  const LABEL = {
    idle: '空闲', stopped: '停止', playing: '播放中', paused: '暂停',
  };

  // 转移表：[当前状态][事件] -> 目标状态。undefined 表示该事件在当前状态非法，直接忽略。
  const TABLE = {
    [S.IDLE]: {
      OPEN: S.STOPPED,
    },
    [S.STOPPED]: {
      PLAY: S.PLAYING,
      OPEN: S.STOPPED,
      STOP: S.STOPPED,
    },
    [S.PLAYING]: {
      PAUSE: S.PAUSED,
      STOP: S.STOPPED,
      OPEN: S.PLAYING,
      ENDED: S.PLAYING,   // 结束时由控制器决定：有下一首则保持播放中，否则转停止
    },
    [S.PAUSED]: {
      PLAY: S.PLAYING,
      STOP: S.STOPPED,
      OPEN: S.PAUSED,
    },
  };

  class PlayerStateMachine {
    constructor() {
      this.state = S.IDLE;
      this.subs = [];
      this.history = [];     // 记录转移轨迹，便于报告里贴状态流转证据
    }

    // 判断某事件在当前状态是否被允许 —— 这是"用状态机代替散落 if 判断"的关键
    can(event) { return TABLE[this.state] && TABLE[this.state][event] !== undefined; }

    // 触发事件；返回是否发生了真实转移
    fire(event, meta) {
      const row = TABLE[this.state];
      const next = row && row[event];
      if (next === undefined) {
        const msg = '非法转移：状态 ' + this.state + ' 不接受事件 ' + event;
        if (window.Logger) window.Logger.warn('状态机拦截', msg);
        return false;
      }
      const from = this.state;
      this.state = next;
      const rec = { from, event, to: next, at: Date.now(), meta: meta || null };
      this.history.push(rec);
      if (this.history.length > 200) this.history.shift();
      if (window.Logger) window.Logger.info('状态转移', from + ' --' + event + '--> ' + next);
      this.subs.forEach(cb => { try { cb(rec); } catch (e) { /* 订阅者异常隔离 */ } });
      return true;
    }

    onChange(cb) { this.subs.push(cb); }

    // 便捷判定，视图层用它驱动按钮启用/禁用
    is(s) { return this.state === s; }
    get label() { return LABEL[this.state] || this.state; }
    get hasTrack() { return this.state !== S.IDLE; }
    get isPlaying() { return this.state === S.PLAYING; }

    reset() { this.state = S.IDLE; }
  }

  window.PlayerState = S;
  window.PlayerStateMachine = PlayerStateMachine;
  window.STATE_LABEL = LABEL;
})();