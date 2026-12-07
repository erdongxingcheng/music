// tools/cdp-test.js —— 通过 CDP 对渲染进程做端到端功能验证
// 用法：node tools/cdp-test.js
const http = require('http');

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

async function main() {
  const list = await getJson('http://127.0.0.1:9333/json/list');
  const page = list.find(t => t.type === 'page' && /index\.html/.test(t.url));
  if (!page) { console.error('未找到主窗口'); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();

  function send(method, params) {
    return new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
    });
  }

  async function evaluate(expr) {
    const r = await send('Runtime.evaluate', {
      expression: expr, returnByValue: true, awaitPromise: true,
    });
    if (r.exceptionDetails) {
      throw new Error('JS异常: ' + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    }
    return r.result.value;
  }

  await new Promise((resolve) => {
    ws.onopen = resolve;
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      }
    };
  });

  await send('Runtime.enable');

  // 测试前置：把应用恢复到确定的初始状态，避免上一轮测试残留造成误判
  await evaluate(`(async function(){
    const app = window.APP;
    app.player.stop();
    app.engine.stop(true);
    app.fsm.reset();
    app.queue.clear();
    app.library.tracks = [];
    app.library.byPath = {};
    app.library.playlists = {};
    app.library.blacklist = [];
    window.Store.del('config');
    window.Store.del('library');
    const n = await app.library.loadDefaults();
    app.cfg.lastTrack = null; app.cfg.lastPos = 0;
    app.view.applyState(app.fsm.state, true);
    return n;
  })()`);
  await new Promise(r => setTimeout(r, 600));

  const results = [];
  function check(name, pass, detail) {
    results.push({ name, pass, detail });
    console.log((pass ? '  PASS  ' : '  FAIL  ') + name + (detail ? '  → ' + detail : ''));
  }

  // ---------- T00 启动与分层检查 ----------
  const boot = await evaluate(`(function(){
    return {
      hasApp: !!window.APP,
      logger: !!window.Logger,
      fsm: !!window.PlayerStateMachine,
      queue: !!window.PlayQueue,
      view: !!window.PlayerView,
      engine: !!(window.APP && window.APP.engine),
      state: window.APP && window.APP.fsm.state,
      tracks: window.APP && window.APP.library.tracks.length,
      uniqueTracks: window.APP && new Set(window.APP.library.tracks.map(t=>t.path)).size,
      rows: document.querySelectorAll('.track-row').length,
    };
  })()`);
  check('MVC 各层实例化完成', boot.hasApp && boot.logger && boot.fsm && boot.queue && boot.view && boot.engine,
    JSON.stringify(boot));
  check('曲库已载入（含 WAV 素材）', boot.tracks >= 5, '曲目数=' + boot.tracks);
  // 初始状态允许 idle（首次启动）或 stopped（恢复了上次曲目），关键是必须是合法初态
  check('初始状态为合法初态', boot.state === 'idle', 'state=' + boot.state);
  check('曲库无重复路径', boot.tracks === boot.uniqueTracks,
    '总数=' + boot.tracks + ' 去重后=' + boot.uniqueTracks);

  // ---------- T01 双击打开文件并播放 ----------
  const t01 = await evaluate(`(async function(){
    const app = window.APP;
    app.player.playAt(0, app.library.visibleTracks());
    await new Promise(r=>setTimeout(r,1400));
    return {
      state: app.fsm.state,
      curTime: document.getElementById('curTime').textContent,
      dur: app.engine.duration,
      title: document.getElementById('pbTitle').textContent,
      badge: document.getElementById('stateBadge').textContent,
      playIcon: document.getElementById('btnPlay').textContent,
      history: app.fsm.history.map(h=>h.from+'→'+h.event+'→'+h.to),
    };
  })()`);
  check('T01 播放启动，状态转为 playing', t01.state === 'playing', 'state=' + t01.state + ' badge=' + t01.badge);
  check('T01 进度条开始走', t01.curTime !== '0:00', 'curTime=' + t01.curTime + ' dur=' + t01.dur.toFixed(1));
  check('T01 播放按钮显示暂停图标', t01.playIcon === '⏸', t01.playIcon);
  check('状态机轨迹正确', t01.history[0] === 'idle→OPEN→stopped', JSON.stringify(t01.history));

  // ---------- T02 暂停 / 继续 / 停止 ----------
  const t02 = await evaluate(`(async function(){
    const app = window.APP;
    app.player.toggle(); await new Promise(r=>setTimeout(r,420));
    const paused = { state: app.fsm.state, icon: document.getElementById('btnPlay').textContent };
    const posA = app.engine.time;
    app.player.toggle(); await new Promise(r=>setTimeout(r,900));
    const resumed = { state: app.fsm.state, pos: app.engine.time };
    app.player.stop(); await new Promise(r=>setTimeout(r,300));
    const stopped = { state: app.fsm.state, pos: app.engine.time };
    return { paused, resumed, stopped, posA };
  })()`);
  check('T02 暂停：状态=paused', t02.paused.state === 'paused', JSON.stringify(t02.paused));
  check('T02 暂停：按钮回到播放图标', t02.paused.icon === '▶', t02.paused.icon);
  check('T02 继续：状态回到 playing', t02.resumed.state === 'playing', 'pos=' + t02.resumed.pos.toFixed(2));
  check('T02 停止：状态=stopped 且位置归零', t02.stopped.state === 'stopped' && t02.stopped.pos < 0.15, JSON.stringify(t02.stopped));

  // ---------- T03 拖动进度条跳转 ----------
  const t03 = await evaluate(`(async function(){
    const app = window.APP;
    app.player.playAt(1, app.library.visibleTracks());
    await new Promise(r=>setTimeout(r,800));
    app.player.seekByRatio(0.5);
    await new Promise(r=>setTimeout(r,350));
    return { t: app.engine.time, d: app.engine.duration, seek: document.getElementById('seek').value };
  })()`);
  check('T03 跳转到 50% 位置', Math.abs(t03.t / t03.d - 0.5) < 0.08, 't=' + t03.t.toFixed(2) + '/' + t03.d.toFixed(1));

  // ---------- T04 音量与静音 ----------
  const t04 = await evaluate(`(async function(){
    const app = window.APP;
    app.player.setVolume(0.35);
    const mid = { v: app.engine.volume, mute: document.getElementById('btnMute').textContent };
    app.player.toggleMute();
    const m = { v: app.cfg.volume, muted: app.engine.muted, icon: document.getElementById('btnMute').textContent };
    app.player.toggleMute();
    const back = { icon: document.getElementById('btnMute').textContent, muted: app.engine.muted };
    return { mid, m, back };
  })()`);
  check('T04 音量实时生效', Math.abs(t04.mid.v - 0.35) < 0.01, 'volume=' + t04.mid.v);
  check('T04 静音切换正常', t04.m.muted === true && t04.m.icon === '🔇', JSON.stringify(t04.m));
  check('T04 取消静音可恢复', t04.back.muted === false && t04.back.icon === '🔊', JSON.stringify(t04.back));

  // ---------- T05 播放结束自动下一首 ----------
  const t05 = await evaluate(`(async function(){
    const app = window.APP;
    app.player.setMode('loop', true);
    app.player.playAt(0, app.library.visibleTracks());
    await new Promise(r=>setTimeout(r,700));
    const before = app.queue.index;
    app.engine.el.dispatchEvent(new Event('ended'));
    await new Promise(r=>setTimeout(r,1200));
    return { before, after: app.queue.index, state: app.fsm.state, title: document.getElementById('pbTitle').textContent };
  })()`);
  check('T05 播放结束自动切下一首', t05.after === t05.before + 1, t05.before + ' → ' + t05.after + ' (' + t05.title + ')');

  // ---------- T06 异常：不存在的文件 ----------
  const t06 = await evaluate(`(async function(){
    const app = window.APP;
    const before = app.fsm.state;
    const r = app.player.playAt(0, [{path:'D:/no/such/file.mp3', title:'坏文件', artist:'x', duration:1}]);
    await new Promise(r=>setTimeout(r,900));
    return {
      ok: r, before,
      state: app.fsm.state,
      toast: document.getElementById('toast').textContent,
      hasErrLog: app.log.lines.some(l=>l.level==='ERROR'),
      errMsg: (app.log.lines.filter(l=>l.level==='ERROR').pop()||{}).text || '',
    };
  })()`);
  check('T06 坏文件不崩溃，进入错误提示', t06.hasErrLog, t06.errMsg.slice(0, 90));

  // ---------- T07 空列表点击播放 ----------
  const t07 = await evaluate(`(async function(){
    const app = window.APP;
    app.queue.clear();
    app.view.applyState(app.fsm.state, true);
    const disabled = ['btnPlay','btnPrev','btnNext'].map(id=>document.getElementById(id).disabled);
    const r = app.player.playAt(0, []);
    await new Promise(r=>setTimeout(r,200));
    return { disabled, ok: r, toast: document.getElementById('toast').textContent };
  })()`);
  check('T07 空列表：传输按钮禁用', t07.disabled.every(Boolean), JSON.stringify(t07.disabled));
  check('T07 空列表：给出提示且不崩溃', t07.ok === false, t07.toast);

  // ---------- T08 快速连点播放/暂停 ----------
  const t08 = await evaluate(`(async function(){
    const app = window.APP;
    app.player.playAt(2, app.library.visibleTracks());
    await new Promise(r=>setTimeout(r,500));
    for (let i=0;i<12;i++){ app.player.toggle(); await new Promise(r=>setTimeout(r,25)); }
    await new Promise(r=>setTimeout(r,900));
    // 统计是否有多个 <audio> 实例（正确实现应始终只有 1 个）
    return { state: app.fsm.state, audioCount: document.querySelectorAll('audio').length, quiet: !app.engine._pendingPlay };
  })()`);
  check('T08 快速连点不产生多实例', t08.audioCount <= 1, 'audio元素=' + t08.audioCount + ' state=' + t08.state);

  // ---------- 状态机非法转移拦截 ----------
  const fsm = await evaluate(`(async function(){
    const app = window.APP;
    const m = new window.PlayerStateMachine();
    const r1 = m.can('PLAY');          // idle 不接受 PLAY
    m.fire('OPEN');                    // idle -> stopped
    const r2 = m.can('PLAY');          // stopped 接受 PLAY
    m.fire('PLAY'); m.fire('PAUSE');
    const st = m.state;
    m.fire('STOP');
    return { idlePlay: r1, stoppedPlay: r2, afterPause: st, afterStop: m.state };
  })()`);
  check('状态机：idle 不接受 PLAY', fsm.idlePlay === false, 'can(PLAY)=' + fsm.idlePlay);
  check('状态机：stopped 接受 PLAY', fsm.stoppedPlay === true, JSON.stringify(fsm));

  // ---------- 日志格式 ----------
  const logfmt = await evaluate(`window.Logger.dump().split('\\n').slice(0,6)`);
  const fmtOk = logfmt.every(l => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} (INFO|WARN|ERROR|DEBUG) /.test(l));
  check('日志格式符合 [时间] 级别 事件 详情', fmtOk, logfmt[0] || '');

  // ---------- 汇总 ----------
  const pass = results.filter(r => r.pass).length;
  console.log('\n========== 测试汇总：' + pass + '/' + results.length + ' 通过 ==========');
  require('fs').writeFileSync('test-results.json', JSON.stringify(results, null, 2), 'utf8');
  ws.close();
  process.exit(pass === results.length ? 0 : 1);
}

main().catch(e => { console.error('测试执行失败：', e.message); process.exit(1); });