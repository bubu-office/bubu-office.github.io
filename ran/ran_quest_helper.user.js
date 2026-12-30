// ==UserScript==
// @name         RAN WEB 任務助手
// @namespace    kanna.ran
// @version      1.0.0
// @description  任務助手：開任務面板→小視窗出現任務卡（要幹嘛+地圖座標）→點「帶我去」自動開大地圖選NPC尋路。每步成功/失敗都寫清楚，失敗給手動步驟。不卡：防抖掃描、只在有任務文字時掃。
// @match        https://ranweb.net/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  'use strict';
  if (window.__ranQuestHelper) return;
  window.__ranQuestHelper = true;

  /* ============ 資料層：只解析 DOM 原文，不編造 ============ */
  const quests = new Map(); // name -> {name, objective, npc, map, coord, complete}
  const diag = { domHits: 0, scans: 0 };

  // 遊戲內實測過的才寫死
  const KNOWN = {
    '新進學生介紹': { objective: '找福利社販售員對話', npc: '福利社販售員', map: '玄巖學院1F', coord: '(10,2)' },
  };

  const QUEST_HINT = /任務|委託|檢定|尋找|回收|淨化|征服|呼叫|幫助新生|成績單|考試|試驗|介紹|擊敗|消滅|收集|對話/;
  const NAME_RE = /(?:\[系統\]\s*任務[:：]?\s*)?([^\s:：，。；、]{2,24}?(?:任務|委託|檢定[^\s，。]*|尋找[^\s，。]*|回收[^\s，。]*|淨化[^\s，。]*|征服[^\s，。]*|呼叫|幫助新生|介紹|考試|試驗))/;
  const NPC_RE = /(?:找|前往|與|向|拜訪)\s*([^\s，。；、]{2,12}?)(?:對話|交談|報告|領取|處|那裡|。|，|$)/;
  const KILL_RE = /(?:擊敗|消滅|打倒|討伐)\s*([^\s，。；、]{2,16}?)(?:\s*[x×*]\s*(\d+))?(?:。|，|；|$)/;
  const ITEM_RE = /(?:收集|取得|獲得|回收)\s*([^\s，。；、]{2,16}?)(?:\s*[x×*]\s*(\d+))?(?:。|，|；|$)/;
  const COORD_RE = /\(\s*\d{1,3}\s*,\s*\d{1,3}\s*\)/;
  const MAP_RE = /([^\s，。；、]{2,14}?(?:學院\d*F?|廣場|洞窟|公園|碼頭|監獄|基地|本館|宿舍|福利社|市場|森林|海灘|地下道))/;

  let onChange = null;
  let lastSignature = '';

  function parseBlock(raw) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (text.length < 4 || text.length > 800) return false;
    const nameMatch = text.match(NAME_RE);
    if (!nameMatch) return false;
    const name = nameMatch[1].replace(/^\[系統\]/, '').replace(/已列入.*$/, '').trim();
    if (!name || name.length < 2) return false;

    const npc = (text.match(NPC_RE) || [])[1] || '';
    const kill = text.match(KILL_RE);
    const item = text.match(ITEM_RE);
    const coord = (text.match(COORD_RE) || [])[0] || '';
    const map = (text.match(MAP_RE) || [])[1] || '';
    let objective = '';
    if (kill) objective = '擊敗 ' + kill[1] + (kill[2] ? ' ×' + kill[2] : '');
    else if (item) objective = '收集 ' + item[1] + (item[2] ? ' ×' + item[2] : '');
    else if (npc) objective = '找 ' + npc + ' 對話';
    else {
      // 結構化目標抓不到：顯示任務名後面的原文，不只列名字
      const idx = text.indexOf(name);
      const rest = text.slice(idx + name.length, idx + name.length + 70)
        .replace(/^[:：\s]+/, '').replace(/已列入進行中的任務.*$/, '').trim();
      if (rest.length >= 4) objective = rest;
    }

    const known = KNOWN[name] || {};
    const prev = quests.get(name) || {};
    // 合併原則：新資料有值才覆蓋，舊的較完整資訊不被空值洗掉
    const merged = {
      name,
      objective: objective || prev.objective || known.objective || '',
      npc: npc || prev.npc || known.npc || '',
      map: map || prev.map || known.map || '',
      coord: coord || prev.coord || known.coord || '',
    };
    merged.complete = !!(merged.objective && (merged.npc || merged.map));
    quests.set(name, merged);
    return true;
  }

  function signature() {
    return [...quests.values()].map(q => [q.name, q.objective, q.npc, q.map, q.coord].join('|')).join(';;');
  }
  function notifyIfChanged() {
    const sig = signature();
    if (sig !== lastSignature) { lastSignature = sig; if (onChange) onChange(); }
  }

  /* ============ UI 層 ============ */
  function buildPanel() {
    if (!document.body) { setTimeout(buildPanel, 300); return; }

    const panel = document.createElement('div');
    panel.id = 'ran-quest-helper';
    panel.style.cssText = 'position:fixed;top:70px;right:10px;z-index:999999;width:272px;max-width:92vw;background:rgba(22,17,12,.96);color:#ffe9c4;border:1px solid #c89b4a;border-radius:12px;padding:10px 12px;font:13px/1.55 sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.55)';
    panel.innerHTML =
      '<div id="rqh-head" style="display:flex;justify-content:space-between;align-items:center;cursor:move">' +
        '<b style="color:#ffcf6e;font-size:14px">📜 任務助手</b>' +
        '<span id="rqh-toggle" title="收合/展開" style="cursor:pointer;padding:2px 8px;border:1px solid #6b5322;border-radius:6px">－</span>' +
      '</div>' +
      '<div id="rqh-steps" style="display:flex;gap:4px;margin:8px 0;font-size:11px;text-align:center">' +
        '<span data-step="1" style="flex:1;padding:3px 2px;border-radius:6px;background:#6b5322;color:#fff">1 開任務面板</span>' +
        '<span data-step="2" style="flex:1;padding:3px 2px;border-radius:6px;background:#2a2118;color:#a98">2 點任務卡</span>' +
        '<span data-step="3" style="flex:1;padding:3px 2px;border-radius:6px;background:#2a2118;color:#a98">3 自動尋路</span>' +
      '</div>' +
      '<div id="rqh-body">' +
        '<div id="rqh-list"></div>' +
        '<div id="rqh-status" style="margin-top:8px"></div>' +
        '<button id="rqh-rescan" style="width:100%;margin-top:8px;padding:7px;border:1px solid #6b5322;border-radius:8px;background:#2a2118;color:#ffcf6e;cursor:pointer;font-size:13px">🔄 重新掃描任務</button>' +
        '<div id="rqh-diag" style="color:#776;font-size:10px;margin-top:6px"></div>' +
      '</div>';
    document.body.appendChild(panel);

    const $ = s => panel.querySelector(s);
    const listEl = $('#rqh-list'), statusEl = $('#rqh-status'), diagEl = $('#rqh-diag'), bodyEl = $('#rqh-body');
    const stepEls = [...panel.querySelectorAll('[data-step]')];

    function setStep(n) {
      stepEls.forEach((el, i) => {
        const active = i + 1 === n;
        el.style.background = active ? '#6b5322' : '#2a2118';
        el.style.color = active ? '#fff' : '#a98';
      });
    }

    function showStatus(html, kind) {
      const colors = { ok: '#7e7', err: '#f88', info: '#cbb' };
      statusEl.innerHTML = '<div style="border:1px solid ' + (colors[kind] || colors.info) +
        ';border-radius:8px;padding:7px 9px;color:' + (colors[kind] || colors.info) + ';font-size:12px">' + html + '</div>';
    }

    function render() {
      const arr = [...quests.values()].slice(-8);
      listEl.innerHTML = '';
      if (!arr.length) {
        setStep(1);
        listEl.innerHTML =
          '<div style="border:1px dashed #6b5322;border-radius:8px;padding:10px;color:#e8d5ae">' +
          '<b>還沒讀到任務</b><br>在遊戲裡打開<b>任務面板</b>（或大地圖），' +
          '我會自動抓任務目標、地圖和 NPC，變成下面這種卡片，點卡就帶你去。</div>';
      } else {
        setStep(2);
        for (const q of arr) {
          const card = document.createElement('div');
          card.style.cssText = 'border:1px solid #6b5322;border-radius:10px;padding:8px 10px;margin:6px 0;background:#2a2118';
          const loc = [q.map, q.coord].filter(Boolean).join(' ');
          const title = document.createElement('b');
          title.style.color = '#ffcf6e'; title.textContent = q.name;
          const obj = document.createElement('div');
          obj.textContent = '🎯 ' + (q.objective || '目標還沒抓到 — 開任務面板點這個任務，我再抓一次');
          const locEl = document.createElement('div');
          locEl.style.color = '#9fd';
          locEl.textContent = loc ? '📍 ' + loc : '📍 地點未知（開大地圖後更新）';
          const btn = document.createElement('button');
          btn.style.cssText = 'width:100%;margin-top:6px;padding:8px;border:none;border-radius:8px;background:#c0392b;color:#fff;cursor:pointer;font-size:13px;font-weight:700';
          btn.textContent = q.npc ? '▶ 帶我去找 ' + q.npc : '▶ 帶我去（自動尋路）';
          btn.onclick = () => goQuest(q, btn);
          card.append(title, obj, locEl, btn);
          listEl.appendChild(card);
        }
      }
      diagEl.textContent = '掃描 ' + diag.scans + ' 次 · DOM命中 ' + diag.domHits + ' · 任務 ' + quests.size + ' 個';
    }
    onChange = render;

    /* ============ 掃描層：防抖、限量、不碰 innerText ============ */
    let scanTimer = null;
    function scanDom() {
      if (document.hidden || bodyEl.style.display === 'none') return;
      diag.scans++;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const p = node.parentElement;
          if (!p || panel.contains(p)) return NodeFilter.FILTER_REJECT;
          if (p.tagName === 'SCRIPT' || p.tagName === 'STYLE' || p.tagName === 'TEXTAREA') return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let node, hits = 0, scanned = 0;
      const seen = new Set();
      while ((node = walker.nextNode()) && hits < 30 && scanned < 4000) {
        scanned++;
        const t = node.nodeValue.trim();
        if (!t || t.length > 160 || !QUEST_HINT.test(t)) continue;
        hits++;
        // 往上找區塊祖先，取完整段落（含目標/座標/地圖）
        let el = node.parentElement, parsedBlock = false;
        for (let i = 0; i < 5 && el && el !== document.body; i++) {
          const bt = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (bt.length >= 20 && bt.length <= 800) {
            if (!seen.has(bt)) { seen.add(bt); parseBlock(bt); }
            parsedBlock = true;
            break;
          }
          el = el.parentElement;
        }
        if (!parsedBlock) parseBlock(t);
      }
      diag.domHits = hits;
      notifyIfChanged();
      render(); // 更新診斷數字
    }
    function scheduleScan() {
      if (scanTimer) return;
      scanTimer = setTimeout(() => { scanTimer = null; scanDom(); }, 800);
    }

    const observer = new MutationObserver(mutations => {
      for (const m of mutations) {
        if (panel.contains(m.target)) continue;
        let relevant = false;
        if (m.type === 'characterData' && QUEST_HINT.test(m.target.nodeValue || '')) relevant = true;
        m.addedNodes.forEach(n => {
          if (panel.contains(n)) return;
          const t = n.textContent || '';
          if (t.length < 5000 && QUEST_HINT.test(t)) relevant = true;
        });
        if (relevant) { scheduleScan(); return; }
      }
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    setInterval(scheduleScan, 10000); // 保底慢掃，防抖+限量所以不卡

    $('#rqh-rescan').onclick = () => {
      scanDom();
      showStatus(quests.size
        ? '掃描完成：讀到 ' + quests.size + ' 個任務，點卡片上的紅色按鈕就帶你去。'
        : '掃描完成但沒讀到任務。請先在遊戲裡打開<b>任務面板</b>，再按一次重新掃描。',
        quests.size ? 'ok' : 'err');
    };

    /* ============ 尋路層：每步驗證、失敗講清楚+手動步驟 ============ */
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    function findByText(re, maxLen) {
      const els = [...document.querySelectorAll('button,div,span,a,li,td')];
      const found = els
        .map(e => ({ e, t: (e.textContent || '').trim().replace(/\s+/g, ' ') }))
        .filter(x => !panel.contains(x.e) && x.e.children.length < 4 &&
          x.t.length > 0 && x.t.length <= (maxLen || 80) && re.test(x.t))
        .sort((a, b) => a.t.length - b.t.length)[0];
      return found || null;
    }
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    let navigating = false;
    async function goQuest(q, btn) {
      if (navigating) { showStatus('正在尋路中，等這次跑完再點。', 'info'); return; }
      navigating = true;
      if (btn) { btn.disabled = true; btn.textContent = '尋路中…'; }
      setStep(3);
      const log = [];
      const paint = (extra, kind) => showStatus(log.join('<br>') + (extra ? '<br>' + extra : ''), kind || 'info');
      try {
        // 步驟 1：開大地圖
        log.push('⏳ 1/3 開大地圖…'); paint();
        let mapBtn = findByText(/^大地圖$/, 10);
        if (mapBtn) mapBtn.e.click();
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', bubbles: true }));
        await sleep(900);
        scanDom();
        const mapOpen = !!(findByText(/自動尋路/, 20) || findByText(/任務可完成/, 60) || findByText(/NPC/, 60));
        if (!mapOpen) {
          log[log.length - 1] = '❌ 1/3 大地圖沒開成（找不到大地圖按鈕，M 鍵也沒反應）';
          paint('手動：點遊戲右下選單的「大地圖」，開好後再點一次這張卡。', 'err');
          return;
        }
        log[log.length - 1] = '✅ 1/3 大地圖已開'; paint();

        // 步驟 2：選目標 NPC
        log.push('⏳ 2/3 找 ' + (q.npc || '任務目標') + '…'); paint();
        let target = q.npc ? findByText(new RegExp(esc(q.npc)), 60) : null;
        if (!target) target = findByText(/任務可完成/, 60);
        if (!target) {
          log[log.length - 1] = '❌ 2/3 大地圖清單裡找不到「' + (q.npc || '任務可完成') + '」';
          paint('可能目標不在這張地圖' + (q.map ? '（任務地點：' + q.map + '）' : '') +
            '。手動：在大地圖切到任務地點的地圖，再點 NPC → 自動尋路。', 'err');
          return;
        }
        target.e.click();
        await sleep(600);
        log[log.length - 1] = '✅ 2/3 已選「' + target.t.slice(0, 30) + '」'; paint();

        // 步驟 3：點自動尋路
        log.push('⏳ 3/3 啟動自動尋路…'); paint();
        const go = findByText(/^自動尋路$/, 10) || findByText(/自動尋路/, 20);
        if (!go) {
          log[log.length - 1] = '❌ 3/3 找不到「自動尋路」按鈕';
          paint('手動：NPC 已選好，點大地圖上的「自動尋路」即可。', 'err');
          return;
        }
        go.e.click();
        await sleep(400);
        log[log.length - 1] = '✅ 3/3 已點自動尋路';
        paint('角色應該開始移動了。到了之後找 ' + (q.npc || '目標') + ' 對話交任務。' +
          '若角色沒動，再點一次卡片按鈕重試。', 'ok');
      } catch (err) {
        paint('❌ 出錯：' + (err && err.message ? err.message : err) + '。再點一次卡片重試。', 'err');
      } finally {
        navigating = false;
        if (btn) { btn.disabled = false; btn.textContent = q.npc ? '▶ 帶我去找 ' + q.npc : '▶ 帶我去（自動尋路）'; }
      }
    }

    /* 收合 + 拖曳 */
    const toggle = $('#rqh-toggle');
    toggle.onclick = () => {
      const hide = bodyEl.style.display !== 'none';
      bodyEl.style.display = hide ? 'none' : '';
      toggle.textContent = hide ? '＋' : '－';
      if (!hide) scheduleScan();
    };
    let drag = null;
    $('#rqh-head').addEventListener('pointerdown', e => {
      if (e.target === toggle) return;
      drag = { x: e.clientX - panel.offsetLeft, y: e.clientY - panel.offsetTop };
    });
    addEventListener('pointermove', e => {
      if (!drag) return;
      panel.style.left = (e.clientX - drag.x) + 'px';
      panel.style.top = (e.clientY - drag.y) + 'px';
      panel.style.right = 'auto';
    });
    addEventListener('pointerup', () => { drag = null; });

    render();
    scanDom();
  }

  buildPanel();

  // 供離線模擬測試（遊戲裡不用）
  window.__rqhTest = { parseBlock, quests };
})();
