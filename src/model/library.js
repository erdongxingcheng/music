// src/model/library.js —— 曲库 / 歌单 / 黑名单（Model 层）
// 只负责数据集合的增删查与持久化，不含任何界面逻辑。
(function () {
  'use strict';

  const AUDIO_EXT = ['.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac', '.opus', '.ape', '.wma'];

  class Library {
    constructor() {
      this.tracks = window.Store.get('library', []);
      this.playlists = window.Store.get('playlists', {});
      this.blacklist = window.Store.get('blacklist', []);
      this.byPath = {};
      this.tracks.forEach(t => { this.byPath[t.path] = t; });
      this.handlers = {};
    }

    on(ev, cb) { (this.handlers[ev] = this.handlers[ev] || []).push(cb); }
    emit(ev, d) { (this.handlers[ev] || []).forEach(cb => { try { cb(d); } catch (e) {} }); }

    save() {
      // 封面是 base64 大字符串，5 首歌就能把 localStorage 配额撑满，
      // 一旦超限整个写入失败，会连带丢失曲库/歌单。所以持久化时剔除封面字段，
      // 启动后按需从音频文件重新读取。
      const lite = this.tracks.map(t => ({
        path: t.path, title: t.title, artist: t.artist, album: t.album,
        genre: t.genre, year: t.year, duration: t.duration,
      }));
      window.Store.set('library', lite);
      window.Store.set('playlists', this.playlists);
      window.Store.set('blacklist', this.blacklist);
    }

    // 补齐缺失的封面（启动时调用，异步逐个回填，不阻塞界面）
    async hydrateCovers() {
      const need = this.tracks.filter(t => !t.cover);
      for (const t of need) {
        try {
          const meta = await window.lumi.getMeta(t.path);
          if (meta && meta.cover) t.cover = meta.cover;
          if (meta && meta.duration && !t.duration) t.duration = meta.duration;
        } catch (e) { /* 单首失败不影响其他 */ }
      }
      if (need.length && window.Logger) window.Logger.info('补齐封面', need.length + ' 首');
    }

    isBlacklisted(p) { return this.blacklist.indexOf(p) >= 0; }
    visibleTracks() { return this.tracks.filter(t => !this.isBlacklisted(t.path)); }

    // 批量导入：单首失败不影响其他曲目（防御性编程）
    async addPaths(paths) {
      const fresh = (paths || []).filter(p => !this.byPath[p]);
      let added = 0, failed = 0;
      for (const p of fresh) {
        try {
          const meta = await window.lumi.getMeta(p);
          if (!meta || meta.error) {
            failed++;
            if (window.Logger) window.Logger.warn('元数据读取失败', p + (meta && meta.error ? ' ' + meta.error : ''));
            continue;
          }
          const t = {
            path: p,
            title: meta.title || basename(p),
            artist: meta.artist || '未知歌手',
            album: meta.album || '未知专辑',
            genre: meta.genre || '',
            year: meta.year || '',
            duration: meta.duration || 0,
            cover: meta.cover || null,
          };
          this.tracks.push(t);
          this.byPath[p] = t;
          added++;
        } catch (e) {
          failed++;
          if (window.Logger) window.Logger.error('导入曲目失败', p + ' ' + e.message);
        }
      }
      if (added) { this.save(); this.emit('change'); }
      if (window.Logger) window.Logger.info('导入曲目', '成功 ' + added + ' 首，失败 ' + failed + ' 首');
      return added;
    }

    async loadDefaults() {
      const paths = await window.lumi.getDefaultSongs();
      return this.addPaths(paths);
    }
    async scanFolder(dir) {
      const paths = await window.lumi.scanFolder(dir);
      if (!paths || !paths.length) {
        if (window.Logger) window.Logger.warn('扫描文件夹', '未找到音频文件：' + dir);
        return 0;
      }
      return this.addPaths(paths);
    }
    async addFiles(files) { return this.addPaths(files); }

    // ---- 歌单 ----
    createPlaylist(name) {
      name = (name || '').trim();
      if (!name || this.playlists[name]) return false;
      this.playlists[name] = [];
      this.save(); this.emit('playlists');
      return true;
    }
    renamePlaylist(oldN, newN) {
      newN = (newN || '').trim();
      if (!newN || !this.playlists[oldN] || this.playlists[newN]) return false;
      this.playlists[newN] = this.playlists[oldN];
      delete this.playlists[oldN];
      this.save(); this.emit('playlists');
      return true;
    }
    deletePlaylist(name) {
      if (!this.playlists[name]) return false;
      delete this.playlists[name];
      this.save(); this.emit('playlists');
      return true;
    }
    addToPlaylist(name, path) {
      if (!this.playlists[name]) return false;
      if (this.playlists[name].indexOf(path) >= 0) return false;
      this.playlists[name].push(path);
      this.save(); this.emit('playlists');
      return true;
    }
    removeFromPlaylist(name, path) {
      if (!this.playlists[name]) return false;
      this.playlists[name] = this.playlists[name].filter(p => p !== path);
      this.save(); this.emit('playlists');
      return true;
    }
    tracksOfPlaylist(name) {
      return (this.playlists[name] || []).map(p => this.byPath[p]).filter(Boolean);
    }

    // ---- 黑名单 ----
    addBlacklist(path) {
      if (this.blacklist.indexOf(path) >= 0) return false;
      this.blacklist.push(path);
      this.save(); this.emit('change');
      return true;
    }
    removeBlacklist(path) {
      this.blacklist = this.blacklist.filter(p => p !== path);
      this.save(); this.emit('change');
      return true;
    }

    search(q) {
      q = (q || '').trim().toLowerCase();
      if (!q) return this.visibleTracks();
      return this.visibleTracks().filter(t =>
        (t.title || '').toLowerCase().indexOf(q) >= 0 ||
        (t.artist || '').toLowerCase().indexOf(q) >= 0 ||
        (t.album || '').toLowerCase().indexOf(q) >= 0);
    }
  }

  function basename(p) {
    const seg = String(p).split(/[\\/]/);
    return seg[seg.length - 1].replace(/\.[^.]+$/, '');
  }

  window.Library = Library;
})();