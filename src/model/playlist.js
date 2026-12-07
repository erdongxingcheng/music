// src/model/playlist.js —— 播放队列（Model 层）
// 只维护数据结构与当前索引，不操作任何 DOM。实验要求：
//   add(路径) / remove(索引) / play_at(索引) / next()
(function () {
  'use strict';

  const MODES = [
    { key: 'order', label: '顺序播放' },
    { key: 'loop', label: '列表循环' },
    { key: 'one', label: '单曲循环' },
    { key: 'random', label: '随机播放' },
  ];

  class PlayQueue {
    constructor() {
      this.items = [];        // [{path,title,artist,...}]
      this.index = -1;        // 当前曲目下标，-1 表示无
      this.mode = 'loop';
      this.subs = [];
    }

    onChange(cb) { this.subs.push(cb); }
    _emit(type, data) { this.subs.forEach(cb => { try { cb({ type, data }); } catch (e) {} }); }

    get current() { return this.index >= 0 ? this.items[this.index] || null : null; }
    get length() { return this.items.length; }
    get isEmpty() { return this.items.length === 0; }

    setMode(m) { if (MODES.some(x => x.key === m)) { this.mode = m; this._emit('mode', m); } }
    static get modes() { return MODES; }

    // 用一整个列表替换队列，并定位到指定曲目
    replaceAll(list, currentPath) {
      this.items = (list || []).slice();
      this.index = currentPath ? this.items.findIndex(t => t.path === currentPath) : -1;
      this._emit('replace', this.items);
      return this.index;
    }

    add(track) {
      if (!track || !track.path) return false;
      if (this.items.some(t => t.path === track.path)) return false;  // 去重
      this.items.push(track);
      this._emit('add', track);
      return true;
    }

    // 删除指定下标；若删的是当前曲目，返回 { wasCurrent: true }
    remove(index) {
      if (index < 0 || index >= this.items.length) return { removed: false, wasCurrent: false };
      const wasCurrent = index === this.index;
      this.items.splice(index, 1);
      if (wasCurrent) {
        // 当前曲目被删：索引回退一位，若已越界则标记无当前
        if (this.items.length === 0) this.index = -1;
        else this.index = Math.min(index, this.items.length - 1);
      } else if (index < this.index) {
        this.index--;   // 删除位置在当前之前，当前索引需前移
      }
      this._emit('remove', { index, wasCurrent });
      return { removed: true, wasCurrent };
    }

    clear() { this.items = []; this.index = -1; this._emit('clear'); }

    // 切换到指定下标；返回曲目对象或 null
    playAt(index) {
      if (index < 0 || index >= this.items.length) return null;
      this.index = index;
      this._emit('select', this.items[index]);
      return this.items[index];
    }

    // 计算"下一首"下标，但不改变状态（由控制器决定是否真的跳转）
    peekNext() {
      const n = this.items.length;
      if (n === 0) return -1;
      if (this.mode === 'one') return this.index;
      if (this.mode === 'random') {
        if (n === 1) return 0;
        let i = this.index;
        for (let guard = 0; guard < 50 && i === this.index; guard++) i = Math.floor(Math.random() * n);
        return i;
      }
      const nxt = this.index + 1;
      if (nxt < n) return nxt;
      return this.mode === 'loop' ? 0 : -1;   // 顺序播放在末尾返回 -1（进入停止）
    }

    peekPrev() {
      const n = this.items.length;
      if (n === 0) return -1;
      if (this.mode === 'random') return Math.floor(Math.random() * n);
      const p = this.index - 1;
      return p >= 0 ? p : n - 1;
    }

    toJSON() { return { index: this.index, mode: this.mode, items: this.items }; }
  }

  window.PlayQueue = PlayQueue;
  window.PLAY_MODES = MODES;
})();