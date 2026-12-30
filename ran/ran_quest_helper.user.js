// ==UserScript==
// @name         RAN WEB 任務小視窗
// @namespace    kanna.ran
// @version      0.3.0
// @description  任務小視窗 v0.3：遊戲文字疑似畫在 canvas 不在 DOM，改多路抓取（canvas fillText hook + WebSocket + DOM），加診斷計數與手動輸入。未實測。
// @match        https://ranweb.net/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  'use strict';
  if (window.__ranQuestHelper) return;
  window.__ranQuestHelper = true;

  // ---------- 抓取緩衝（document-start 就 hook，遊戲載入前先卡位） ----------
  const captured = [];           // {t:文字, src:來源, at:時間}
  const seen = new Set();
  const diag = { fillText: 0, ws: 0, domHits: 0 };
  let onCapture = null;          // 面板建好後掛上

  const QUEST_NAMES = /新進學生介紹|回收卡片|淨化|完全征服|物理老師的呼叫|幫助新生|市民們的委託|尋找成績單|檢定戰鬥能力|學生主任的考試|結界認證|正門通過試驗|進行中的任務|任務可完成|福利社販[售賣]員/;
  const COORD_RE = /\(\d{1,3},\d{1,3}\)/;
  const XY_RE = /X\s*[:：]\s*\d+.*Y\s*[:：]\s*\d+/;

  function capture(text, src) {
    if (!text) return;
    const t = String(text).trim().replace(/\s+/g, ' ');
    if (t.length < 2 || t.length > 120) return;
    if (!QUEST_NAMES.test(t) && !XY_RE.test(t) &&
        !(COORD_RE.test(t) && /任務|販[售賣]員/.test(t))) return;
    const key = src + '|' + t;
    if (seen.has(key)) return;
    seen.add(key);
    captured.push({ t, src, at: Date.now() });
    if (captured.length > 60) captured.shift();
    if (onCapture) onCapture();
  }

  // 1) canvas 2D 文字 hook：UI 若用 fillText 畫字，這裡抓得到
  try {
    const proto = CanvasRenderingContext2D.prototype;
    for (const m of ['fillText', 'strokeText']) {
      const orig = proto[m];
      proto[m] = function (text, ...rest) {
        diag.fillText++;
        capture(text, 'canvas');
        return orig.call(this, text, ...rest);
      };
    }
  } catch (e) { /* 沒有 2D canvas 就跳過 */ }

  // 2) WebSocket hook：任務資料若走 WS 文字訊息，這裡抓得到
  try {
    const OrigWS = window.WebSocket;
    window.WebSocket = function (...args) {
      const ws = new OrigWS(...args);
      ws.addEventListener('message', ev => {
        diag.ws++;
        try {
          if (typeof ev.data === 'string') {
            if (ev.data.length < 20000) capture(ev.data, 'ws');
          } else if (ev.data instanceof ArrayBuffer && ev.data.byteLength < 20000) {
            capture(new TextDecoder('utf-8', { fatal: false }).decode(ev.data), 'ws');
          }
        } catch (e) { /* 解不了就跳過 */ }
      });
      return ws;
    };
    window.WebSocket.prototype = OrigWS.prototype;
    Object.assign(window.WebSocket, OrigWS);
  } catch (e) { /* hook 失敗不擋遊戲 */ }

  // ---------- 面板 ----------
  function buildPanel() {
    if (!document.body) { setTimeout(buildPanel, 300); return; }
    const panel = document.createElement('div');
    panel.id = 'ran-quest-helper';
    panel.style.cssText = 'position:fixed;top:70px;right:10px;z-index:999999;width:240px;background:rgba(20,16,12,.92);color:#ffe9c4;border:1px solid #c89b4a;border-radius:10px;padding:10px;font:13px/1.5 sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.5)';
    panel.innerHTML = `
      <div id="rqh-head" style="display:flex;justify-content:space-between;cursor:move;font-weight:700;color:#ffcf6e">
        <span>📜 任務目標</span><span id="rqh-toggle" style="cursor:pointer">－</span>
      </div>
      <div id="rqh-body">
        <div id="rqh-text" style="margin:6px 0;white-space:pre-wrap;word-break:break-all">還沒讀到任務。開任務面板後看下方診斷數字</div>
        <button id="rqh-go" style="width:100%;padding:8px;border:none;border-radius:8px;background:#c0392b;color:#fff;font-weight:700;cursor:pointer">🧭 開大地圖自動尋路</button>
        <div style="display:flex;gap:4px;margin-top:6px">
          <input id="rqh-manual" placeholder="手動打任務名" style="flex:1;min-width:0;padding:5px;border-radius:6px;border:1px solid #c89b4a;background:#2a2118;color:#ffe9c4">
          <button id="rqh-set" style="padding:5px 8px;border:none;border-radius:6px;background:#c89b4a;color:#20160c;font-weight:700;cursor:pointer">設定</button>
        </div>
        <div id="rqh-status" style="margin-top:5px;color:#cbb;font-size:11px"></div>
        <div id="rqh-diag" style="margin-top:3px;color:#9a8;font-size:11px"></div>
      </div>`;
    document.body.appendChild(panel);

    const textEl = panel.querySelector('#rqh-text');
    const statusEl = panel.querySelector('#rqh-status');
    const diagEl = panel.querySelector('#rqh-diag');
    const bodyEl = panel.querySelector('#rqh-body');
    let manualQuest = '';
    let renderTimer = null;

    function render() {
      const lines = captured.slice(-6).map(c => c.t);
      if (manualQuest) lines.unshift('（手動）' + manualQuest);
      if (lines.length) {
        textEl.textContent = [...new Set(lines)].join('\n');
        statusEl.textContent = '已更新 ' + new Date().toLocaleTimeString();
      }
      const canvases = document.querySelectorAll('canvas').length;
      diagEl.textContent = `診斷 canvas:${canvases} fillText:${diag.fillText} WS訊息:${diag.ws} DOM命中:${diag.domHits}`;
    }
    function scheduleRender() {
      if (renderTimer) return;
      renderTimer = setTimeout(() => { renderTimer = null; render(); }, 800);
    }
    onCapture = scheduleRender;

    // 3) DOM 掃描（擴大關鍵字；走 textContent 不碰 innerText 防卡）
    function scanDom() {
      if (document.hidden || bodyEl.style.display === 'none') return;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const p = node.parentElement;
          if (!p || panel.contains(p)) return NodeFilter.FILTER_REJECT;
          const tag = p.tagName;
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA') return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let node, hits = 0;
      while ((node = walker.nextNode()) && hits < 20) {
        const t = node.nodeValue.trim();
        if (!t || t.length > 120) continue;
        if (QUEST_NAMES.test(t) || XY_RE.test(t)) {
          hits++;
          capture((node.parentElement.textContent || t).trim().slice(0, 80), 'dom');
        }
      }
      diag.domHits = hits;
      render();
    }

    const observer = new MutationObserver(mutations => {
      for (const m of mutations) {
        if (panel.contains(m.target)) continue;
        const texts = [];
        if (m.type === 'characterData') texts.push(m.target.nodeValue || '');
        m.addedNodes.forEach(n => { if (!panel.contains(n)) texts.push(n.textContent || ''); });
        if (texts.some(t => t.length < 5000 && QUEST_NAMES.test(t))) { scanDom(); return; }
      }
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    setInterval(scanDom, 8000);
    scanDom();

    function clickByText(re) {
      const els = [...document.querySelectorAll('button,div,span,a,li,td')];
      const el = els
        .map(e => ({ e, t: (e.textContent || '').trim() }))
        .filter(x => x.e.children.length < 4 && x.t.length < 60 && re.test(x.t) && !panel.contains(x.e))
        .sort((a, b) => a.t.length - b.t.length)[0];
      if (el) { el.e.click(); return el.t.slice(0, 30); }
      return null;
    }

    panel.querySelector('#rqh-go').onclick = async () => {
      statusEl.textContent = '開大地圖中…';
      const map = clickByText(/^大地圖$/);
      if (!map) { statusEl.textContent = '找不到大地圖按鈕（文字可能在 canvas 裡），手動開大地圖'; return; }
      await new Promise(r => setTimeout(r, 800));
      scanDom();
      const npc = clickByText(/任務可完成/);
      await new Promise(r => setTimeout(r, 500));
      const go = clickByText(/^自動尋路$/);
      statusEl.textContent = go ? '已自動尋路' + (npc ? ' → ' + npc : '')
        : npc ? '已選 ' + npc + '，再手動點自動尋路'
        : '大地圖開了，在 NPC 分類點任務目標';
    };

    panel.querySelector('#rqh-set').onclick = () => {
      manualQuest = panel.querySelector('#rqh-manual').value.trim();
      render();
    };

    const toggle = panel.querySelector('#rqh-toggle');
    toggle.onclick = () => {
      const hide = bodyEl.style.display !== 'none';
      bodyEl.style.display = hide ? 'none' : '';
      toggle.textContent = hide ? '＋' : '－';
      if (!hide) scanDom();
    };
    let drag = null;
    panel.querySelector('#rqh-head').addEventListener('pointerdown', e => {
      if (e.target === toggle) return;
      drag = { x: e.clientX - panel.offsetLeft, y: e.clientY - panel.offsetTop };
    });
    addEventListener('pointermove', e => {
      if (!drag) return;
      panel.style.left = (e.clientX - drag.x) + 'px';
      panel.style.top = (e.clientY - drag.y) + 'px';
      panel.style.right = 'auto';
    });
    addEventListener('pointerup', () => drag = null);
  }
  buildPanel();
})();
