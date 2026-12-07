// src/model/store.js —— 持久化封装（Model 层基础设施）
window.Store = {
  PREFIX: 'lumi.',
  get(key, def) {
    try {
      const v = localStorage.getItem(this.PREFIX + key);
      return v == null ? def : JSON.parse(v);
    } catch (e) { return def; }
  },
  set(key, val) {
    try { localStorage.setItem(this.PREFIX + key, JSON.stringify(val)); return true; }
    catch (e) { if (window.Logger) window.Logger.warn('配置写入失败', key + ' ' + e.message); return false; }
  },
  del(key) { try { localStorage.removeItem(this.PREFIX + key); } catch (e) {} },
};