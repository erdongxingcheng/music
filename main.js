// main.js —— Lumi 音乐播放器 主进程
const { app, BrowserWindow, Tray, Menu, nativeImage, globalShortcut, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { getMeta } = require('./meta');

const AUDIO_EXT = new Set(['.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac', '.opus', '.ape', '.wma']);
let mainWindow = null;
let lyricsWindow = null;
let tray = null;
let isQuiting = false;
let miniMode = false;
let closeToTray = true;
let pinned = false;

const IS_PACKAGED = app.isPackaged;
// 打包后图标放在 asar 外（resources/），避免 Tray 无法从 asar 加载图片的问题
const RES_DIR = IS_PACKAGED ? process.resourcesPath : path.join(__dirname, 'assets');
// 打包后歌曲放在 asar 外（resources/songs），因为 Chromium 媒体进程无法读取 asar 内文件
const SONGS_DIR = IS_PACKAGED ? path.join(process.resourcesPath, 'songs') : path.join(__dirname, 'songs');
const ICON = path.join(RES_DIR, 'icon.png');
const ICO = path.join(RES_DIR, 'icon.ico');
const ICN = (n) => path.join(__dirname, 'assets', 'icons', n);

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120, height: 740, minWidth: 320, minHeight: 120,
    frame: false, backgroundColor: '#15151f',
    icon: ICO, show: false, webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false,
      additionalArguments: ['--autoplay-policy=no-user-gesture-required'],
    },
  });
  mainWindow.loadFile('index.html');
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('close', (e) => {
    if (!isQuiting) { e.preventDefault(); mainWindow.hide(); if (tray) tray.displayBalloon?.({ title: 'Lumi Music', content: '已最小化到系统托盘，右键托盘图标可退出' }); }
  });
  setupThumbar();
  setupAppMenu();   // 实验要求：文件(F) / 播放(P) / 帮助(H)
  mainWindow.webContents.on('did-finish-load', () => {
    // 兜底：即使 ready-to-show 未触发，页面加载完成也强制显示窗口
    if (!mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show();
    registerGlobalShortcuts(defaultShortcuts());
  });
}

// 实验要求：应用菜单栏 + 菜单项与快捷键绑定
function setupAppMenu() {
  const send = (action) => () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('menu-action', action);
  };
  const template = [
    {
      label: '文件(F)',
      submenu: [
        { label: '打开文件…', accelerator: 'CmdOrCtrl+O', click: send('open-files') },
        { label: '打开文件夹…', accelerator: 'CmdOrCtrl+Shift+O', click: send('open-folder') },
        { type: 'separator' },
        { label: '运行日志', accelerator: 'CmdOrCtrl+L', click: send('show-log') },
        { type: 'separator' },
        { label: '退出', accelerator: 'Alt+F4', click: () => { isQuiting = true; app.quit(); } },
      ],
    },
    {
      label: '播放(P)',
      submenu: [
        { label: '播放 / 暂停', accelerator: 'Space', click: send('playpause') },
        { label: '停止', click: send('stop') },
        { type: 'separator' },
        { label: '上一首', accelerator: 'CmdOrCtrl+Left', click: send('prev') },
        { label: '下一首', accelerator: 'CmdOrCtrl+Right', click: send('next') },
        { type: 'separator' },
        { label: '音量 +', accelerator: 'CmdOrCtrl+Up', click: send('volup') },
        { label: '音量 -', accelerator: 'CmdOrCtrl+Down', click: send('voldown') },
        { type: 'separator' },
        { label: '桌面歌词', accelerator: 'CmdOrCtrl+D', click: send('toggle-lyrics') },
        { label: '切换主题', accelerator: 'CmdOrCtrl+T', click: send('toggle-theme') },
      ],
    },
    {
      label: '帮助(H)',
      submenu: [
        { label: '快捷键说明', click: () => {
          dialog.showMessageBox(mainWindow, {
            type: 'info', title: '快捷键说明',
            message: 'Lumi Music 快捷键',
            detail: '空格        播放 / 暂停\nCtrl+O      打开文件\nCtrl+Shift+O 打开文件夹\nCtrl+L      运行日志\nCtrl+← / →  上一首 / 下一首\nCtrl+↑ / ↓  音量加减\nCtrl+D      桌面歌词\nCtrl+T      切换主题',
          });
        } },
        { label: '关于 Lumi Music', click: send('about') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function defaultShortcuts() {
  return {
    'MediaPlayPause': 'playpause',
    'MediaNextTrack': 'next',
    'MediaPreviousTrack': 'prev',
    'CommandOrControl+Alt+Up': 'volup',
    'CommandOrControl+Alt+Down': 'voldown',
  };
}

function setupThumbar() {
  if (process.platform !== 'win32' || !mainWindow) return;
  const prev = nativeImage.createFromPath(ICN('prev.png'));
  const play = nativeImage.createFromPath(ICN('play.png'));
  const pause = nativeImage.createFromPath(ICN('pause.png'));
  const next = nativeImage.createFromPath(ICN('next.png'));
  const buttons = [
    { tooltip: '上一首', icon: prev, click: () => mainWindow.webContents.send('global-shortcut', 'prev') },
    { tooltip: '播放/暂停', icon: play, iconActive: pause, click: () => mainWindow.webContents.send('global-shortcut', 'playpause') },
    { tooltip: '下一首', icon: next, click: () => mainWindow.webContents.send('global-shortcut', 'next') },
  ];
  mainWindow.setThumbarButtons(buttons);
}

function registerGlobalShortcuts(map) {
  globalShortcut.unregisterAll();
  for (const [combo, action] of Object.entries(map)) {
    try { globalShortcut.register(combo, () => mainWindow && mainWindow.webContents.send('global-shortcut', action)); }
    catch (e) { /* 组合键无效则跳过 */ }
  }
}

function createTray() {
  // 托盘失败绝不能阻塞主窗口（之前打包后 Tray 图标加载失败导致整个窗口不出现）
  try { tray = new Tray(ICO); }
  catch (e) { console.error('[Lumi] 托盘创建失败（主窗口不受影响）:', e && e.message); tray = null; return; }
  const mkMenu = () => Menu.buildFromTemplate([
    { label: '显示 / 隐藏', click: () => mainWindow.isVisible() ? mainWindow.hide() : mainWindow.show() },
    { type: 'separator' },
    { label: '播放 / 暂停', click: () => mainWindow.webContents.send('global-shortcut', 'playpause') },
    { label: '上一首', click: () => mainWindow.webContents.send('global-shortcut', 'prev') },
    { label: '下一首', click: () => mainWindow.webContents.send('global-shortcut', 'next') },
    { type: 'separator' },
    { label: '退出', click: () => { isQuiting = true; app.quit(); } },
  ]);
  tray.setToolTip('Lumi Music');
  tray.setContextMenu(mkMenu());
  tray.on('click', () => mainWindow.isVisible() ? mainWindow.hide() : (mainWindow.show(), mainWindow.focus()));
  tray.on('double-click', () => mainWindow.show());
}

function createLyricsWindow() {
  if (lyricsWindow) return;
  lyricsWindow = new BrowserWindow({
    width: 800, height: 90, frame: false, transparent: true, backgroundColor: '#00000000',
    alwaysOnTop: true, skipTaskbar: true, resizable: true, hasShadow: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.js') },
  });
  lyricsWindow.loadFile('lyrics.html');
  lyricsWindow.on('closed', () => { lyricsWindow = null; });
}

// ---------------- IPC ----------------
ipcMain.handle('dialog:openFolder', async () => {
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('dialog:openFiles', async () => {
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile', 'multiSelections'], filters: [{ name: '音频', extensions: [...AUDIO_EXT].map(e => e.slice(1)) }] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('fs:scanFolder', (e, dir) => scanFolder(dir));
ipcMain.handle('app:defaultSongs', () => {
  try { return fs.readdirSync(SONGS_DIR).filter(f => AUDIO_EXT.has(path.extname(f).toLowerCase())).map(f => path.join(SONGS_DIR, f)); }
  catch (e) { return []; }
});
ipcMain.handle('meta:get', (e, p) => getMeta(p));
ipcMain.handle('fs:readFile', (e, p) => { try { return fs.readFileSync(p, 'utf8'); } catch (err) { return null; } });
ipcMain.handle('fs:exists', (e, p) => { try { return fs.existsSync(p); } catch (err) { return false; } });
// 文件完整性校验：主进程侧先挡掉"不存在 / 是目录 / 大小为 0"三种异常
ipcMain.handle('fs:stat', (e, p) => {
  try {
    const st = fs.statSync(p);
    return { exists: true, isFile: st.isFile(), size: st.size };
  } catch (err) {
    return { exists: false, isFile: false, size: 0, error: err.code || err.message };
  }
});

ipcMain.on('win:setMini', (e, on) => {
  miniMode = !!on;
  if (!mainWindow) return;
  if (on) {
    mainWindow.setResizable(false);
    mainWindow.setAlwaysOnTop(true);
    mainWindow.setSize(360, 132);
    const [x, y] = mainWindow.getPosition();
    if (x < 0 || y < 0) mainWindow.center();
  } else {
    mainWindow.setResizable(true);
    mainWindow.setSize(1120, 740);
    mainWindow.setAlwaysOnTop(pinned);
    mainWindow.center();
  }
  mainWindow.webContents.send('mini-mode', on);
});
ipcMain.on('win:alwaysOnTop', (e, on) => { pinned = !!on; if (mainWindow) mainWindow.setAlwaysOnTop(pinned); });
ipcMain.on('win:minimizeTray', () => mainWindow && mainWindow.hide());
ipcMain.on('win:minimize', () => mainWindow && mainWindow.minimize());
ipcMain.on('win:maximize', () => mainWindow && (mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize()));
ipcMain.on('win:close', () => { if (!mainWindow) return; if (closeToTray) mainWindow.hide(); else { isQuiting = true; app.quit(); } });
ipcMain.on('win:setCloseToTray', (e, v) => { closeToTray = !!v; });
ipcMain.on('win:thumbarPlaying', (e, playing) => { /* 预留：切换 play/pause 图标 */ });

ipcMain.on('shortcuts:register', (e, map) => registerGlobalShortcuts(map || defaultShortcuts()));

// 主进程日志（渲染进程可通过 fs:log 把异常回传，统一写文件便于排查）
function writeLog(level, event, detail) {
  const d = new Date();
  const p2 = (n) => (n < 10 ? '0' + n : '' + n);
  const ts = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' +
    p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
  const line = ts + ' ' + level + ' ' + event + (detail ? ' ' + detail : '') + '\n';
  try {
    const dir = app.getPath('userData');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'lumi.log'), line, 'utf8');
  } catch (err) { /* 日志写盘失败不能影响主流程 */ }
  console.log('[Lumi]', line.trim());
}
ipcMain.handle('fs:log', (e, level, event, detail) => { writeLog(level, event, detail); return true; });

// 桌面歌词窗口控制
ipcMain.on('lyrics:show', (e, cfg) => {
  createLyricsWindow();
  if (lyricsWindow) {
    if (cfg && cfg.x != null) lyricsWindow.setPosition(Math.round(cfg.x), Math.round(cfg.y));
    lyricsWindow.show();
    if (cfg) lyricsWindow.webContents.send('lyrics:style', cfg);
  }
});
ipcMain.on('lyrics:hide', () => { if (lyricsWindow) lyricsWindow.hide(); });
ipcMain.on('lyrics:update', (e, data) => { if (lyricsWindow) lyricsWindow.webContents.send('lyrics:update', data); });
ipcMain.on('lyrics:style', (e, cfg) => { if (lyricsWindow) lyricsWindow.webContents.send('lyrics:style', cfg); });
ipcMain.on('lyrics:move', (e, x, y) => {
  if (lyricsWindow) { lyricsWindow.setPosition(Math.round(x), Math.round(y)); mainWindow && mainWindow.webContents.send('lyrics-moved', x, y); }
});

// ---------------- helpers ----------------
function scanFolder(dir) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > 12) return;
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const en of entries) {
      const full = path.join(d, en.name);
      try {
        if (en.isDirectory()) walk(full, depth + 1);
        else if (AUDIO_EXT.has(path.extname(en.name).toLowerCase())) out.push(full);
      } catch (e) { /* ignore */ }
    }
  };
  walk(dir, 0);
  return out;
}

// 单实例锁：重复双击不再多开，而是唤起已有窗口
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    createWindow();   // 窗口优先创建，托盘放后面且带保护
    createTray();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}

app.on('window-all-closed', () => { /* 留在托盘，不退出 */ });
app.on('before-quit', () => { isQuiting = true; });
app.on('will-quit', () => { globalShortcut.unregisterAll(); });
