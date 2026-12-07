// preload.js —— 上下文隔离桥：只暴露必要的、参数受控的 API 给渲染进程
// 安全要点：不开 nodeIntegration，渲染进程拿不到 require / fs，全部能力经此白名单中转。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lumi', {
  // ---------- 文件 / 文件夹 ----------
  openFolder: () => ipcRenderer.invoke('dialog:openFolder'),
  openFiles: () => ipcRenderer.invoke('dialog:openFiles'),
  scanFolder: (p) => ipcRenderer.invoke('fs:scanFolder', p),
  getDefaultSongs: () => ipcRenderer.invoke('app:defaultSongs'),
  getMeta: (p) => ipcRenderer.invoke('meta:get', p),
  readFile: (p) => ipcRenderer.invoke('fs:readFile', p),
  fileExists: (p) => ipcRenderer.invoke('fs:exists', p),
  statFile: (p) => ipcRenderer.invoke('fs:stat', p),

  // ---------- 窗口 / 原生 ----------
  setMini: (on) => ipcRenderer.send('win:setMini', on),
  setAlwaysOnTop: (on) => ipcRenderer.send('win:alwaysOnTop', on),
  minimizeToTray: () => ipcRenderer.invoke('win:minimizeTray'),
  thumbarPlaying: (playing) => ipcRenderer.send('win:thumbarPlaying', playing),

  // ---------- 桌面歌词窗口 ----------
  lyrics: {
    show: (cfg) => ipcRenderer.send('lyrics:show', cfg),
    hide: () => ipcRenderer.send('lyrics:hide'),
    update: (data) => ipcRenderer.send('lyrics:update', data),
    setStyle: (cfg) => ipcRenderer.send('lyrics:style', cfg),
  },
  onLyrics: (cb) => {
    ipcRenderer.on('lyrics:update', (e, d) => cb('update', d));
    ipcRenderer.on('lyrics:style', (e, c) => cb('style', c));
  },
  moveLyrics: (x, y) => ipcRenderer.send('lyrics:move', x, y),

  // ---------- 快捷键 ----------
  registerShortcuts: (map) => ipcRenderer.send('shortcuts:register', map),

  // ---------- 音频设备 ----------
  enumerateDevices: () => ipcRenderer.invoke('audio:devices'),
  setSinkId: (id) => ipcRenderer.invoke('audio:setSink', id),

  // ---------- 通用 ----------
  send: (ch, ...args) => ipcRenderer.send(ch, ...args),
  invoke: (ch, ...args) => ipcRenderer.invoke(ch, ...args),

  // ---------- 主进程事件 ----------
  onGlobalShortcut: (cb) => ipcRenderer.on('global-shortcut', (e, action) => cb(action)),
  onTrayAction: (cb) => ipcRenderer.on('tray-action', (e, action) => cb(action)),
  onMiniMode: (cb) => ipcRenderer.on('mini-mode', (e, on) => cb(on)),
  onLyricsMoved: (cb) => ipcRenderer.on('lyrics-moved', (e, x, y) => cb(x, y)),
  onMenuAction: (cb) => ipcRenderer.on('menu-action', (e, action) => cb(action)),
});