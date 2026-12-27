// ==UserScript==
// @name         礦石鎮多人版 自動釣魚
// @namespace    kanna.farm
// @version      2.15.0
// @description  站到水邊、裝備釣魚竿後開啟：自動拋竿、偵測上鉤、拉竿、重複。v0.3：降低上鉤門檻、擴大監看範圍、連續變化也判定。v0.2：上鉤偵測改為每竿自動校準當地畫面噪音（水面動畫、天氣、NPC），用瞬間變化尖峰判斷，不用手調門檻。
// @match        https://farm.lakkev.com/play*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  // ---------- 體力/疲勞：攔 WebAssembly.Memory 讀遊戲記憶體（mp.js 同一招） ----------
  let wasmMemory = null;
  const OrigMemory = WebAssembly.Memory;
  WebAssembly.Memory = function (desc) {
    const m = new OrigMemory(desc);
    if (!wasmMemory) wasmMemory = m;
    return m;
  };
  WebAssembly.Memory.prototype = OrigMemory.prototype;
  // 備援：模擬器若在腳本注入前就建好記憶體，從 instantiate 的 imports 裡撈
  const grabMemory = (imports) => {
    try {
      for (const mod of Object.values(imports || {}))
        for (const val of Object.values(mod || {}))
          if (val instanceof OrigMemory && !wasmMemory) wasmMemory = val;
    } catch (e) {}
  };
  const origInstantiate = WebAssembly.instantiate;
  WebAssembly.instantiate = function (src, imports) { grabMemory(imports); return origInstantiate.call(this, src, imports); };
  if (WebAssembly.instantiateStreaming) {
    const origStreaming = WebAssembly.instantiateStreaming;
    WebAssembly.instantiateStreaming = function (src, imports) { grabMemory(imports); return origStreaming.call(this, src, imports); };
  }

  let boxAt = null;
  function findBox() {
    if (!wasmMemory) return null;
    const v = new Uint32Array(wasmMemory.buffer);
    if (boxAt != null && v[boxAt / 4] === 0x3142504d) return boxAt;
    const known = Number(localStorage.getItem('a4nj.mp.box'));
    if (known && v[known / 4] === 0x3142504d) { boxAt = known; return boxAt; }
    for (let i = 0; i < v.length; i++) {
      if (v[i] !== 0x3142504d) continue;
      const game = v[i + 0x50 / 4] >>> 0;
      if (game < 0x02000000 || game >= 0x0203f000) continue; // ROM 裡的 magic 常數沒有有效遊戲指標
      const ewram = i * 4 - 0x3ff00;
      if (ewram < 0) continue;
      const bits = v[(ewram + (game - 0x02000000) + 0x1bd8 + 0x44) / 4] >>> 0;
      const max = 150 + (bits & 15) * 10, stam = (bits >>> 7) & 0xff;
      if (stam > max + 50) continue;
      boxAt = i * 4; return boxAt;
    }
    return null;
  }
  function readStamina() {
    try {
      const box = findBox();
      if (box == null) return null;
      const v = new Uint32Array(wasmMemory.buffer);
      const game = v[box / 4 + 0x50 / 4] >>> 0;
      if (game < 0x02000000 || game >= 0x0203f000) return null;
      const ewram = box - 0x3ff00;
      const bits = v[(ewram + (game - 0x02000000) + 0x1bd8 + 0x44) / 4] >>> 0;
      return { stamina: (bits >>> 7) & 0xff, max: 150 + (bits & 15) * 10, fatigue: (bits >>> 16) & 0x7f };
    } catch (e) { return null; }
  }

  // 自己的位置（信箱 +0x58 地圖、+0x5c/+0x5e 座標、+0x60 方向，mp.js selfState 同一招）
  function readPos() {
    try {
      const box = findBox();
      if (box == null) return null;
      const dv = new DataView(wasmMemory.buffer);
      return {
        map: dv.getUint16(box + 0x58, true),
        x: dv.getInt16(box + 0x5c, true),
        y: dv.getInt16(box + 0x5e, true),
        dir: dv.getUint8(box + 0x60),
      };
    } catch (e) { return null; }
  }

  // ---------- 擷取遊戲畫面（240x160 RGBA） ----------
  // 模擬器每格用 texImage2D 把畫面交給 WebGL（steady.js 同一招），在這裡複製一份。
  const W = 240, H = 160;
  let frame = null; // Uint32Array(W*H)，最新一格
  let watcher = null; // 上鉤監看回呼（每格畫面呼叫）
  let frameAt = 0;
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (...args) {
    const gl = origGetContext.apply(this, args);
    if (gl && gl.texImage2D && !gl.__fishHook) {
      gl.__fishHook = true;
      const raw = gl.texImage2D;
      gl.texImage2D = function (...t) {
        try {
          const [, , , tw, th, , format, type, data, at = 0] = t;
          if (t.length >= 9 && tw === W && th === H && format === gl.RGBA &&
              type === gl.UNSIGNED_BYTE && data && data.buffer) {
            const view = new Uint32Array(data.buffer, data.byteOffset + at, W * H);
            if (!frame) frame = new Uint32Array(W * H);
            frame.set(view);
            frameAt = performance.now();
            if (watcher) watcher(frame); // 每格畫面都檢查上鉤，不等輪詢
          }
        } catch (e) { /* 擷取失敗不影響遊戲 */ }
        return raw.apply(gl, t);
      };
    }
    return gl;
  };

  // ---------- 送按鍵（和真人按鍵盤同一條路：stage.js guardKeys 收 document keydown） ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function press(code, holdMs = 140) {
    document.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
    await sleep(holdMs);
    document.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true, cancelable: true }));
  }
  const pressB = () => press('KeyZ'); // Z = GBA B = 用工具（釣魚竿拋竿/拉竿）

  // ---------- 上鉤偵測：拋竿後記錄基準畫面，監看主角周圍區域的像素變化量 ----------
  // 主角在畫面中央附近；上鉤時頭上出現驚嘆號、釣竿彎下，區域變化會突然變大。
  // 水面動畫會有小變化，所以用「變化量超過門檻」判斷，門檻可在面板調整。
  const REGION = { x0: 68, x1: 172, y0: 22, y1: 114 };
  // 驚嘆號是頭上突然出現的白色泡泡：數頭上方區域的近白像素，比整體變化更準、不會被路人/水面騙
  function whiteCount(f) {
    let n = 0;
    for (let y = 34; y < 78; y++) {
      const row = y * W;
      for (let x = 100; x < 142; x++) {
        const px = f[row + x];
        const r = px & 0xff, g = (px >> 8) & 0xff, b = (px >> 16) & 0xff;
        if (r > 235 && g > 235 && b > 235) n++;
      }
    }
    return n;
  }
  function diffCount(a, b) {
    let n = 0;
    for (let y = REGION.y0; y < REGION.y1; y++) {
      const row = y * W;
      for (let x = REGION.x0; x < REGION.x1; x++) {
        if (a[row + x] !== b[row + x]) n++;
      }
    }
    return n;
  }

  // ---------- 面板 ----------
  const state = {
    running: false,
    casts: 0,
    bites: 0,
    maxCasts: 50,
    threshold: 260,     // 上鉤判定：區域變化像素數門檻（實測校準）
    maxWaitSec: 35,     // 等上鉤最久，超過就收竿重拋
    status: '待機',
    lastDiff: 0,
    peakDiff: 0,
  };

  let panel, statusEl, countEl;
  function buildPanel() {
    if (panel || !document.body) return;
    panel = document.createElement('div');
    panel.style.cssText = 'position:fixed;right:10px;top:10px;z-index:99999;background:rgba(20,24,32,.92);color:#fff;' +
      'font:12px/1.4 system-ui,sans-serif;padding:8px 10px;border-radius:10px;width:230px;max-width:230px;max-height:92vh;overflow-y:auto;box-sizing:border-box;box-shadow:0 2px 12px rgba(0,0,0,.4)';
    panel.innerHTML =
      '<div data-f="head" style="font-weight:700;margin-bottom:6px;cursor:move;user-select:none;display:flex;justify-content:space-between;align-items:center">' +
      '<span>🎣 自動釣魚 v2.15</span><button data-f="fold" style="cursor:pointer;padding:0 7px">−</button></div>' +
      '<div data-f="body">' +
      '<div data-f="status">待機</div>' +
      '<div data-f="count">拋竿 0／上鉤 0</div>' +
      '<label style="display:block;margin-top:6px">最多拋竿 <input data-f="max" type="number" value="50" min="1" style="width:56px"></label>' +
      '<div style="margin-top:8px;display:flex;gap:6px">' +
      '<button data-f="toggle" style="flex:1;padding:4px;cursor:pointer">開始</button>' +
      '<button data-f="shot" style="padding:4px;cursor:pointer">存畫面</button></div>' +
      '<button data-f="save" style="width:100%;margin-top:6px;padding:5px;cursor:pointer">💾 一鍵存檔</button>' +
      '<button data-f="sell" style="width:100%;margin-top:6px;padding:5px;cursor:pointer">📦 自動賣貨（站出貨箱前）</button>' +
      '<div style="display:flex;gap:6px;margin-top:6px;align-items:center"><span>背包</span><input data-f="bagcap" type="number" value="3" min="1" max="9" style="width:44px"><span>格</span>' +
      '<button data-f="fullauto" style="flex:1;padding:5px;cursor:pointer">🔁 全自動（滿→賣→回釣點）</button></div>' +
      '<div style="display:flex;gap:6px;margin-top:6px">' +
      '<button data-f="rec" style="flex:1;padding:4px;cursor:pointer">⏺ 錄路線</button>' +
      '<button data-f="gobox" style="flex:1;padding:4px;cursor:pointer">🧭 回出貨箱賣</button>' +
      '<button data-f="gofish" style="flex:1;padding:4px;cursor:pointer">🎣 回釣點</button></div>' +
      '<div data-f="stam" style="margin-top:6px">體力 --/--　疲勞 --</div>' +
      '<div style="height:7px;background:#333;border-radius:4px;overflow:hidden"><div data-f="stambar" style="height:100%;width:0;background:#5ac85a"></div></div>' +
      '<label style="display:block;margin-top:5px"><input data-f="autostop" type="checkbox" checked> 體力≤10 自動停</label>' +
      '<div data-f="ship" style="margin-top:6px;font-size:11px;white-space:pre-wrap;word-break:break-all">出貨箱：--</div>' +
      '<div style="display:flex;gap:6px;margin-top:6px">' +
      '<select data-f="pointname" style="flex:1;min-width:0">' +
      '<option>出貨箱前</option><option>雞小屋門口</option><option>動物小屋門口</option><option>家門口</option>' +
      '<option>釣點</option><option>雞舍飼料槽</option><option>牛舍飼料槽</option><option>海邊碼頭</option><option>礦場入口</option></select>' +
      '<button data-f="savepoint" style="padding:4px;cursor:pointer">📍存座標</button></div>' +
      '<div style="display:flex;gap:6px;margin-top:6px">' +
      '<select data-f="gopoint" style="flex:1;min-width:0"></select>' +
      '<button data-f="gopointbtn" style="padding:4px;cursor:pointer">🧭去這裡</button>' +
      '<button data-f="copypoints" style="padding:4px;cursor:pointer">複製座標</button></div>' +
      '<div data-f="pos" style="margin-top:4px;font-size:12px;opacity:.85">座標 --</div>' +
      '<div style="display:flex;gap:6px;margin-top:6px;align-items:center">' +
      '<span>錢</span><input data-f="moneynow" type="number" placeholder="目前金額" style="width:90px">' +
      '<button data-f="moneyscan" style="padding:4px;cursor:pointer">找位置</button></div>' +
      '<div style="display:flex;gap:6px;margin-top:6px;align-items:center">' +
      '<span>改成</span><input data-f="moneytarget" type="number" value="30000" style="width:90px">' +
      '<button data-f="moneywrite" style="padding:4px;cursor:pointer">寫入</button>' +
      '<button data-f="stamfill" style="padding:4px;cursor:pointer">⚡體力寫滿</button></div>' +
      '<div style="display:flex;gap:6px;margin-top:6px"><button data-f="tpsave" style="flex:1;padding:4px;cursor:pointer">📌存傳送點</button>' +
      '<button data-f="tpgo" style="flex:1;padding:4px;cursor:pointer">🌀傳送過去</button></div>' +
      '<div style="display:flex;gap:6px;margin-top:6px"><button data-f="bagup" style="flex:1;padding:4px;cursor:pointer">🎒背包升9格</button>' +
      '<button data-f="basket" style="flex:1;padding:4px;cursor:pointer">🧺生竹簍</button></div>' +
      '<div style="display:flex;gap:6px;margin-top:6px"><button data-f="snapA" style="flex:1;padding:4px;cursor:pointer">📸背包快照A</button>' +
      '<button data-f="snapB" style="flex:1;padding:4px;cursor:pointer">🔍比對B</button></div>' +
      '<div data-f="testout" style="margin-top:4px;font-size:11px;white-space:pre-wrap;word-break:break-all"></div>' +
      '<div style="opacity:.65;font-size:11px;margin-top:6px">先站到水邊、裝備釣魚竿再開始</div></div>';
    document.body.appendChild(panel);
    try {
      const pos = JSON.parse(localStorage.getItem('fishPanelPos') || 'null');
      if (pos) { panel.style.left = pos.x + 'px'; panel.style.top = pos.y + 'px'; panel.style.right = 'auto'; }
    } catch (e) {}
    panel.querySelector('[data-f=fold]').onclick = (e) => {
      const b = panel.querySelector('[data-f=body]');
      const folded = b.style.display === 'none';
      b.style.display = folded ? '' : 'none';
      e.target.textContent = folded ? '−' : '+';
      e.target.blur();
    };
    panel.querySelector('[data-f=head]').addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const r = panel.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = (ev) => {
        panel.style.left = Math.max(0, Math.min(innerWidth - 60, ev.clientX - dx)) + 'px';
        panel.style.top = Math.max(0, Math.min(innerHeight - 30, ev.clientY - dy)) + 'px';
        panel.style.right = 'auto';
      };
      const up = () => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        const r2 = panel.getBoundingClientRect();
        try { localStorage.setItem('fishPanelPos', JSON.stringify({ x: r2.left, y: r2.top })); } catch (err) {}
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
    });
    setInterval(() => {
      const st = readStamina();
      const el = panel.querySelector('[data-f=stam]');
      const bar = panel.querySelector('[data-f=stambar]');
      if (!el) return;
      if (st) {
        el.textContent = `體力 ${st.stamina}/${st.max}　疲勞 ${st.fatigue}/100`;
        bar.style.width = Math.min(100, st.stamina / st.max * 100) + '%';
        bar.style.background = st.stamina <= 20 ? '#e05252' : st.stamina <= 50 ? '#e0b252' : '#5ac85a';
        state.stamina = st;
      } else el.textContent = !wasmMemory ? '體力 --（記憶體未攔到，重新整理頁面）' : '體力 --（進遊戲後顯示）';
      const shipEl = panel.querySelector('[data-f=ship]');
      if (shipEl) {
        const host = document.getElementById('ship');
        let txt = host && host.textContent.trim() ? host.textContent.trim().replace(/\s+/g, ' ') : '';
        if (!txt && wasmMemory) {
          try {
            const box = findBox();
            const ewram = box - 0x3ff00;
            const dv = new DataView(wasmMemory.buffer);
            const DATA = ewram + 0x3f000;
            if (dv.getUint32(DATA, true) === 0x3144504d) {
              const at = DATA + 0x6d0;
              const kinds = Math.min(dv.getUint8(at + 2), 40);
              const value = dv.getUint32(at + 4, true);
              const items = [];
              for (let i = 0; i < kinds; i++) items.push(`物品${dv.getUint8(at + 8 + i)}×${dv.getUint16(at + 0x30 + i * 2, true)}`);
              txt = value ? `${items.join('、')} 合計 ${value} G` : '空的';
            }
          } catch (e) {}
        }
        shipEl.textContent = '出貨箱：' + (txt || '還沒讀到（進遊戲後顯示）');
      }
      const posEl = panel.querySelector('[data-f=pos]');
      const pNow = readPos();
      if (posEl) posEl.textContent = pNow ? `座標 地圖${pNow.map} (${pNow.x},${pNow.y}) 方向${pNow.dir}` : '座標 --';
    }, 600);
    statusEl = panel.querySelector('[data-f=status]');
    countEl = panel.querySelector('[data-f=count]');
    panel.querySelector('[data-f=toggle]').onclick = (e) => {
      state.maxCasts = Math.max(1, +panel.querySelector('[data-f=max]').value || 50);
      if (state.running) stop('手動停止');
      else start();
      e.target.textContent = state.running ? '停止' : '開始';
      e.target.blur();
    };
    panel.querySelector('[data-f=shot]').onclick = (e) => { saveShot(); e.target.blur(); };
    panel.querySelector('[data-f=sell]').onclick = async (e) => {
      e.target.blur();
      if (state.selling) { state.selling = false; return; }
      state.selling = true;
      e.target.textContent = '📦 賣貨中…按我停止';
      let sold = 0, idle = 0;
      // 快捷翻物品：按住 A(L) + X(A鍵) 把背包物品翻到手上，再按 X 丟進面前的出貨箱
      // 工具不在背包物品裡、也賣不了，不用辨認
      while (state.selling && sold < 60 && idle < 3) {
        const before = frame ? new Uint32Array(frame) : null;
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', bubbles: true, cancelable: true }));
        await sleep(160);
        await press('KeyX', 140);
        document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyA', bubbles: true, cancelable: true }));
        await sleep(800);
        const heldBefore = frame ? new Uint32Array(frame) : null;
        await press('KeyX', 320); // 丟進出貨箱（按久一點）
        await sleep(900);
        // 垃圾（空罐/長靴/魚骨等）出貨箱不收、還舉在手上：畫面幾乎沒變就長按 X 把它丟地上，繼續下一件
        if (heldBefore && frame && diffCount(heldBefore, frame) < 30) {
          state.status = '這件是垃圾，丟地上';
          paint();
          await press('KeyX', 1100);
          await sleep(800);
        }
        sold++;
        state.status = `自動賣貨：第 ${sold} 件`;
        paint();
        if (before && frame && diffCount(before, frame) < 25) idle++; else idle = 0;
      }
      state.selling = false;
      e.target.textContent = '📦 自動賣貨（站出貨箱前）';
      state.status = `賣貨結束：共丟 ${sold} 件（背包空了或手動停止）`;
      paint();
    };
    // 路線錄製/重播：錄一次「釣點→出貨箱」走法，之後照座標閉迴路走回去
    let route = [];
    try { route = JSON.parse(localStorage.getItem('fishRoute') || '[]'); } catch (e) {}
    let recording = null;
    panel.querySelector('[data-f=rec]').onclick = (e) => {
      e.target.blur();
      if (recording) {
        clearInterval(recording); recording = null;
        try { localStorage.setItem('fishRoute', JSON.stringify(route)); } catch (err) {}
        e.target.textContent = '⏺ 錄路線';
        state.status = `路線錄好：${route.length} 個點（釣點→出貨箱）`;
        paint();
        return;
      }
      route = [];
      e.target.textContent = '⏹ 錄製中…走去出貨箱後按我';
      state.status = '錄路線中：從釣點走到出貨箱前面、面向箱子';
      paint();
      recording = setInterval(() => {
        const p = readPos();
        if (!p) return;
        const last = route[route.length - 1];
        if (!last || last.map !== p.map || Math.hypot(p.x - last.x, p.y - last.y) > 10) route.push(p);
      }, 180);
    };
    // 讀使用者自己的改鍵設定（a4nj.keys），跑步鍵不一定是 S
  const keyFor = (name, fallback) => {
    try {
      const m = JSON.parse(localStorage.getItem('a4nj.keys') || 'null');
      if (m && typeof m[name] === 'string') return m[name];
      if (m) for (const [code, n] of Object.entries(m)) if (n === name) return code;
    } catch (e) {}
    return fallback;
  };
  const RUN_KEY = keyFor('R', 'KeyS');
  const holdKey = (code, on) => document.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, bubbles: true, cancelable: true }));
    async function walkRoute(points, label) {
      if (!points.length) { state.status = '還沒錄路線：先按「錄路線」走一次'; paint(); return false; }
      document.activeElement?.blur();
      state.walking = true;
      let held = new Set();
      const setHeld = (want) => {
        for (const k of held) if (!want.includes(k)) holdKey(k, false);
        for (const k of want) if (!held.has(k)) holdKey(k, true);
        held = new Set(want);
      };
      for (let wi = 0; wi < points.length; wi++) {
        const wp = points[wi];
        const isLast = wi === points.length - 1;
        if (!state.walking) break;
        const deadline = Date.now() + 9000;
        let best = 1e9, stuckSince = Date.now();
        while (state.walking && Date.now() < deadline) {
          const p = readPos();
          if (!p) break;
          if (p.map !== wp.map) { await sleep(500); continue; }
          const dx = wp.x - p.x, dy = wp.y - p.y;
          const dist = Math.hypot(dx, dy);
          if (dist <= (isLast ? 4 : 12)) break; // 最後一點要精準站在箱前
          if (dist < best - 2) { best = dist; stuckSince = Date.now(); }
          else if (Date.now() - stuckSince > 1300) {
            // 撞到東西：側移繞開，左右交替試
            setHeld([]);
            state.sideFlip = !state.sideFlip;
            const side = Math.abs(dx) >= Math.abs(dy)
              ? (state.sideFlip ? 'ArrowUp' : 'ArrowDown')
              : (state.sideFlip ? 'ArrowLeft' : 'ArrowRight');
            state.status = '撞到東西，側移繞開…';
            paint();
            holdKey(side, true); holdKey(RUN_KEY, true);
            await sleep(420);
            holdKey(side, false); holdKey(RUN_KEY, false);
            best = 1e9; stuckSince = Date.now();
            continue;
          }
          state.status = `尋路中 座標(${p.x},${p.y})→(${wp.x},${wp.y})`;
          paint();
          // 按住不放連續走，方向變了才換鍵（不再連點）
          const want = [];
          if (Math.abs(dx) > 6) want.push(dx > 0 ? 'ArrowRight' : 'ArrowLeft');
          if (Math.abs(dy) > 6) want.push(dy > 0 ? 'ArrowDown' : 'ArrowUp');
          if (!isLast) want.push(RUN_KEY); // 全程跑步，最後精修才慢慢蹭
          setHeld(want);
          await sleep(130);
        }
      }
      setHeld([]);
      // 最後精修：小步點按慢慢蹭到定位，不衝過頭
      const target = points[points.length - 1];
      if (target) {
        for (let i = 0; i < 40; i++) {
          const p = readPos();
          if (!p || p.map !== target.map) break;
          const dx = target.x - p.x, dy = target.y - p.y;
          if (Math.hypot(dx, dy) <= 3) break;
          const key = Math.abs(dx) >= Math.abs(dy)
            ? (dx > 0 ? 'ArrowRight' : 'ArrowLeft')
            : (dy > 0 ? 'ArrowDown' : 'ArrowUp');
          holdKey(key, true);
          await sleep(55);
          holdKey(key, false);
          await sleep(130);
        }
      }
      if (points.length >= 2) {
        const a = points[points.length - 2], b = points[points.length - 1];
        const dx = b.x - a.x, dy = b.y - a.y;
        const face = Math.abs(dx) >= Math.abs(dy)
          ? (dx > 0 ? 'ArrowRight' : 'ArrowLeft')
          : (dy > 0 ? 'ArrowDown' : 'ArrowUp');
        holdKey(face, true);
        await sleep(90);
        holdKey(face, false);
      }
      state.walking = false;
      const pEnd = readPos();
      const arrived = !target || (pEnd && pEnd.map === target.map && Math.hypot(target.x - pEnd.x, target.y - pEnd.y) <= 10);
      state.lastWalkOk = arrived;
      state.status = arrived ? label : `沒走到定位（差${pEnd && target ? Math.round(Math.hypot(target.x - pEnd.x, target.y - pEnd.y)) : '?'}），不亂丟`;
      paint();
      return arrived;
    }
    panel.querySelector('[data-f=gobox]').onclick = async (e) => {
      e.target.blur();
      if (state.walking) { state.walking = false; return; }
      if (await walkRoute(route, '到出貨箱了，開始賣貨')) {
        await sleep(500);
        panel.querySelector('[data-f=sell]').click();
      }
    };
    panel.querySelector('[data-f=gofish]').onclick = async (e) => {
      e.target.blur();
      if (state.walking) { state.walking = false; return; }
      await walkRoute([...route].reverse(), '回到釣點了');
    };
    // 全自動循環：釣到背包滿 -> 回出貨箱賣 -> 回釣點 -> 繼續。開始前背包先清空、路線先錄好。
    panel.querySelector('[data-f=fullauto]').onclick = async (e) => {
      e.target.blur();
      if (state.fullAuto) { state.fullAuto = false; state.running = false; state.walking = false; state.selling = false; e.target.textContent = '🔁 全自動（滿→賣→回釣點）'; state.status = '全自動停止'; paint(); return; }
      if (!route.length) { state.status = '還沒錄路線：先按「錄路線」從釣點走去出貨箱'; paint(); return; }
      const cap = Math.max(1, +panel.querySelector('[data-f=bagcap]').value || 3);
      state.fullAuto = true;
      e.target.textContent = '⏹ 全自動中…按我停止';
      const waitFor = async (cond, timeoutMs) => { const t0 = Date.now(); while (state.fullAuto && Date.now() - t0 < timeoutMs) { if (cond()) return true; await sleep(400); } return cond(); };
      let cycle = 0;
      while (state.fullAuto) {
        cycle++;
        state.maxCasts = 999; state.bites = 0; state.casts = 0;
        state.status = `全自動第${cycle}輪：釣魚中（滿${cap}格去賣）`; paint();
        start();
        const full = await waitFor(() => state.bites >= cap || state.bagFull || state.bagInfo?.()?.full || !state.running, 30 * 60 * 1000);
        state.running = false;
        await sleep(1500);
        if (!state.fullAuto) break;
        if (!full || (state.bites < cap && !state.bagFull && !state.bagInfo?.()?.full)) { state.status = '全自動停：釣魚先停了（體力低或沒畫面）'; break; }
        state.status = `背包滿了（${state.bites}件），回出貨箱`; paint();
        panel.querySelector('[data-f=gobox]').click();
        const soldDone = await waitFor(() => !state.walking && !state.selling, 5 * 60 * 1000);
        await sleep(800);
        if (!state.fullAuto) break;
        if (!soldDone || !state.lastWalkOk) { state.status = '全自動停：沒走到出貨箱，沒亂丟。重錄路線再開'; break; }
        state.status = '賣完了，回釣點'; paint();
        panel.querySelector('[data-f=gofish]').click();
        const backDone = await waitFor(() => !state.walking, 5 * 60 * 1000);
        await sleep(800);
        if (!state.fullAuto) break;
        if (!backDone || !state.lastWalkOk) { state.status = '全自動停：沒走回釣點，重錄路線再開'; break; }
      }
      state.fullAuto = false;
      e.target.textContent = '🔁 全自動（滿→賣→回釣點）';
      paint();
    };
    // 傳送/背包測試
    let tpPoint = null, snapA = null;
    const testOut = (t) => { panel.querySelector('[data-f=testout]').textContent = t; };
    panel.querySelector('[data-f=tpsave]').onclick = (e) => { e.target.blur(); tpPoint = readPos(); testOut(tpPoint ? `傳送點 地圖${tpPoint.map} (${tpPoint.x},${tpPoint.y}) 方向${tpPoint.dir}` : '讀不到座標'); };
    panel.querySelector('[data-f=tpgo]').onclick = async (e) => {
      e.target.blur();
      if (!tpPoint) { testOut('先存傳送點'); return; }
      const box = findBox(); if (box == null) { testOut('找不到信箱'); return; }
      testOut('傳送中…看人物有沒有跳過去');
      for (let i = 0; i < 30; i++) {
        const dv = new DataView(wasmMemory.buffer);
        dv.setUint16(box + 0x58, tpPoint.map, true);
        dv.setInt16(box + 0x5c, tpPoint.x, true);
        dv.setInt16(box + 0x5e, tpPoint.y, true);
        dv.setUint8(box + 0x60, tpPoint.dir);
        await sleep(100);
      }
      const now = readPos();
      testOut(`傳送後座標 地圖${now?.map} (${now?.x},${now?.y})，目標 (${tpPoint.x},${tpPoint.y})`);
    };
    const gameBase = () => { const box = findBox(); if (box == null) return null; const v = new Uint32Array(wasmMemory.buffer); const game = v[box / 4 + 0x50 / 4] >>> 0; return { ewram: box - 0x3ff00, gameOff: game - 0x02000000 }; };
    panel.querySelector('[data-f=snapA]').onclick = (e) => {
      e.target.blur();
      const g = gameBase(); if (!g) { testOut('找不到遊戲結構'); return; }
      snapA = { g, data: new Uint8Array(wasmMemory.buffer.slice(g.ewram + g.gameOff, g.ewram + g.gameOff + 0x4000)) };
      testOut('快照A好了。現在把一件東西丟掉或撿起來，再按比對B');
    };
    panel.querySelector('[data-f=snapB]').onclick = (e) => {
      e.target.blur();
      if (!snapA) { testOut('先按快照A'); return; }
      const g = gameBase(); const now = new Uint8Array(wasmMemory.buffer, g.ewram + g.gameOff, 0x4000);
      const diffs = [];
      for (let i = 0; i < 0x4000; i++) if (now[i] !== snapA.data[i]) diffs.push(`+0x${i.toString(16)}:${snapA.data[i]}→${now[i]}`);
      testOut(`變化 ${diffs.length} 處\n` + diffs.slice(0, 60).join(' '));
    };
    // 背包/竹簍（七緒 ROM 挖出，離線驗證，線上未驗）
    const bagInfo = () => {
      const g = gameBase(); if (!g) return null;
      const dv = new DataView(wasmMemory.buffer);
      const base = g.ewram + g.gameOff;
      const cap = dv.getUint32(base + 0x1c38, true);
      let used = 0; const ids = [];
      for (let i = 0; i < Math.min(cap, 8); i++) { const id = dv.getUint8(base + 0x1c3c + i * 4 + 1); ids.push(id); if (id <= 0xaa) used++; }
      const held = dv.getUint8(base + 0x1c2c);
      return { cap, used, ids, held, full: used >= cap };
    };
    state.bagInfo = bagInfo;
    panel.querySelector('[data-f=bagup]').onclick = (e) => {
      e.target.blur();
      const g = gameBase(); if (!g) { testOut('找不到遊戲結構'); return; }
      const dv = new DataView(wasmMemory.buffer); const base = g.ewram + g.gameOff;
      const oldCap = dv.getUint32(base + 0x1c38, true);
      dv.setUint32(base + 0x1c38, 8, true);
      dv.setUint32(base + 0x1c5c, 8, true);
      for (let i = oldCap; i < 8; i++) { const at = base + 0x1c3c + i * 4; dv.setUint8(at, 0x0c); dv.setUint8(at + 1, 0xab); dv.setUint8(at + 2, 0); dv.setUint8(at + 3, 3); }
      for (let i = oldCap; i < 8; i++) { const at = base + 0x1c60 + i * 2; dv.setUint8(at, 0x51); dv.setUint8(at + 1, 0); }
      const info = bagInfo();
      testOut(`背包已寫9格（容量${info.cap}，已用${info.used}）。開背包確認，存檔重登看還在不在`);
    };
    panel.querySelector('[data-f=basket]').onclick = (e) => {
      e.target.blur();
      const g = gameBase(); if (!g) { testOut('找不到遊戲結構'); return; }
      const dv = new DataView(wasmMemory.buffer); const base = g.ewram + g.gameOff;
      const held0 = dv.getUint8(base + 0x1c2c);
      if (held0 !== 0x25 && held0 !== 0x24) { testOut('手上已經有東西，先放下再按，免得被蓋掉'); return; }
      dv.setUint8(base + 0x1c2c, (held0 & 0xf0) | 4);
      dv.setUint32(base + 0x1c1c, dv.getUint32(base + 0x1c1c, true) | 0x20, true);
      testOut('竹簍已寫入手持槽。看手上/選單有沒有，存檔重登確認');
    };
    let points = {};
    try { points = JSON.parse(localStorage.getItem('farmPoints') || '{}'); } catch (e) {}
    const refreshPoints = () => {
      const sel = panel.querySelector('[data-f=gopoint]');
      sel.innerHTML = Object.keys(points).map((n) => `<option>${n}</option>`).join('') || '<option>（還沒存座標）</option>';
    };
    refreshPoints();
    panel.querySelectorAll('select').forEach((sel) => {
      sel.addEventListener('pointerdown', (e) => e.stopPropagation());
      sel.addEventListener('click', (e) => e.stopPropagation());
      sel.addEventListener('keydown', (e) => e.stopPropagation());
    });
    panel.querySelector('[data-f=savepoint]').onclick = (e) => {
      e.target.blur();
      const p = readPos();
      if (!p) { state.status = '讀不到座標（先進遊戲）'; paint(); return; }
      const name = panel.querySelector('[data-f=pointname]').value;
      points[name] = p;
      try { localStorage.setItem('farmPoints', JSON.stringify(points)); } catch (err) {}
      refreshPoints();
    panel.querySelectorAll('select').forEach((sel) => {
      sel.addEventListener('pointerdown', (e) => e.stopPropagation());
      sel.addEventListener('click', (e) => e.stopPropagation());
      sel.addEventListener('keydown', (e) => e.stopPropagation());
    });
      state.status = `已存座標「${name}」地圖${p.map} (${p.x},${p.y})`;
      paint();
    };
    panel.querySelector('[data-f=copypoints]').onclick = async (e) => {
      e.target.blur();
      const text = JSON.stringify(points);
      try { await navigator.clipboard.writeText(text); state.status = '座標已複製，貼給環奈'; }
      catch (err) { state.status = text; }
      paint();
    };
    panel.querySelector('[data-f=gopointbtn]').onclick = async (e) => {
      e.target.blur();
      const name = panel.querySelector('[data-f=gopoint]').value;
      const p = points[name];
      if (!p) { state.status = '還沒存這個座標'; paint(); return; }
      const cur = readPos();
      if (!cur || cur.map !== p.map) { state.status = `「${name}」在地圖${p.map}，你現在在地圖${cur ? cur.map : '?'}，先走到同一張地圖`; paint(); return; }
      await walkRoute([p], `到「${name}」了`);
    };
    let moneyCands = null;
    panel.querySelector('[data-f=moneyscan]').onclick = (e) => {
      e.target.blur();
      const val = Number(panel.querySelector('[data-f=moneynow]').value);
      if (!val || !wasmMemory) { state.status = '先填目前金額、進遊戲'; paint(); return; }
      const box = findBox();
      const ewram = box - 0x3ff00;
      const v = new Uint32Array(wasmMemory.buffer);
      const found = [];
      for (let i = ewram / 4; i < (ewram + 0x40000) / 4; i++) if (v[i] === val) found.push(i * 4);
      if (!moneyCands) {
        moneyCands = found;
        state.status = `找到 ${found.length} 個候選。去花或賺一點錢，金額變了再填新金額按一次找位置`;
      } else {
        moneyCands = moneyCands.filter((a) => found.includes(a));
        state.status = moneyCands.length === 1
          ? `金錢位置鎖定：1 個（0x${(moneyCands[0] - ewram).toString(16)}），可以寫入`
          : moneyCands.length > 1
            ? `還剩 ${moneyCands.length} 個候選，還不能寫入。再花或賺一點讓金額變，填新金額再按找位置`
            : '候選被篩光了，重新找一次';
        if (!moneyCands.length) moneyCands = null;
      }
      paint();
    };
    panel.querySelector('[data-f=moneywrite]').onclick = (e) => {
      e.target.blur();
      const target = Number(panel.querySelector('[data-f=moneytarget]').value);
      if (!moneyCands || !moneyCands.length) { state.status = '還沒鎖定金錢位置，先找位置兩次'; paint(); return; }
      if (moneyCands.length !== 1) { state.status = `還剩 ${moneyCands.length} 個候選，已擋下寫入。再讓金額變一次，填新金額按找位置，剩 1 個才能寫`; paint(); return; }
      if (Number.isNaN(target) || target < 0 || target > 30000) { state.status = '金額只能填 0–30000（開局補助就是 3 萬，不超過才不明顯）'; paint(); return; }
      const v = new Uint32Array(wasmMemory.buffer);
      v[moneyCands[0] / 4] = target;
      state.status = `已寫入金額 ${target} G（存檔後生效，別超過 3 萬太明顯）`;
      paint();
    };
    panel.querySelector('[data-f=stamfill]').onclick = (e) => {
      e.target.blur();
      try {
        const box = findBox();
        const v = new Uint32Array(wasmMemory.buffer);
        const game = v[box / 4 + 0x50 / 4] >>> 0;
        const ewram = box - 0x3ff00;
        const at = (ewram + (game - 0x02000000) + 0x1bd8 + 0x44) / 4;
        let bits = v[at] >>> 0;
        const max = 150 + (bits & 15) * 10;
        bits = (bits & ~0xff80) | (max << 7);      // 體力寫滿
        bits = bits & ~(0x7f << 16);               // 疲勞歸零
        v[at] = bits >>> 0;
        state.status = `體力已寫滿 ${max}、疲勞歸零（存檔後確認有沒有被擋）`;
      } catch (err) { state.status = '體力寫入失敗：先進遊戲'; }
      paint();
    };
    panel.querySelector('[data-f=save]').onclick = async (e) => {
      e.target.blur();
      if (!wasmMemory || findBox() == null) { state.status = '存檔失敗：還沒找到遊戲記憶體（先進遊戲、重新整理頁面）'; paint(); return; }
      const count = () => new Uint32Array(wasmMemory.buffer)[(findBox() + 0x3c) / 4];
      const before = count();
      const savedBefore = document.getElementById('saved')?.textContent || '';
      state.status = '存檔中…';
      paint();
      for (let i = 0; i < 60; i++) {
        if (i % 10 === 0) new Uint8Array(wasmMemory.buffer)[findBox() + 0x54] = 1;
        await sleep(200);
        if (count() !== before) {
          // 遊戲寫了存檔還不夠，要等網站上傳到伺服器（#saved 顯示時間）才算真的存好
          state.status = '遊戲已寫存檔，等上傳伺服器…';
          paint();
          for (let k = 0; k < 25; k++) {
            await sleep(400);
            const t = document.getElementById('saved')?.textContent || '';
            if (t && t !== savedBefore) { state.status = `伺服器存檔更新：${t}`; paint(); return; }
          }
          const savedText = document.getElementById('saved')?.textContent || '';
          state.status = `上傳沒更新（網站顯示：${savedText || '無'}），先別關頁面`;
          paint();
          return;
        }
      }
      const flag = new Uint8Array(wasmMemory.buffer)[findBox() + 0x54];
      state.status = flag ? '存檔沒完成：遊戲還沒處理（對話/選單/釣魚中？站著不動再按）' : '存檔沒完成：遊戲處理了但沒寫出（再按一次）';
      paint();
    };
  }
  function paint() {
    if (!statusEl) return;
    statusEl.textContent = state.status + (state.running ? `（噪音 ${state.noise ?? '-'}／門檻 ${state.spike ?? '-'}／變化 ${state.lastDiff}）` : '');
    countEl.textContent = `拋竿 ${state.casts}／上鉤 ${state.bites}`;
    const btn = panel.querySelector('[data-f=toggle]');
    if (btn) btn.textContent = state.running ? '停止' : '開始';
  }
  function saveShot() {
    if (!frame) { state.status = '還沒擷取到畫面（先開始遊玩）'; paint(); return; }
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(frame.buffer.slice(0)), W, H), 0, 0);
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = 'farm-frame.png';
    a.click();
  }

  // ---------- 主迴圈 ----------
  function stop(why) {
    state.running = false;
    state.status = why;
    paint();
  }

  async function start() {
    if (!frame || performance.now() - frameAt > 3000) {
      state.status = '還沒擷取到遊戲畫面：先按「開始遊玩」進遊戲，再開自動釣魚';
      paint();
      return;
    }
    state.running = true;
    state.bagFull = false;
    state.casts = 0;
    state.bites = 0;
    paint();

    while (state.running && state.casts < state.maxCasts) {
      const autoStop = panel && panel.querySelector('[data-f=autostop]')?.checked;
      if (autoStop && state.stamina && state.stamina.stamina <= 10) { stop('體力太低，自動停止'); break; }
      // 拋竿
      state.status = '拋竿';
      state.peakDiff = 0;
      paint();
      // 拋竿並確認真的拋出去：按完看畫面有沒有拋竿動作的大變化，沒有就重按（最多 3 次）
      // （釣中收進背包後對話還沒關完就按 B，會被對話吃掉，之前就是這樣卡在等上鉤）
      let casted = false;
      for (let tryN = 0; tryN < 3 && state.running && !casted; tryN++) {
        const before = frame ? new Uint32Array(frame) : null;
        await pressB();
        let maxD = 0;
        for (let k = 0; k < 5; k++) {
          await sleep(220);
          if (before && frame) maxD = Math.max(maxD, diffCount(before, frame));
        }
        state.lastCastDiff = maxD;
        if (maxD > 85) casted = true;
        else { state.status = '拋竿沒成功，重按…'; paint(); await sleep(600); }
      }
      if (!casted) {
        state.castFails = (state.castFails || 0) + 1;
        state.status = `拋竿失敗第${state.castFails}次，關對話重試`;
        paint();
        await press('KeyX'); await sleep(600); await pressB(); await sleep(600);
        if (state.castFails >= 5) { stop('拋竿一直失敗：檢查手上是不是舉著東西/背包滿/沒裝釣竿'); break; }
        continue;
      }
      state.castFails = 0;
      state.casts++;
      paint();
      await sleep(1100); // 等浮標落水
      if (!state.running) break;
      if (!frame) { stop('畫面擷取中斷'); break; }

      // 自動校準：先量 2.5 秒當地畫面噪音（水面動畫/天氣/路人），
      // 上鉤是瞬間事件（驚嘆號出現+釣竿彎下），用「連續兩格的變化尖峰」判斷，
      // 門檻 = 當地噪音的倍數，每個釣點、每竿都重新量，不用手調。
      state.status = '校準畫面噪音…';
      paint();
      let prev = new Uint32Array(frame);
      const samples = [];
      let whiteBase = 0;
      const calEnd = Date.now() + 2500;
      while (state.running && Date.now() < calEnd) {
        await sleep(90);
        if (!frame) continue;
        samples.push(diffCount(prev, frame));
        whiteBase = Math.max(whiteBase, whiteCount(frame));
        prev = new Uint32Array(frame);
      }
      samples.sort((a, b) => a - b);
      const noise = samples.length ? samples[Math.floor(samples.length * 0.6)] : 0; // p60，避免拋竿水花污染
      const spike = Math.max(30, noise * 2.2 + 16); // 拉高：之前太敏感會亂收竿
      state.noise = noise;
      state.spike = Math.round(spike);

      const deadline = Date.now() + state.maxWaitSec * 1000;
      let bit = false;
      state.status = '等魚上鉤…';
      paint();

      // 事件驅動：每一格畫面（約 60fps）都比對，尖峰一出現立刻拉竿，不等 60ms 輪詢
      bit = await new Promise((resolve) => {
        let prevF = new Uint32Array(frame);
        let hot = 0, tick = 0;
        const timer = setTimeout(() => { watcher = null; resolve(false); }, state.maxWaitSec * 1000);
        const stopCheck = setInterval(() => {
          if (!state.running) { clearTimeout(timer); clearInterval(stopCheck); watcher = null; resolve(false); }
        }, 200);
        watcher = (f) => {
          const d = diffCount(prevF, f);
          prevF = new Uint32Array(f);
          state.lastDiff = d;
          if (d > state.peakDiff) state.peakDiff = d;
          if (++tick % 12 === 0) paint();
          hot = d >= Math.max(14, noise * 1.5 + 7) ? hot + 1 : 0;
          const whiteJump = whiteCount(f) - whiteBase;
          if (whiteJump >= 35 || d >= spike) {
            state.lastTrigger = `白泡+${whiteJump}（基準${whiteBase}）變化${d}／門檻${Math.round(spike)} 噪音${noise}`;
            clearTimeout(timer); clearInterval(stopCheck); watcher = null;
            document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', bubbles: true, cancelable: true }));
            setTimeout(() => document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyZ', bubbles: true, cancelable: true })), 90);
            resolve(true);
          }
        };
      });
      paint();
      if (!state.running) break;

      if (bit) {
        state.bites++;
        state.status = '上鉤！拉竿 ' + (state.lastTrigger || '');
        paint();
        await sleep(2600);       // 等釣起動畫
        await press('KeyX');     // 關「釣到了」對話
        await sleep(900);
        const heldFrame = frame ? new Uint32Array(frame) : null;
        await pressB();          // Z：把手上舉著的魚收進背包
        await sleep(900);
        if (heldFrame && frame && diffCount(heldFrame, frame) < 25) {
          // 收不進去=背包滿，東西還舉在手上
          state.bagFull = true;
          state.status = '背包滿了，東西收不進去';
          paint();
          break;
        }
        await press('KeyX');     // 確保對話全關
        await sleep(700);
      } else {
        state.status = '太久沒上鉤，收竿重拋';
        paint();
        await pressB();          // 收竿
        await sleep(1200);
      }
    }
    if (state.running) stop(`完成：拋竿 ${state.casts} 次、上鉤 ${state.bites} 次`);
  }

  // 面板等 body 出現再掛（document-start 時 body 可能還不存在）
  const timer = setInterval(() => {
    buildPanel();
    if (panel) { clearInterval(timer); paint(); }
  }, 500);
})();
