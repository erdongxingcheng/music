// src/model/logger.js —— 统一日志（MVC-Model 层基础设施）
// 格式要求（实验指导书步骤06）：[时间] 级别 事件 详情
//   例：2026-12-01 15:30:12 INFO 打开文件 xxx.mp3
(function () {
  'use strict';

  const MAX_KEEP = 500;          // 内存中最多保留条数，防止长时间运行内存增长
  const STORAGE_KEY = 'lumi.logs';

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function stamp() {
    const d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  class Logger {
    constructor() {
      this.lines = [];        // [{ts, level, event, detail, text}]
      this.subs = [];
      this.consoleOn = true;
    }

    _write(level, event, detail) {
      const ts = stamp();
      const text = ts + ' ' + level + ' ' + event + (detail ? ' ' + detail : '');
      const rec = { ts, level, event, detail: detail || '', text };
      this.lines.push(rec);
      if (this.lines.length > MAX_KEEP) this.lines.shift();
      if (this.consoleOn) {
        const fn = level === 'ERROR' ? console.error : level === 'WARN' ? console.warn : console.log;
        fn('[Lumi]', text);
      }
      this.subs.forEach(cb => { try { cb(rec); } catch (e) { /* 订阅者异常不能影响日志主流程 */ } });
      return rec;
    }

    info(event, detail) { return this._write('INFO', event, detail); }
    warn(event, detail) { return this._write('WARN', event, detail); }
    error(event, detail) { return this._write('ERROR', event, detail); }
    debug(event, detail) { return this._write('DEBUG', event, detail); }

    onLine(cb) { this.subs.push(cb); }

    // 导出为纯文本，便于写进实验报告附录
    dump() { return this.lines.map(r => r.text).join('\n'); }

    clear() { this.lines.length = 0; }

    // 落盘到 localStorage，供崩溃后回溯（限制条数，避免撑爆配额）
    persist() {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.lines.slice(-200))); }
      catch (e) { /* 配额满则静默放弃，日志本身不能成为新的故障点 */ }
    }
  }

  window.Logger = new Logger();
})();