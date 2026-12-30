// ==UserScript==
// @name         RAN WEB 任務小視窗
// @namespace    kanna.ran
// @version      0.2.0
// @description  右上角小視窗：顯示目前任務目標與座標，一鍵開大地圖並點自動尋路。v0.2 修卡掃描：不再每1.5秒全頁innerText掃描，改MutationObserver偵測任務文字出現才掃。
// @match        https://ranweb.net/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  'use strict';
  if (window.__ranQuestHelper) return;
  window.__ranQuestHelper = true;

  const panel = document.createElement('div');
  panel.id = 'ran-quest-helper';
  panel.style.cssText = 'position:fixed;top:70px;right:10px;z-index:999999;width:230px;background:rgba(20,16,12,.92);color:#ffe9c4;border:1px solid #c89b4a;border-radius:10px;padding:10px;font:13px/1.5 sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.5)';
  panel.innerHTML = `
    <div id="rqh-head" style="display:flex;justify-content:space-between;cursor:move;font-weight:700;color:#ffcf6e">
      <span>📜 任務目標</span><span id="rqh-toggle" style="cursor:pointer">－</span>
    </div>
    <div id="rqh-body">
      <div id="rqh-text" style="margin:6px 0;white-space:pre-wrap;word-break:break-all">還沒讀到任務，開一次任務面板或大地圖 NPC 清單我就會抓到</div>
      <button id="rqh-go" style="width:100%;padding:8px;border:none;border-radius:8px;background:#c0392b;color:#fff;font-weight:700;cursor:pointer">🧭 開大地圖自動尋路</button>
      <div id="rqh-status" style="margin-top:5px;color:#cbb;font-size:11px"></div>
    </div>`;
  document.body.appendChild(panel);

  const textEl = panel.querySelector('#rqh-text');
  const statusEl = panel.querySelector('#rqh-status');
  const bodyEl = panel.querySelector('#rqh-body');
  let lastQuest = '';
  let lastScanAt = 0;
  let scanTimer = null;

  const QUEST_RE = /任務可完成|新進學生介紹/;
  const COORD_RE = /\(\d{1,3},\d{1,3}\)/;
  const XY_RE = /X\s*[:：]\s*\d+.*Y\s*[:：]\s*\d+/;
  // 觸發掃描的關鍵字：DOM 變化裡出現這些才值得掃，避免聊天/血條變化一直觸發
  const TRIGGER_RE = /任務|販售員|販賣員/;

  // 走訪文字節點找任務行。用 textContent 不用 innerText，
  // innerText 會強制瀏覽器重排版面，是之前卡頓的主因。
  function scan() {
    lastScanAt = Date.now();
    if (document.hidden || bodyEl.style.display === 'none') return;
    const hits = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p || panel.contains(p)) return NodeFilter.FILTER_REJECT;
        const tag = p.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA') return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let node;
    while ((node = walker.nextNode()) && hits.length < 20) {
      const t = node.nodeValue.trim();
      if (!t || t.length > 120) continue;
      if (QUEST_RE.test(t) || XY_RE.test(t) ||
          (COORD_RE.test(t) && TRIGGER_RE.test(t))) {
        // 任務行可能被拆在同一父元素的多個節點裡，取父元素整行
        const line = (node.parentElement.textContent || t).trim().replace(/\s+/g, ' ').slice(0, 80);
        if (!hits.includes(line)) hits.push(line);
      }
    }
    const quest = hits.slice(0, 4).join('\n');
    if (quest && quest !== lastQuest) {
      lastQuest = quest;
      textEl.textContent = quest;
      statusEl.textContent = '已更新 ' + new Date().toLocaleTimeString();
    }
  }

  // 防抖 + 最短間隔：變化再頻繁，掃描最多每 2.5 秒一次
  function scheduleScan() {
    if (scanTimer) return;
    const wait = Math.max(600, 2500 - (Date.now() - lastScanAt));
    scanTimer = setTimeout(() => { scanTimer = null; scan(); }, wait);
  }

  // 只在任務相關文字進出 DOM 時才排掃描；自己面板的變化忽略
  const observer = new MutationObserver(mutations => {
    for (const m of mutations) {
      if (panel.contains(m.target)) continue;
      const texts = [];
      if (m.type === 'characterData') texts.push(m.target.nodeValue || '');
      m.addedNodes.forEach(n => { if (!panel.contains(n)) texts.push(n.textContent || ''); });
      if (texts.some(t => t.length < 5000 && TRIGGER_RE.test(t))) {
        scheduleScan();
        return;
      }
    }
  });
  observer.observe(document.body, { childList: true, characterData: true, subtree: true });

  // 保底慢速掃描（10 秒一次，走訪成本低），怕 observer 漏掉
  setInterval(() => { if (!document.hidden) scan(); }, 10000);
  scan();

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
    if (!map) { statusEl.textContent = '找不到大地圖按鈕，手動開一次大地圖再按'; return; }
    await new Promise(r => setTimeout(r, 800));
    scan(); // 大地圖開了，順手抓 NPC 清單的任務行
    const npc = clickByText(/任務可完成/);
    await new Promise(r => setTimeout(r, 500));
    const go = clickByText(/^自動尋路$/);
    statusEl.textContent = go ? '已自動尋路' + (npc ? ' → ' + npc : '')
      : npc ? '已選 ' + npc + '，再手動點自動尋路'
      : '大地圖開了，在 NPC 分類點任務目標';
  };

  // 收合 + 拖曳
  const toggle = panel.querySelector('#rqh-toggle');
  toggle.onclick = () => {
    const hide = bodyEl.style.display !== 'none';
    bodyEl.style.display = hide ? 'none' : '';
    toggle.textContent = hide ? '＋' : '－';
    if (!hide) scan();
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
})();
