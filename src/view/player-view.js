// src/view/player-view.js —— 主界面视图（View 层）
// 铁律：本文件不写任何业务判断，不做任何状态决策。
// 它只做两件事：把 DOM 事件上报给控制器；把控制器给的数据画到界面上。
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const DEFAULT_COVER = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#2c2c46"/><text x="100" y="118" font-size="70" text-anchor="middle" fill="#7c6cff">♪</text></svg>');

  function fmt(sec) {
    if (!sec || !isFinite(sec)) return '0:00';
    sec = Math.floor(sec);
    const m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  function fmtMs(ms) { return fmt((ms || 0) / 1000); }
  function escapeHtml(s) {
    return (s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  class PlayerView {
    constructor() {
      this.h = {};          // 控制器注入的动作回调
      this.currentTrack = null;
      this.vizOn = true;
      this.dom = {};
      this._cache();
    }

    _cache() {
      this.dom = {
        trackBody: $('trackBody'), viewTitle: $('viewTitle'), search: $('search'),
        libCount: $('libCount'), blCount: $('blCount'), playlistList: $('playlistList'),
        pbCover: $('pbCover'), pbTitle: $('pbTitle'), pbArtist: $('pbArtist'),
        btnPlay: $('btnPlay'), btnMode: $('btnMode'), curTime: $('curTime'),
        seek: $('seek'), durTime: $('durTime'), vol: $('vol'), btnMute: $('btnMute'),
        npCover: $('npCover'), viz: $('viz'), lyricsBox: $('lyricsBox'),
        miniCover: $('miniCover'), miniTitle: $('miniTitle'), miniArtist: $('miniArtist'),
        miniSeek: $('miniSeek'), stateBadge: $('stateBadge'), emptyHint: $('emptyHint'),
        logBox: $('logBox'),
      };
    }

    // 控制器把动作表交给视图
    bindHandlers(h) { this.h = h; }

    // ---------- 状态驱动界面（核心：按钮可用性完全由状态决定） ----------
    applyState(state, isEmpty) {
      const S = window.PlayerState;
      const playBtn = this.dom.btnPlay;
      const mPlay = $('mPlay');
      const playing = state === S.PLAYING;
      const hasTrack = state !== S.IDLE;

      // 播放按钮图标
      if (playBtn) playBtn.textContent = playing ? '⏸' : '▶';
      if (mPlay) mPlay.textContent = playing ? '⏸' : '▶';

      // 状态徽标（实验要求：状态可见）
      if (this.dom.stateBadge) {
        this.dom.stateBadge.textContent = window.STATE_LABEL[state] || state;
        this.dom.stateBadge.dataset.state = state;
      }

      // 空列表时禁用播放/上一首/下一首/进度，避免用户点了没反应
      const disableTransport = isEmpty;
      ['btnPlay', 'btnPrev', 'btnNext'].forEach(id => {
        const b = $(id); if (b) b.disabled = disableTransport;
      });
      if (this.dom.seek) this.dom.seek.disabled = disableTransport || !hasTrack;
      if (this.dom.btnMode) this.dom.btnMode.disabled = disableTransport;

      // 未载入曲目时进度条归零
      if (!hasTrack) {
        if (this.dom.curTime) this.dom.curTime.textContent = '0:00';
        if (this.dom.seek) this.dom.seek.value = 0;
      }
      document.body.dataset.playState = state;
    }

    // ---------- 列表 ----------
    renderList(list, currentTrack, view, searchTerm) {
      this.currentTrack = currentTrack;
      if (this.dom.viewTitle) {
        this.dom.viewTitle.textContent = searchTerm ? '搜索：' + searchTerm : (
          view === 'library' ? '音乐库' : view === 'blacklist' ? '黑名单' : view);
      }
      const body = this.dom.trackBody;
      if (!body) return;
      body.innerHTML = '';
      if (this.dom.emptyHint) {
        this.dom.emptyHint.style.display = list.length ? 'none' : 'block';
        // 空态文案要区分"搜不到"和"真的没有歌"，否则会误导用户去导入音乐
        if (!list.length) {
          this.dom.emptyHint.textContent = searchTerm
            ? '没有找到与「' + searchTerm + '」相关的歌曲，换个关键词试试。'
            : '还没有歌曲，点击左侧「＋ 文件夹」导入你的音乐，或点「内置歌曲」体验。';
        }
      }

      list.forEach((t, i) => {
        const row = document.createElement('div');
        const isCur = currentTrack && t.path === currentTrack.path;
        row.className = 'track-row' + (isCur ? ' playing' : '');
        row.dataset.index = i;
        const isBl = view === 'blacklist';
        row.innerHTML =
          '<span class="c-idx">' + (i + 1) + '</span>' +
          '<img class="c-cover" src="' + (t.cover || DEFAULT_COVER) + '" alt="" />' +
          '<span class="c-title">' + escapeHtml(t.title) + '</span>' +
          '<span class="c-artist">' + escapeHtml(t.artist) + '</span>' +
          '<span class="c-album">' + escapeHtml(t.album) + '</span>' +
          '<span class="c-dur">' + fmtMs(t.duration) + '</span>' +
          '<span class="c-act">' +
          (isBl
            ? '<button data-act="unbl" title="移出黑名单">✓</button>'
            : '<button data-act="pl" title="加入歌单">＋</button><button data-act="bl" title="加入黑名单">⛔</button>') +
          '</span>';
        // 双击播放（实验要求）
        row.ondblclick = () => this.h.onPlayTrack && this.h.onPlayTrack(i, list);
        const pl = row.querySelector('[data-act="pl"]');
        if (pl) pl.onclick = (e) => { e.stopPropagation(); this.h.onAddToPlaylist && this.h.onAddToPlaylist(t); };
        const bl = row.querySelector('[data-act="bl"]');
        if (bl) bl.onclick = (e) => { e.stopPropagation(); this.h.onBlacklist && this.h.onBlacklist(t); };
        const unbl = row.querySelector('[data-act="unbl"]');
        if (unbl) unbl.onclick = (e) => { e.stopPropagation(); this.h.onUnblacklist && this.h.onUnblacklist(t); };
        body.appendChild(row);
      });
    }

    renderSidebar(libCount, blCount, playlists, currentView) {
      if (this.dom.libCount) this.dom.libCount.textContent = libCount;
      if (this.dom.blCount) this.dom.blCount.textContent = blCount;
      const wrap = this.dom.playlistList;
      if (!wrap) return;
      wrap.innerHTML = '';
      Object.keys(playlists || {}).forEach(name => {
        const row = document.createElement('div');
        row.className = 'playlist-item' + (currentView === name ? ' active' : '');
        row.innerHTML = '<span>' + escapeHtml(name) + ' (' + playlists[name].length + ')</span>';
        row.onclick = () => this.h.onSelectView && this.h.onSelectView(name);
        const ren = document.createElement('span');
        ren.className = 'pi-del'; ren.textContent = '✎';
        ren.onclick = (e) => { e.stopPropagation(); this.h.onRenamePlaylist && this.h.onRenamePlaylist(name); };
        const del = document.createElement('span');
        del.className = 'pi-del'; del.textContent = '🗑';
        del.onclick = (e) => { e.stopPropagation(); this.h.onDeletePlaylist && this.h.onDeletePlaylist(name); };
        row.appendChild(ren); row.appendChild(del);
        wrap.appendChild(row);
      });
    }

    // ---------- 正在播放 ----------
    updateNowPlaying(t) {
      if (!t) return;
      this.currentTrack = t;
      const cv = t.cover || DEFAULT_COVER;
      if (this.dom.pbCover) this.dom.pbCover.src = cv;
      if (this.dom.npCover) this.dom.npCover.src = cv;
      if (this.dom.pbTitle) this.dom.pbTitle.textContent = t.title || '未知标题';
      if (this.dom.pbArtist) this.dom.pbArtist.textContent = t.artist || '未知歌手';
      if (this.dom.miniCover) this.dom.miniCover.src = cv;
      if (this.dom.miniTitle) this.dom.miniTitle.textContent = t.title || '';
      if (this.dom.miniArtist) this.dom.miniArtist.textContent = t.artist || '';
      if (this.dom.durTime) this.dom.durTime.textContent = fmtMs(t.duration);
    }

    // ---------- 进度 / 音量 ----------
    updateProgress(t, d) {
      if (this.dom.curTime) this.dom.curTime.textContent = fmt(t);
      if (d) {
        const ratio = Math.max(0, Math.min(1, t / d)) * 1000;
        if (this.dom.seek && document.activeElement !== this.dom.seek) this.dom.seek.value = ratio;
        if (this.dom.miniSeek) this.dom.miniSeek.value = ratio;
      }
    }
    updateDuration(d) {
      if (this.dom.durTime) this.dom.durTime.textContent = fmt(d);
    }
    updateVolume(v, muted) {
      if (this.dom.vol) this.dom.vol.value = Math.round(v * 100);
      if (this.dom.btnMute) this.dom.btnMute.textContent = muted ? '🔇' : '🔊';
    }
    setMode(label) { if (this.dom.btnMode) this.dom.btnMode.textContent = label; }

    // ---------- 主题 ----------
    applyTheme(theme, accent) {
      document.body.className = (document.body.className || '')
        .replace(/theme-\w+/g, '').trim() + ' theme-' + theme;
      document.documentElement.style.setProperty('--accent', accent);
    }

    // ---------- 提示 ----------
    toast(msg) {
      const t = $('toast');
      if (!t) return;
      t.textContent = msg;
      t.classList.add('show');
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
    }

    // 异常提示：给出人话 + 不阻断程序
    showError(msg) {
      const t = $('toast');
      if (t) {
        t.textContent = '⚠ ' + msg;
        t.classList.add('show', 'error');
        clearTimeout(this._errTimer);
        this._errTimer = setTimeout(() => { t.classList.remove('show', 'error'); }, 3200);
      }
      // 同时在日志面板高亮一条，便于排查
      this.appendLog('ERROR ' + msg);
    }

    // ---------- 日志面板 ----------
    appendLog(text) {
      const box = this.dom.logBox;
      if (!box) return;
      const div = document.createElement('div');
      div.className = 'log-line' + (/ERROR/.test(text) ? ' err' : /WARN/.test(text) ? ' warn' : '');
      div.textContent = text;
      box.appendChild(div);
      while (box.children.length > 200) box.removeChild(box.firstChild);
      box.scrollTop = box.scrollHeight;
    }

    // ---------- 歌词 ----------
    renderLyrics(lines, activeIdx) {
      const box = this.dom.lyricsBox;
      if (!box) return;
      box.innerHTML = '';
      if (!lines || !lines.length) {
        box.innerHTML = '<div class="lyric-line center">暂无歌词</div>';
        return;
      }
      lines.forEach((ln, i) => {
        const d = document.createElement('div');
        d.className = 'lyric-line' + (i === activeIdx ? ' active' : '');
        d.textContent = ln.text || '…';
        d.onclick = () => this.h.onLyricSeek && this.h.onLyricSeek(ln.time / 1000);
        box.appendChild(d);
      });
      const active = box.querySelector('.active');
      if (active) active.scrollIntoView({ block: 'center' });
    }

    // ---------- 频谱 ----------
    startViz(getBins, getData) {
      const cv = this.dom.viz;
      if (!cv) return;
      const ctx = cv.getContext('2d');
      const resize = () => { cv.width = cv.clientWidth || 240; cv.height = cv.clientHeight || 120; };
      resize();
      window.addEventListener('resize', resize);
      const loop = () => {
        requestAnimationFrame(loop);
        if (!this.vizOn) { ctx.clearRect(0, 0, cv.width, cv.height); return; }
        const bins = getBins();
        if (!bins) { ctx.clearRect(0, 0, cv.width, cv.height); return; }
        const data = new Uint8Array(bins);
        getData(data);
        ctx.clearRect(0, 0, cv.width, cv.height);
        const n = 48, step = Math.floor(bins / n) || 1, bw = cv.width / n;
        const acc = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#7c6cff';
        for (let i = 0; i < n; i++) {
          let v = 0;
          for (let j = 0; j < step; j++) v += data[i * step + j] || 0;
          v /= step;
          const h = (v / 255) * cv.height;
          ctx.fillStyle = acc;
          ctx.globalAlpha = 0.35 + (v / 255) * 0.65;
          ctx.fillRect(i * bw + 1, cv.height - h, bw - 2, h);
        }
        ctx.globalAlpha = 1;
      };
      loop();
    }

    toggleViz(on) { this.vizOn = on; }

    // ---------- EQ 面板 ----------
    buildEqSliders(freqs, bands, onChange) {
      const wrap = $('eqSliders');
      if (!wrap) return;
      wrap.innerHTML = '';
      freqs.forEach((f, i) => {
        const b = document.createElement('div');
        b.className = 'eq-band';
        const inp = document.createElement('input');
        inp.type = 'range'; inp.min = -12; inp.max = 12; inp.step = 1;
        inp.value = bands[i] || 0;
        inp.oninput = () => onChange(i, parseInt(inp.value, 10));
        const lab = document.createElement('span');
        lab.textContent = f >= 1000 ? (f / 1000) + 'k' : f;
        b.appendChild(inp); b.appendChild(lab); wrap.appendChild(b);
      });
    }
    syncEqSliders(bands) {
      const wrap = $('eqSliders');
      if (!wrap) return;
      wrap.querySelectorAll('input').forEach((inp, i) => { inp.value = bands[i] || 0; });
    }

    setMini(on) { document.body.classList.toggle('mini', on); }
  }

  window.PlayerView = PlayerView;
})();