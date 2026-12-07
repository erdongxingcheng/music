// src/controller/app-controller.js —— 应用总装配（Controller 层）
// 负责：创建各层实例、把视图动作接到模型、把模型变化推给视图。
// 所有业务分支都集中在这一层，模型和视图互不认识。
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const DEFAULT_CONFIG = {
    theme: 'dark', accent: '#7c6cff', volume: 0.8, muted: false, mode: 'loop',
    lastTrack: null, lastPos: 0,
    eq: { enabled: false, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    lyrics: { enabled: false, color: '#ffffff', size: 28, opacity: 90, position: null },
    mini: false, pin: false, deviceId: '', closeToTray: true,
    shortcuts: {
      'MediaPlayPause': 'playpause',
      'MediaPreviousTrack': 'prev',
      'MediaNextTrack': 'next',
      'CommandOrControl+Alt+Up': 'volup',
      'CommandOrControl+Alt+Down': 'voldown',
    },
  };

  function deepMerge(base, over) {
    const out = Object.assign({}, base, over || {});
    for (const k of Object.keys(base)) {
      if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
        out[k] = Object.assign({}, base[k], (over && over[k]) || {});
      }
    }
    return out;
  }

  class AppController {
    constructor() {
      this.cfg = deepMerge(DEFAULT_CONFIG, window.Store.get('config', {}));
      this.log = window.Logger;

      this.library = new window.Library();
      this.engine = new window.AudioEngine();
      this.queue = new window.PlayQueue();
      this.fsm = new window.PlayerStateMachine();
      this.lyrics = new window.Lyrics();
      this.view = new window.PlayerView();

      this.player = new window.PlayerController({
        engine: this.engine, queue: this.queue, fsm: this.fsm,
        view: this.view, library: this.library, config: this.cfg,
      });

      this.currentView = 'library';
      this.lastLyricIdx = -1;
      this.mini = false;
    }

    async boot() {
      this.log.info('应用启动', 'Lumi Music 初始化');
      this.view.bindHandlers(this._handlers());
      this._bindStatic();
      this._bindEngineExtra();
      this._applyConfig();
      this._renderSidebar();
      this.setView('library');
      this.view.startViz(
        () => this.engine.freqBins,
        (arr) => this.engine.getFrequencies(arr)
      );

      // 日志订阅：把日志实时推到界面面板，答辩时可现场演示
      this.log.onLine(rec => this.view.appendLog(rec.text));
      this.log.lines.slice(-30).forEach(r => this.view.appendLog(r.text));

      // 首次启动自动载入内置歌曲；同时清理已不存在的历史曲目（文件被删/移动后不留死条目）
      this._pruneMissing();
      if (this.library.tracks.length === 0) {
        const n = await this.library.loadDefaults();
        this.log.info('载入内置歌曲', n + ' 首');
        this._renderSidebar();
        this.setView('library');
      }
      this._refreshList();

      // 封面不落盘（base64 太占配额），启动后异步回填，回填完再刷一次列表
      this.library.hydrateCovers().then(() => this._refreshList());
      if (this.cfg.lastTrack && this.library.byPath[this.cfg.lastTrack]) {
        const t = this.library.byPath[this.cfg.lastTrack];
        this.queue.replaceAll(this.library.visibleTracks(), t.path);
        try {
          this.engine.load(t);
          this.fsm.fire('OPEN', t.path);
          this.view.updateNowPlaying(t);
          if (this.cfg.lastPos) {
            this.engine.el.addEventListener('loadedmetadata', () => {
              this.engine.seek(this.cfg.lastPos);
              this.view.updateProgress(this.cfg.lastPos, this.engine.duration);
            }, { once: true });
          }
          this._refreshList();
          this.log.info('恢复上次曲目', t.title + ' @' + Math.floor(this.cfg.lastPos) + 's');
        } catch (e) { this.log.warn('恢复上次曲目失败', e.message); }
      }

      // 初始状态同步给视图（空列表时按钮禁用）
      this.view.applyState(this.fsm.state, this.queue.isEmpty);
      this.view.updateVolume(this.cfg.volume, this.cfg.muted);
      window.lumi.registerShortcuts(this.cfg.shortcuts);
      this.log.info('应用就绪', '曲库 ' + this.library.tracks.length + ' 首');
    }

    // ---------------- 视图动作表 ----------------
    _handlers() {
      return {
        onPlayTrack: (i, list) => {
          // 列表刷新与歌词加载由 onTrackChange 统一触发，这里只发起播放
          this.player.playAt(i, list);
        },
        onSelectView: (v) => this.setView(v),
        onAddToPlaylist: (t) => this._addToPlaylist(t),
        onBlacklist: (t) => { this.library.addBlacklist(t.path); this.log.info('加入黑名单', t.title); this._refreshList(); this._renderSidebar(); },
        onUnblacklist: (t) => { this.library.removeBlacklist(t.path); this.log.info('移出黑名单', t.title); this._refreshList(); this._renderSidebar(); },
        onDeletePlaylist: (name) => {
          if (confirm('删除歌单「' + name + '」？')) {
            this.library.deletePlaylist(name);
            if (this.currentView === name) this.setView('library');
            this._renderSidebar(); this._refreshList();
          }
        },
        onRenamePlaylist: (name) => {
          const nn = prompt('重命名歌单：', name);
          if (nn) { this.library.renamePlaylist(name, nn); this._renderSidebar(); this._refreshList(); }
        },
        onLyricSeek: (sec) => this.player.seekTo(sec),
      };
    }

    // ---------------- 静态控件绑定 ----------------
    _bindStatic() {
      const P = this.player;

      // 标题栏
      $('btnMin').onclick = () => window.lumi.send('win:minimize');
      $('btnMax').onclick = () => window.lumi.send('win:maximize');
      $('btnClose').onclick = () => window.lumi.send('win:close');
      $('btnTheme').onclick = () => {
        this.cfg.theme = this.cfg.theme === 'dark' ? 'light' : 'dark';
        this.view.applyTheme(this.cfg.theme, this.cfg.accent);
        window.Store.set('config', this.cfg);
        this.log.info('切换主题', this.cfg.theme);
      };
      $('btnSettings').onclick = () => $('settingsPanel').classList.toggle('hidden');

      // 侧边栏导入
      $('btnAddFolder').onclick = async () => {
        const dir = await window.lumi.openFolder();
        if (!dir) return;
        this.view.toast('正在扫描：' + dir);
        const n = await this.library.scanFolder(dir);
        this.view.toast(n ? '已导入 ' + n + ' 首' : '未找到音频文件');
        this._renderSidebar(); this.setView('library');
      };
      $('btnAddFiles').onclick = async () => {
        const files = await window.lumi.openFiles();
        if (!files || !files.length) return;
        const n = await this.library.addFiles(files);
        this.view.toast('已添加 ' + n + ' 首');
        this._renderSidebar(); this.setView('library');
      };
      $('btnScanDefault').onclick = async () => {
        const n = await this.library.loadDefaults();
        this.view.toast('内置歌曲 ' + n + ' 首');
        this._renderSidebar(); this.setView('library');
      };
      $('btnNewPlaylist').onclick = () => {
        const name = prompt('新歌单名称：');
        if (name && this.library.createPlaylist(name)) { this._renderSidebar(); this.log.info('新建歌单', name); }
      };
      document.querySelectorAll('.nav-item').forEach(it => {
        it.onclick = () => this.setView(it.dataset.view);
      });
      $('search').oninput = () => this._refreshList();

      // 播放控制（全部走控制器，不直接碰 engine）
      $('btnPlay').onclick = () => P.toggle();
      $('btnPrev').onclick = () => P.prev();
      $('btnNext').onclick = () => P.next(true);
      $('btnMode').onclick = () => { P.cycleMode(); this._refreshList(); };

      // 进度条：拖动时暂停刷新，松手才定位
      const seekEl = $('seek');
      seekEl.oninput = () => P.seekByRatio(seekEl.value / 1000);
      $('miniSeek').oninput = () => P.seekByRatio($('miniSeek').value / 1000);

      // 音量
      $('vol').oninput = () => P.setVolume($('vol').value / 100);
      $('btnMute').onclick = () => P.toggleMute();

      // 迷你窗
      $('btnMini').onclick = () => { this.mini = !this.mini; window.lumi.setMini(this.mini); };
      $('mPlay').onclick = () => P.toggle();
      $('mPrev').onclick = () => P.prev();
      $('mNext').onclick = () => P.next(true);
      $('mExpand').onclick = () => { this.mini = false; window.lumi.setMini(false); };

      // 置顶 / 频谱 / 面板
      $('btnPin').onclick = () => {
        this.cfg.pin = !this.cfg.pin;
        $('btnPin').classList.toggle('active', this.cfg.pin);
        window.lumi.send('win:alwaysOnTop', this.cfg.pin);
        window.Store.set('config', this.cfg);
      };
      $('btnViz').onclick = () => {
        const on = !this.view.vizOn;
        this.view.toggleViz(on);
        $('btnViz').classList.toggle('active', on);
      };
      $('btnEq').onclick = () => $('eqPanel').classList.toggle('hidden');
      document.querySelectorAll('[data-close]').forEach(b => {
        b.onclick = () => $(b.dataset.close).classList.add('hidden');
      });

      // 歌词
      $('btnLyrics').onclick = () => this._toggleDesktopLyrics();

      // 日志面板操作
      $('btnCopyLog').onclick = () => {
        const txt = this.log.dump();
        navigator.clipboard.writeText(txt).then(() => this.view.toast('日志已复制到剪贴板'));
      };
      $('btnClearLog').onclick = () => {
        this.log.clear();
        if (this.view.dom.logBox) this.view.dom.logBox.innerHTML = '';
        this.log.info('日志已清空', '');
      };

      this._bindEq();
      this._bindSettings();

      // 应用菜单与全局快捷键（实验要求）
      this._bindAppMenuEvents();
    }

    _bindEngineExtra() {
      this.engine.on('time', (t) => this._onTime(t));

      // 曲目切换：列表高亮 + 歌词重载，由控制器统一编排（视图不自己判断）
      this.player.onTrackChange((track) => {
        this._refreshList();
        this._loadLyrics(track);
        this._saveLast();
      });

      this.engine.on('play', () => {
        if (this.cfg.deviceId) this.engine.setSink(this.cfg.deviceId);
        window.lumi.thumbarPlaying && window.lumi.thumbarPlaying(true);
      });
      this.engine.on('pause', () => {
        this._saveLast();
        window.lumi.thumbarPlaying && window.lumi.thumbarPlaying(false);
      });
      // 外层（迷你窗）按钮同步状态
      this.fsm.onChange(() => {
        const playing = this.fsm.is(window.PlayerState.PLAYING);
        const mp = $('mPlay'); if (mp) mp.textContent = playing ? '⏸' : '▶';
      });
    }

    _onTime(t) {
      if (!this.lyrics.has) return;
      const r = this.lyrics.at(t * 1000);
      if (r.index !== this.lastLyricIdx) {
        this.lastLyricIdx = r.index;
        this.view.renderLyrics(this.lyrics.lines, r.index);
        if (this.cfg.lyrics.enabled && r.text) {
          window.lumi.lyrics.update({ text: r.text, sub: r.sub });
        }
      }
      // 定期把播放位置写入配置，用于下次恢复
      this._tick = (this._tick || 0) + 1;
      if (this._tick % 20 === 0) this._saveLast();
    }

    // ---------------- 视图切换与列表 ----------------
    setView(view) {
      this.currentView = view;
      document.querySelectorAll('.nav-item').forEach(it => {
        it.classList.toggle('active', it.dataset.view === view);
      });
      this._refreshList();
    }

    _currentList() {
      const q = ($('search').value || '').trim();
      if (q) return this.library.search(q);
      if (this.currentView === 'blacklist') {
        return this.library.blacklist.map(p => this.library.byPath[p]).filter(Boolean);
      }
      if (this.currentView === 'library') return this.library.visibleTracks();
      return this.library.tracksOfPlaylist(this.currentView);
    }

    _refreshList() {
      const list = this._currentList();
      const q = ($('search').value || '').trim();
      const cur = this.queue.current;

      // 队列同步策略：只有当新列表包含当前曲目（或当前无曲目）时才整体替换队列。
      // 否则（如搜索把正在播的歌过滤掉了）保留原队列，避免 index 被重置为 -1 打断播放。
      if (!cur || list.some(t => t.path === cur.path)) {
        this.queue.replaceAll(list, cur ? cur.path : null);
      }
      this.queue.setMode(this.cfg.mode);

      this.view.renderList(list, cur, this.currentView, q);
      this.view.applyState(this.fsm.state, this.queue.isEmpty);
    }

    _renderSidebar() {
      this.view.renderSidebar(
        this.library.visibleTracks().length,
        this.library.blacklist.length,
        this.library.playlists,
        this.currentView
      );
    }

    _addToPlaylist(t) {
      const names = Object.keys(this.library.playlists);
      const name = prompt('加入歌单（输入已有或新名称）：\n' + (names.join('、') || '（暂无歌单）'));
      if (!name) return;
      if (!this.library.playlists[name]) this.library.createPlaylist(name);
      this.library.addToPlaylist(name, t.path);
      this._renderSidebar();
      this.view.toast('已加入「' + name + '」');
    }

    // ---------------- 歌词 ----------------
    async _loadLyrics(track) {
      this.lyrics.clear();
      this.lastLyricIdx = -1;
      if (!track) { this.view.renderLyrics([], -1); return; }
      this.view.renderLyrics([], -1);
      const lrcPath = track.path.replace(/\.[^.]+$/, '.lrc');
      try {
        if (await window.lumi.fileExists(lrcPath)) {
          const txt = await window.lumi.readFile(lrcPath);
          if (txt) {
            this.lyrics.load(txt);
            this.log.info('加载歌词', lrcPath + ' 共 ' + this.lyrics.lines.length + ' 行');
          }
        }
      } catch (e) {
        this.log.warn('歌词加载失败', e.message);
      }
      this.view.renderLyrics(this.lyrics.lines, -1);
      if (this.cfg.lyrics.enabled) this._showDesktopLyrics();
    }

    _toggleDesktopLyrics() {
      this.cfg.lyrics.enabled = !this.cfg.lyrics.enabled;
      window.Store.set('config', this.cfg);
      $('btnLyrics').classList.toggle('active', this.cfg.lyrics.enabled);
      if (this.cfg.lyrics.enabled) this._showDesktopLyrics();
      else window.lumi.lyrics.hide();
      this.log.info('桌面歌词', this.cfg.lyrics.enabled ? '开启' : '关闭');
    }

    _showDesktopLyrics() {
      $('btnLyrics').classList.add('active');
      const c = this.cfg.lyrics;
      window.lumi.lyrics.show({
        color: c.color, size: c.size, opacity: c.opacity / 100,
        align: 'center', x: c.position && c.position.x, y: c.position && c.position.y,
      });
      if (this.queue.current && this.lyrics.has) {
        const r = this.lyrics.at(this.engine.time * 1000);
        window.lumi.lyrics.update({ text: r.text, sub: r.sub });
      }
    }

    // ---------------- EQ ----------------
    _bindEq() {
      this.view.buildEqSliders(window.EQ_FREQS, this.cfg.eq.bands, (i, val) => {
        this.cfg.eq.bands[i] = val;
        this.engine.setEQ(this.cfg.eq.enabled ? this.cfg.eq.bands : this.cfg.eq.bands.map(() => 0));
        window.Store.set('config', this.cfg);
      });
      $('eqEnable').onchange = () => {
        this.cfg.eq.enabled = $('eqEnable').checked;
        this.engine.setEQ(this.cfg.eq.enabled ? this.cfg.eq.bands : this.cfg.eq.bands.map(() => 0));
        window.Store.set('config', this.cfg);
        this.log.info('均衡器', this.cfg.eq.enabled ? '开启' : '关闭');
      };
      document.querySelectorAll('.eq-presets button').forEach(btn => {
        btn.onclick = () => {
          const bands = this.engine.applyPreset(btn.dataset.preset);
          if (!bands) return;
          this.cfg.eq.bands = bands.slice();
          this.cfg.eq.enabled = btn.dataset.preset !== 'none';
          $('eqEnable').checked = this.cfg.eq.enabled;
          this.engine.setEQ(bands);
          this.view.syncEqSliders(bands);
          document.querySelectorAll('.eq-presets button').forEach(x => x.classList.toggle('active', x === btn));
          window.Store.set('config', this.cfg);
          this.log.info('EQ 预设', btn.dataset.preset);
        };
      });
    }

    // ---------------- 设置 ----------------
    _bindSettings() {
      $('setTheme').onchange = () => {
        this.cfg.theme = $('setTheme').value;
        this.view.applyTheme(this.cfg.theme, this.cfg.accent);
        window.Store.set('config', this.cfg);
      };
      $('setAccent').oninput = () => {
        this.cfg.accent = $('setAccent').value;
        document.documentElement.style.setProperty('--accent', this.cfg.accent);
        window.Store.set('config', this.cfg);
      };
      $('setLyricsDefault').onchange = () => {
        this.cfg.lyrics.enabled = $('setLyricsDefault').checked;
        window.Store.set('config', this.cfg);
        if (this.cfg.lyrics.enabled) this._showDesktopLyrics();
        else window.lumi.lyrics.hide();
      };
      $('setLyricsSize').oninput = () => {
        this.cfg.lyrics.size = +$('setLyricsSize').value;
        $('lyricsSizeVal').textContent = this.cfg.lyrics.size;
        this._pushLyricsStyle();
      };
      $('setLyricsColor').oninput = () => {
        this.cfg.lyrics.color = $('setLyricsColor').value;
        this._pushLyricsStyle();
      };
      $('setLyricsOpacity').oninput = () => {
        this.cfg.lyrics.opacity = +$('setLyricsOpacity').value;
        $('lyricsOpacityVal').textContent = this.cfg.lyrics.opacity;
        this._pushLyricsStyle();
      };
      $('btnApplyShortcuts').onclick = () => {
        const map = {};
        const pairs = [
          ['hkPlay', 'playpause'], ['hkPrev', 'prev'], ['hkNext', 'next'],
          ['hkVolUp', 'volup'], ['hkVolDown', 'voldown'],
        ];
        pairs.forEach(([id, action]) => {
          const v = $(id).value.trim();
          if (v) map[v] = action;
        });
        this.cfg.shortcuts = map;
        window.Store.set('config', this.cfg);
        window.lumi.registerShortcuts(map);
        this.view.toast('快捷键已应用');
        this.log.info('更新快捷键', Object.keys(map).join(' / '));
      };
      $('btnRescan').onclick = async () => {
        const n = await this.library.loadDefaults();
        this.view.toast('已刷新内置歌曲 ' + n + ' 首');
        this._renderSidebar(); this._refreshList();
      };
      $('setCloseToTray').onchange = () => {
        this.cfg.closeToTray = $('setCloseToTray').checked;
        window.Store.set('config', this.cfg);
        window.lumi.send('win:setCloseToTray', this.cfg.closeToTray);
      };

      // 输出设备枚举
      const refreshDevices = async () => {
        try {
          if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
          const devs = await navigator.mediaDevices.enumerateDevices();
          const sel = $('setDevice');
          const cur = this.cfg.deviceId || '';
          sel.innerHTML = '<option value="">系统默认</option>' + devs
            .filter(d => d.kind === 'audiooutput')
            .map(d => '<option value="' + d.deviceId + '"' + (d.deviceId === cur ? ' selected' : '') + '>' +
              (d.label || ('设备 ' + d.deviceId.slice(0, 6))) + '</option>')
            .join('');
        } catch (e) {
          this.log.warn('枚举输出设备失败', e.message);
        }
      };
      $('btnRefreshDevices').onclick = async () => {
        try { await navigator.mediaDevices.getUserMedia({ audio: true }); }
        catch (e) { this.log.warn('获取音频权限失败', e.message); }
        await refreshDevices();
        this.view.toast('已刷新输出设备');
      };
      $('setDevice').onchange = async () => {
        this.cfg.deviceId = $('setDevice').value;
        window.Store.set('config', this.cfg);
        const ok = await this.engine.setSink(this.cfg.deviceId);
        this.log.info('切换输出设备', this.cfg.deviceId || '系统默认');
        if (!ok) this.view.showError('该输出设备不可用，已回退到系统默认');
      };
      refreshDevices();
    }

    _pushLyricsStyle() {
      const c = this.cfg.lyrics;
      window.lumi.lyrics.setStyle({ color: c.color, size: c.size, opacity: c.opacity / 100, align: 'center' });
      window.Store.set('config', this.cfg);
    }

    // ---------------- 应用菜单 / 快捷键事件 ----------------
    _bindAppMenuEvents() {
      // 主进程菜单栏发的指令
      window.lumi.onMenuAction && window.lumi.onMenuAction((action) => {
        this.log.info('菜单操作', action);
        switch (action) {
          case 'open-files': $('btnAddFiles').click(); break;
          case 'open-folder': $('btnAddFolder').click(); break;
          case 'playpause': this.player.toggle(); break;
          case 'stop': this.player.stop(); break;
          case 'prev': this.player.prev(); break;
          case 'next': this.player.next(true); break;
          case 'volup': this.player.setVolume(this.cfg.volume + 0.05); break;
          case 'voldown': this.player.setVolume(this.cfg.volume - 0.05); break;
          case 'toggle-lyrics': this._toggleDesktopLyrics(); break;
          case 'toggle-theme': $('btnTheme').click(); break;
          case 'show-log': $('logPanel').classList.toggle('hidden'); break;
          case 'about': this._showAbout(); break;
          default: break;
        }
      });

      // 渲染进程内快捷键（空格 / Ctrl+O），与主进程菜单共享同一套动作
      window.addEventListener('keydown', (e) => {
        const tag = (e.target && e.target.tagName || '').toLowerCase();
        const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
        if (e.code === 'Space' && !typing) {
          e.preventDefault();
          this.player.toggle();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
          e.preventDefault();
          $('btnAddFiles').click();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
          e.preventDefault();
          $('logPanel').classList.toggle('hidden');
          return;
        }
        if (e.key === 'Escape') {
          ['eqPanel', 'settingsPanel', 'logPanel'].forEach(id => {
            const el = $(id); if (el) el.classList.add('hidden');
          });
        }
      });

      // 主进程全局快捷键 / 托盘 / 任务栏缩略图按钮
      window.lumi.onGlobalShortcut((a) => {
        switch (a) {
          case 'playpause': this.player.toggle(); break;
          case 'next': this.player.next(true); break;
          case 'prev': this.player.prev(); break;
          case 'volup': this.player.setVolume(this.cfg.volume + 0.05); break;
          case 'voldown': this.player.setVolume(this.cfg.volume - 0.05); break;
          default: break;
        }
      });
      window.lumi.onMiniMode((on) => { this.mini = on; this.view.setMini(on); });
      window.lumi.onLyricsMoved((x, y) => {
        this.cfg.lyrics.position = { x, y };
        window.Store.set('config', this.cfg);
      });
    }

    _showAbout() {
      alert('Lumi Music 1.0.0\n桌面音频播放器 · 智能软件工程实验三\n\n' +
        '技术栈：Electron 31 + Web Audio API + 自研 ID3v2 解析\n' +
        '架构：MVC 三层 + 有限状态机\n' +
        '快捷键：空格 播放/暂停，Ctrl+O 打开文件，Ctrl+L 日志');
    }

    // ---------------- 配置恢复 ----------------
    _applyConfig() {
      this.view.applyTheme(this.cfg.theme, this.cfg.accent);
      this.player.setVolume(this.cfg.volume);
      this.engine.setMuted(this.cfg.muted);
      this.view.updateVolume(this.cfg.volume, this.cfg.muted);
      this.player.setMode(this.cfg.mode, true);
      if (this.cfg.pin) { $('btnPin').classList.add('active'); window.lumi.setAlwaysOnTop(true); }
      $('setTheme').value = this.cfg.theme;
      $('setAccent').value = this.cfg.accent;
      $('setCloseToTray').checked = this.cfg.closeToTray !== false;
      $('setLyricsDefault').checked = !!this.cfg.lyrics.enabled;
      $('setLyricsSize').value = this.cfg.lyrics.size;
      $('lyricsSizeVal').textContent = this.cfg.lyrics.size;
      $('setLyricsColor').value = this.cfg.lyrics.color;
      $('setLyricsOpacity').value = this.cfg.lyrics.opacity;
      $('lyricsOpacityVal').textContent = this.cfg.lyrics.opacity;
      $('eqEnable').checked = !!this.cfg.eq.enabled;
      this.engine.setEQ(this.cfg.eq.enabled ? this.cfg.eq.bands : this.cfg.eq.bands.map(() => 0));
      if (this.cfg.lyrics.enabled) setTimeout(() => this._showDesktopLyrics(), 600);
      window.lumi.send('win:setCloseToTray', this.cfg.closeToTray !== false);
    }

    _saveLast() {
      const t = this.queue.current;
      if (!t) return;
      this.cfg.lastTrack = t.path;
      this.cfg.lastPos = this.engine.time || 0;
      window.Store.set('config', this.cfg);
    }

    // 启动时校验曲库中每条记录的文件是否仍在，剔除失效条目
    // —— 这是"文件不存在"异常的前置防线，避免用户点到坏条目光弹错
    async _pruneMissing() {
      const before = this.library.tracks.length;
      if (!before) return;
      const kept = [];
      for (const t of this.library.tracks) {
        try {
          const st = await window.lumi.statFile(t.path);
          if (st && st.exists && st.isFile && st.size > 0) kept.push(t);
        } catch (e) { /* 校验失败按失效处理 */ }
      }
      if (kept.length !== before) {
        this.library.tracks = kept;
        this.library.byPath = {};
        kept.forEach(t => { this.library.byPath[t.path] = t; });
        this.library.save();
        this.log.warn('清理失效曲目', '移除 ' + (before - kept.length) + ' 条，剩余 ' + kept.length + ' 条');
      }
    }
  }

  window.AppController = AppController;

  async function boot() {
    try {
      const app = new AppController();
      window.APP = app;   // 挂到全局便于调试与自动化测试
      await app.boot();
    } catch (e) {
      console.error('[Lumi] 启动失败', e);
      const t = document.getElementById('toast');
      if (t) { t.textContent = '⚠ 启动失败：' + e.message; t.classList.add('show', 'error'); }
      if (window.Logger) window.Logger.error('启动失败', e.message + '\n' + (e.stack || ''));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();