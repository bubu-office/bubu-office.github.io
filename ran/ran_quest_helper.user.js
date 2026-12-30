// ==UserScript==
// @name         RAN WEB 任務助手
// @namespace    kanna.ran
// @version      1.3.0
// @description  任務助手：開任務面板→小視窗出現任務卡（要幹嘛+地圖座標）→點「帶我去」自動開大地圖選NPC尋路。大地圖開在怪物資訊頁也會偵測並自動切NPC清單抓座標。每步成功/失敗都寫清楚，失敗給手動步驟。不卡：防抖掃描、限量掃描。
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
  const npcEntries = new Map(); // 大地圖清單 name -> {name, coord, quest, map}
  const mapState = { currentMap: '', playerCoord: '', viewMap: '', open: false, tab: '', tabsSeen: [], switchState: '' };
  const diag = { domHits: 0, mapHits: 0, scans: 0 };

  // 遊戲內實測過的才寫死
  const KNOWN = {
    '新進學生介紹': { objective: '找福利社販售員對話', npc: '福利社販售員', map: '玄巖學院1F', coord: '(10,2)' },
  };

  const QUEST_HINT = /任務|委託|檢定|尋找|回收|淨化|征服|呼叫|幫助新生|成績單|考試|試驗|介紹|擊敗|消滅|收集|對話/;
  const MAP_HINT = /任務可完成|可交任務|NPC|傳送點|大地圖|自動尋路|怪物資訊|隊伍搜尋|顯示全部|掉落道具|目前地圖|所在地圖/;
  const NAME_RE = /(?:\[系統\]\s*任務[:：]?\s*|任務[:：]\s*)?((?:檢定|尋找|回收|淨化|征服)[^\s，。；、]{2,14}|幫助新生[^\s，。；、]{0,10}|[^\s:：，。；、]{2,24}?(?:任務|委託|呼叫|介紹|考試|試驗))/;
  const NPC_RE = /(?:找|前往|與|向|拜訪)\s*([^\s，。；、]{2,12}?)(?:對話|交談|報告|領取|處|那裡|。|，|$)/;
  const KILL_RE = /(?:擊敗|消滅|打倒|討伐)\s*([^\s，。；、]{2,16}?)(?:\s*[x×*]\s*(\d+))?(?:。|，|；|$)/;
  const ITEM_RE = /(?:收集|取得|獲得|回收)\s*([^\s，。；、]{2,16}?)(?:\s*[x×*]\s*(\d+))?(?:。|，|；|$)/;
  // 座標放寬：(10,2) / （10，2）/ [10,2] / X:10 Y:2 / X10,Y2
  const COORD_RE = /\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)|\[\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\]|X\s*[:：]?\s*(\d{1,3})\s*[,、\s]\s*Y\s*[:：]?\s*(\d{1,3})/i;
  // 地圖名放寬：更多後綴 + 樓層（1F/B3/2樓）
  const MAP_RE = /([^\s，。；、:：()（）\[\]【】]{1,16}?(?:學院|廣場|洞窟|公園|碼頭|監獄|基地|本館|宿舍|福利社|市場|森林|海灘|地下道|中心|車站|村莊|城鎮|山洞|礦洞|塔樓|宮殿|寺廟|港口|湖畔|河畔|平原|山谷|島嶼|樓|館|洞|村|城|鎮|山|島|塔|殿|寺|宮|港|湖|河|原|谷|場|區|街|路)(?:\d{1,2}F|B\d{1,2}|\d{1,2}樓)?)/;

  function normalizeText(s) {
    return String(s || '')
      .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/（/g, '(').replace(/）/g, ')')
      .replace(/，/g, ',').replace(/：/g, ':')
      .replace(/[·•]/g, '・')
      .replace(/\s+/g, ' ').trim();
  }
  function extractCoord(text) {
    const m = normalizeText(text).match(COORD_RE);
    if (!m) return '';
    const x = m[1] || m[3] || m[5], y = m[2] || m[4] || m[6];
    return '(' + x + ',' + y + ')';
  }
  function cleanMap(raw) {
    let m = normalizeText(raw).replace(/^(前往|傳送至|移動至|找|去|到|在|位於|目前地圖|所在地圖|任務地點|地圖|地點)[:：]?\s*/, '').trim();
    if (m.length < 3) return '';
    return m;
  }
  const MAP_SUFFIX_RE = /(學院|廣場|洞窟|公園|碼頭|監獄|基地|本館|宿舍|福利社|市場|森林|海灘|地下道|中心|車站|村莊|城鎮|山洞|礦洞|塔樓|宮殿|寺廟|港口|湖畔|河畔|平原|山谷|島嶼|樓|館|洞|村|城|鎮|山|島|塔|殿|寺|宮|港|湖|河|原|谷|場|區|街|路)(\d{1,2}F|B\d{1,2}|\d{1,2}樓)?/g;
  function extractMap(text, npc) {
    const s = normalizeText(text);
    for (const m of s.matchAll(MAP_SUFFIX_RE)) {
      const before = s.slice(0, m.index);
      const seg = before.split(/[\s，。；、:：()\[\]【】・|]/).pop()
        .replace(/^(前往|傳送至|移動至|找|去|到|在|位於|對話|交談)+/, '');
      if (!seg) continue;
      // 連續句子裡只取後綴前最後2字當地名前綴（玄巖學院/綜合廣場），短段落整段用
      const prefix = seg.length <= 4 ? seg : seg.slice(-2);
      const cand = cleanMap(prefix + m[1] + (m[2] || ''));
      if (!cand || /任務|委託|收集|擊敗|對話|販售員|販賣員|進行中|[x×]\d/.test(cand)) continue;
      if (npc && (normNpc(npc).startsWith(normNpc(cand)) || normNpc(cand).includes(normNpc(npc)))) continue;
      return cand;
    }
    return '';
  }
  // NPC 名正規化：任務文字「販賣員」vs 地圖「販售員」這種異字要對得上
  function normNpc(s) {
    return normalizeText(s).replace(/販賣/g, '販售').replace(/[\s・]/g, '');
  }

  let onChange = null;
  let lastSignature = '';

  function parseBlock(raw) {
    const text = normalizeText(raw);
    if (text.length < 4 || text.length > 800) return false;
    const nameMatch = text.match(NAME_RE);
    if (!nameMatch) return false;
    const name = nameMatch[1].replace(/^\[系統\]/, '').replace(/^任務[:：]/, '')
      .replace(/已列入.*$/, '').replace(/_.*$/, '').trim();
    if (!name || name.length < 2) return false;
    if (/進行中|已列入|任務目標|任務面板|任務助手/.test(name) || name === '任務') return false;

    let npc = (text.match(NPC_RE) || [])[1] || '';
    if (!npc) {
      const entry = [...npcEntries.values()].find(e => e.name.length >= 3 && text.includes(e.name));
      if (entry) npc = entry.name;
    }
    if (!npc) npc = (text.match(/([^\s，。；、]{2,10}(?:販售員|販賣員|服務員|管理員|教官|老師|主任|校長|護士|門衛|商人|店員))/) || [])[1] || '';
    const kill = text.match(KILL_RE);
    const item = text.match(ITEM_RE);
    const coord = extractCoord(text);
    let map = extractMap(text, npc);
    if (map && name.startsWith(map)) map = ''; // 「淨化公園任務」是任務名不是地點
    if (!map && mapState.currentMap && text.includes(mapState.currentMap)) map = mapState.currentMap;
    let objective = '';
    if (kill) objective = '擊敗 ' + kill[1] + (kill[2] ? ' ×' + kill[2] : '');
    else if (item) objective = '收集 ' + item[1] + (item[2] ? ' ×' + item[2] : '');
    else if (npc) objective = '找 ' + npc + ' 對話';
    else {
      // 結構化目標抓不到：顯示任務名後面的原文，不只列名字
      const idx = text.indexOf(name);
      let rest = text.slice(idx + name.length, idx + name.length + 40)
        .replace(/^[:：\s]+/, '').replace(/^_[^\s，。；、]+\s*/, '');
      rest = rest.split(/\[系統\]|已列入|進行中的任務|任務[:：]/)[0].trim();
      if (rest.length >= 4) objective = rest.slice(0, 36);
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

  // 整塊面板文字逐任務切開，避免全部黏成一張卡
  function parseBlocks(raw) {
    const segments = String(raw || '')
      .split(/\r?\n+|(?=\[系統\]\s*任務)|(?<=已列入進行中的任務)|(?<=進行中的任務)/)
      .map(s => s.trim()).filter(Boolean);
    let any = false;
    for (const seg of segments.length ? segments : [raw]) {
      if (parseBlock(seg)) any = true;
    }
    return any;
  }

  /* ============ 地圖層：大地圖 NPC 清單 / 目前地圖 / 傳送點 ============ */
  const MAP_LINE_REJECT = /^(NPC|傳送點|怪物資訊|隊伍搜尋|自動尋路|大地圖|地圖|全部|分類|任務面板|進行中的任務|已完成)/;
  function parseMapLine(raw) {
    const text = normalizeText(raw);
    if (text.length < 3 || text.length > 120) return false;

    // 目前地圖：右上角「[0] 玄巖學院1F 11/2」或「目前地圖:玄巖學院1F」
    let m = text.match(/^\[\d+\]\s*(\S+?)\s+(\d{1,3})\/(\d{1,3})$/);
    if (m) {
      mapState.currentMap = cleanMap(m[1]) || m[1];
      mapState.playerCoord = '(' + m[2] + ',' + m[3] + ')';
      mergeMapIntoQuests();
      return true;
    }
    m = text.match(/(?:目前地圖|現在地圖|所在地圖|地圖)\s*[:：]\s*([^\s，。；、()]{2,20})/);
    if (m && !/NPC|傳送|自動尋路/.test(text)) {
      mapState.currentMap = cleanMap(m[1]) || m[1];
      mergeMapIntoQuests();
      return true;
    }

    // NPC / 地標 / 傳送點清單行：必須有座標或「任務可完成」才收，避免亂抓文字
    const coord = extractCoord(text);
    const questFlag = /任務可完成|可交任務|可完成任務/.test(text);
    if (!coord && !questFlag) return false;
    if (/擊敗|消滅|收集|對話|交談/.test(text)) return false; // 任務說明句不是清單行

    let name = text
      .replace(COORD_RE, '')
      .replace(/[・|]?\s*(任務可完成|可交任務|可完成任務|任務進行中)/g, '')
      .replace(/^(傳送點|NPC)\s*[:：]?\s*/i, '')
      .replace(/[\s・|]+$/, '').replace(/^[\s・|]+/, '').trim();
    // 清單行尾巴常黏等級/數量，砍掉
    name = name.replace(/\s*(Lv\.?\s*\d+|\(\d+\))$/i, '').trim();
    if (!name || name.length < 2 || name.length > 20) return false;
    if (MAP_LINE_REJECT.test(name) || /[，。；、:]/.test(name)) return false;
    if (/自動尋路|怪物資訊|隊伍搜尋|顯示全部|掉落道具/.test(name)) return false; // 祖先區塊黏到按鈕文字
    if (/\s/.test(name) && name.split(' ').length > 2) return false;

    const prev = npcEntries.get(name) || {};
    npcEntries.set(name, {
      name,
      coord: coord || prev.coord || '',
      quest: questFlag || !!prev.quest,
      // 條目本身是地圖名（傳送點）就記自己，否則先掛目前地圖
      map: prev.map || (extractMap(name) === name ? name : mapState.viewMap || mapState.currentMap || ''),
    });
    mergeMapIntoQuests();
    return true;
  }

  // 地圖抓到的 NPC 座標/地圖，回填到對應任務卡
  function mergeMapIntoQuests() {
    for (const q of quests.values()) {
      let entry = null;
      if (q.npc) {
        entry = [...npcEntries.values()].find(e => normNpc(e.name) === normNpc(q.npc))
          || [...npcEntries.values()].find(e => normNpc(e.name).includes(normNpc(q.npc)) || normNpc(q.npc).includes(normNpc(e.name)));
      }
      if (!entry && q.objective) {
        entry = [...npcEntries.values()].find(e => e.name.length >= 3 && q.objective.includes(e.name));
        if (entry && !q.npc) q.npc = entry.name;
      }
      if (entry) {
        if (!q.coord && entry.coord) q.coord = entry.coord;
        if (!q.map && (entry.map || mapState.currentMap)) q.map = entry.map || mapState.currentMap;
        q.complete = !!(q.objective && (q.npc || q.map));
      }
    }
    // 清單行先抓到、目前地圖後抓到時，補上地圖名
    if (mapState.currentMap) {
      for (const e of npcEntries.values()) if (!e.map) e.map = mapState.currentMap;
    }
  }

  function signature() {
    const qs = [...quests.values()].map(q => [q.name, q.objective, q.npc, q.map, q.coord].join('|')).join(';;');
    const es = [...npcEntries.values()].map(e => [e.name, e.coord, e.quest ? 1 : 0, e.map].join('|')).join(';;');
    return qs + '##' + es + '##' + mapState.currentMap + mapState.playerCoord +
      mapState.viewMap + mapState.open + mapState.tab + mapState.switchState;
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
    panel.style.cssText = 'position:fixed;top:60px;right:8px;z-index:999999;width:208px;max-width:88vw;background:rgba(22,17,12,.96);color:#ffe9c4;border:1px solid #c89b4a;border-radius:10px;padding:7px 8px;font:11px/1.45 sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.55)';
    panel.innerHTML =
      '<div id="rqh-head" style="display:flex;justify-content:space-between;align-items:center;cursor:move">' +
        '<b style="color:#ffcf6e;font-size:12px">📜 任務助手</b>' +
        '<span id="rqh-toggle" title="收合/展開" style="cursor:pointer;padding:1px 7px;border:1px solid #6b5322;border-radius:6px;font-size:11px">收合</span>' +
      '</div>' +
      '<div id="rqh-steps" style="display:flex;gap:3px;margin:6px 0;font-size:10px;text-align:center">' +
        '<span data-step="1" style="flex:1;padding:3px 2px;border-radius:6px;background:#6b5322;color:#fff">1 開任務面板</span>' +
        '<span data-step="2" style="flex:1;padding:3px 2px;border-radius:6px;background:#2a2118;color:#a98">2 點任務卡</span>' +
        '<span data-step="3" style="flex:1;padding:3px 2px;border-radius:6px;background:#2a2118;color:#a98">3 自動尋路</span>' +
      '</div>' +
      '<div id="rqh-body" style="max-height:68vh;overflow-y:auto">' +
        '<div id="rqh-map"></div>' +
        '<div id="rqh-list"></div>' +
        '<div id="rqh-status" style="margin-top:6px"></div>' +
        '<button id="rqh-rescan" style="width:100%;margin-top:6px;padding:5px;border:1px solid #6b5322;border-radius:7px;background:#2a2118;color:#ffcf6e;cursor:pointer;font-size:11px">🔄 重新掃描</button>' +
        '<div id="rqh-diag" style="color:#776;font-size:9px;margin-top:4px"></div>' +
      '</div>';
    document.body.appendChild(panel);

    const $ = s => panel.querySelector(s);
    const listEl = $('#rqh-list'), mapEl = $('#rqh-map'), statusEl = $('#rqh-status'), diagEl = $('#rqh-diag'), bodyEl = $('#rqh-body');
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
        ';border-radius:7px;padding:5px 7px;color:' + (colors[kind] || colors.info) + ';font-size:11px">' + html + '</div>';
    }

    function renderMap() {
      const entries = [...npcEntries.values()];
      const questNpcs = entries.filter(e => e.quest);
      mapEl.innerHTML = '';
      const box = document.createElement('div');
      box.style.cssText = 'border:1px solid #3a5a4a;border-radius:8px;padding:6px 7px;margin:0 0 5px;background:#16241c';
      const head = document.createElement('b');
      head.style.color = '#9fd';
      const shownMap = mapState.viewMap || mapState.currentMap;
      head.textContent = '🗺 地圖' + (shownMap ? '：' + shownMap : '') +
        (mapState.playerCoord ? ' ' + mapState.playerCoord : '') +
        (mapState.open ? '（大地圖開著' + (mapState.tab === 'monster' ? '·怪物資訊頁' : mapState.tab === 'npc' ? '·NPC頁' : '') + '）' : '');
      box.appendChild(head);
      const info = document.createElement('div');
      info.style.fontSize = '11px';
      if (!entries.length && mapState.open && mapState.tab === 'monster') {
        info.textContent = mapState.switchState === 'no-npc-tab'
          ? '大地圖已開（怪物資訊頁），但找不到 NPC 分頁按鈕（看到：' + (mapState.tabsSeen.join('/') || '無') + '）。手動點 NPC 分頁，我就會抓座標。'
          : mapState.switchState === 'failed'
            ? '大地圖已開（怪物資訊頁），自動切 NPC 試了 3 次還停在這頁。手動點 NPC 分頁，我就會抓座標。'
            : '大地圖已開（怪物資訊頁）— 正在自動切到 NPC 清單抓座標…';
      } else if (!entries.length && mapState.open) {
        info.textContent = '大地圖已開，正在抓 NPC 和座標…';
      } else if (!entries.length && !mapState.currentMap && !mapState.viewMap) {
        info.textContent = '地圖還沒讀到 — 打開大地圖，我會自動切 NPC 清單抓座標。';
      } else {
        info.textContent = '讀到 NPC/地標 ' + entries.length + ' 個' +
          (questNpcs.length ? '，其中 ' + questNpcs.length + ' 個可交任務：' : '。');
      }
      box.appendChild(info);
      for (const e of questNpcs.slice(0, 5)) {
        const btn = document.createElement('button');
        btn.style.cssText = 'width:100%;margin-top:4px;padding:5px;border:none;border-radius:7px;background:#1e7a4a;color:#fff;cursor:pointer;font-size:11px;font-weight:700';
        btn.textContent = '▶ 去交任務：' + e.name + (e.coord ? ' ' + e.coord : '');
        btn.onclick = () => goQuest({ name: e.name, npc: e.name, map: e.map || mapState.currentMap, coord: e.coord }, btn);
        box.appendChild(btn);
      }
      mapEl.appendChild(box);
    }

    function render() {
      renderMap();
      const arr = [...quests.values()].slice(-6);
      listEl.innerHTML = '';
      if (!arr.length) {
        setStep(1);
        listEl.innerHTML =
          '<div style="border:1px dashed #6b5322;border-radius:8px;padding:7px;color:#e8d5ae">' +
          '<b>還沒讀到任務</b><br>在遊戲裡打開<b>任務面板</b>（或大地圖），' +
          '我會自動抓任務目標、地圖和 NPC，變成下面這種卡片，點卡就帶你去。</div>';
      } else {
        setStep(2);
        for (const q of arr) {
          const card = document.createElement('div');
          card.style.cssText = 'border:1px solid #6b5322;border-radius:8px;padding:6px 7px;margin:4px 0;background:#2a2118';
          const loc = [q.map, q.coord].filter(Boolean).join(' ');
          const title = document.createElement('b');
          title.style.color = '#ffcf6e'; title.textContent = q.name;
          const obj = document.createElement('div');
          obj.textContent = '🎯 ' + (q.objective || '目標還沒抓到 — 開任務面板點這個任務，我再抓一次');
          const locEl = document.createElement('div');
          locEl.style.color = '#9fd';
          locEl.textContent = loc ? '📍 ' + loc : '📍 地點未知（開大地圖後更新）';
          const btn = document.createElement('button');
          btn.style.cssText = 'width:100%;margin-top:4px;padding:5px;border:none;border-radius:7px;background:#c0392b;color:#fff;cursor:pointer;font-size:11px;font-weight:700';
          btn.textContent = q.npc ? '▶ 帶我去找 ' + q.npc : '▶ 帶我去（自動尋路）';
          btn.onclick = () => goQuest(q, btn);
          card.append(title, obj, locEl, btn);
          listEl.appendChild(card);
        }
      }
      diagEl.textContent = '掃描 ' + diag.scans + ' 次 · 任務命中 ' + diag.domHits +
        ' · 地圖命中 ' + diag.mapHits + ' · 任務 ' + quests.size + ' 個 · 地圖NPC ' + npcEntries.size + ' 個' +
        ' · 大地圖' + (mapState.open ? '開(' + (mapState.tab || '分頁不明') + ')' : '關');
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
      let node, hits = 0, mapHits = 0, scanned = 0, parsedMapLines = 0;
      const seen = new Set(), seenMap = new Set();
      while ((node = walker.nextNode()) && scanned < 8000 && (hits < 30 || mapHits < 120)) {
        scanned++;
        const t = normalizeText(node.nodeValue);
        if (!t || t.length > 160) continue;
        const isQuest = QUEST_HINT.test(t) && !/任務可完成|可交任務|可完成任務/.test(t);
        const isMap = MAP_HINT.test(t) || COORD_RE.test(t) || /^\[\d+\]\s*\S+\s+\d{1,3}\/\d{1,3}$/.test(t);
        if (!isQuest && !isMap) continue;

        if (isMap && mapHits < 120) {
          mapHits++;
          // 清單行常被拆成多個節點（名字/・任務可完成/(10,2)），往上找整行
          let el = node.parentElement, done = false;
          for (let i = 0; i < 4 && el && el !== document.body; i++) {
            const bt = normalizeText(el.textContent);
            if (bt.length > 120) break;
            if (bt.length >= 3 && (COORD_RE.test(bt) || /任務可完成|可交任務/.test(bt) || /^\[\d+\]/.test(bt) || /目前地圖|所在地圖/.test(bt))) {
              if (!seenMap.has(bt)) {
                seenMap.add(bt);
                if (parseMapLine(bt)) { parsedMapLines++; done = true; break; }
                // 半行（只有座標/只有任務可完成）解析失敗就繼續往上找整行
              } else if (npcEntries.size) { done = true; break; }
            }
            el = el.parentElement;
          }
          if (!done && !seenMap.has(t)) { seenMap.add(t); if (parseMapLine(t)) parsedMapLines++; }
        }

        if (isQuest && hits < 30) {
          hits++;
          // 往上找區塊祖先，取完整段落（含目標/座標/地圖）
          let el = node.parentElement, parsedBlock = false;
          for (let i = 0; i < 5 && el && el !== document.body; i++) {
            const bt = normalizeText(el.textContent);
            if (bt.length >= 20 && bt.length <= 800) {
              if (!seen.has(bt)) {
                seen.add(bt);
                // 多子列的清單逐列解析，避免整坨黏一起、目標地點互相污染
                if (el.children.length > 1) [...el.children].forEach(c => parseBlocks(c.textContent));
                else parseBlocks(el.textContent);
              }
              parsedBlock = true;
              break;
            }
            el = el.parentElement;
          }
          parseBlock(t); // 單行節點再解析一次，逐任務分卡、不黏整塊
        }
      }
      diag.domHits = hits;
      diag.mapHits = mapHits;
      mergeMapIntoQuests();
      detectMapAndSwitch(parsedMapLines);
      mergeMapIntoQuests();
      notifyIfChanged();
      render(); // 更新診斷數字
    }
    function scheduleScan() {
      if (scanTimer) return;
      scanTimer = setTimeout(() => { scanTimer = null; scanDom(); }, 800);
    }

    /* 大地圖偵測：開在怪物資訊頁也要認得，並自動切 NPC 清單 */
    let mapWasOpen = false, switchAttempts = 0, lastSwitchAt = 0;
    function collectMapTabs() {
      const tabs = { monster: null, party: null, npc: null, teleport: null, labels: [] };
      const els = document.querySelectorAll('button,div,span,a,li,td');
      for (const e of els) {
        if (panel.contains(e) || e.children.length > 2) continue;
        const t = normalizeText(e.textContent);
        if (!t || t.length > 20) continue;
        let kind = '';
        if (/^怪物資訊$|^怪物$/.test(t)) kind = 'monster';
        else if (/^隊伍搜尋$/.test(t)) kind = 'party';
        else if (/^NPC(\s*\(\d+\))?$/i.test(t) || /^NPC(資訊|清單|列表|搜尋)$/i.test(t) || /^人物資訊$/.test(t)) kind = 'npc';
        else if (/^傳送點(\s*\(\d+\))?$/.test(t)) kind = 'teleport';
        if (!kind) continue;
        // 同名多個時取子元素最少（最接近葉節點）的那個，點下去才準
        if (!tabs[kind] || e.children.length < tabs[kind].children.length) tabs[kind] = e;
        if (!tabs.labels.includes(t)) tabs.labels.push(t);
      }
      return tabs;
    }
    function tabMarkedActive(el) {
      for (let e = el, i = 0; e && i < 3; e = e.parentElement, i++) {
        const cls = String(e.className || '');
        if (/(^|[\s_-])(active|selected|current|on)([\s_-]|$)/i.test(cls)) return true;
        if (e.getAttribute && e.getAttribute('aria-selected') === 'true') return true;
      }
      return false;
    }
    function detectMapAndSwitch(parsedMapLines) {
      const tabs = collectMapTabs();
      const open = !!((tabs.monster && tabs.party) ||
        (tabs.npc && (tabs.monster || tabs.party)) ||
        (tabs.teleport && (tabs.monster || tabs.npc)));
      mapState.open = open;
      mapState.tabsSeen = tabs.labels;
      if (!open) {
        mapState.tab = ''; mapState.switchState = '';
        mapWasOpen = false; switchAttempts = 0;
        return;
      }
      if (!mapWasOpen) { mapWasOpen = true; switchAttempts = 0; }

      // 目前看的地圖名（視窗標題整段就是地圖名）+ 底部座標「039 071」
      const titleEl = [...document.querySelectorAll('div,span,td')]
        .filter(e => !panel.contains(e) && e.children.length === 0)
        .map(e => normalizeText(e.textContent))
        .find(t => t.length >= 3 && t.length <= 14 && extractMap(t) === t);
      if (titleEl) mapState.viewMap = titleEl;
      const foot = findByText(/^\d{3}\s+\d{3}$/, 10);
      if (foot) {
        const p = foot.t.split(/\s+/).map(s => parseInt(s, 10));
        mapState.playerCoord = '(' + p[0] + ',' + p[1] + ')';
      }
      // 地圖開著時抓到的 NPC 條目，補上正在看的地圖名
      if (mapState.viewMap) for (const e of npcEntries.values()) if (!e.map) e.map = mapState.viewMap;

      // 現在在哪一頁：分頁標記優先，其次看內容（怪物清單 vs NPC座標行）
      let tab = '';
      if (tabs.npc && tabMarkedActive(tabs.npc)) tab = 'npc';
      else if (tabs.monster && tabMarkedActive(tabs.monster)) tab = 'monster';
      else if (parsedMapLines > 0 || findByText(/任務可完成|可交任務/, 80)) tab = 'npc';
      else if (findByText(/^顯示全部$/, 10) || findByText(/掉落道具/, 30)) tab = 'monster';
      mapState.tab = tab;

      if (tab === 'npc') { mapState.switchState = 'done'; return; }
      // 在怪物頁（或分頁不明且還沒抓到 NPC）→ 自動切 NPC 清單
      const needSwitch = tab === 'monster' || !npcEntries.size;
      if (!needSwitch) return;
      if (!tabs.npc) { mapState.switchState = 'no-npc-tab'; return; }
      if (switchAttempts >= 3) { mapState.switchState = 'failed'; return; }
      if (Date.now() - lastSwitchAt < 2500) { mapState.switchState = 'switching'; return; }
      switchAttempts++;
      lastSwitchAt = Date.now();
      mapState.switchState = 'switching';
      tabs.npc.click();
      setTimeout(scanDom, 700); // 切過去後立刻掃 NPC 座標
    }

    const relevantText = t => {
      const s = normalizeText(String(t || '').slice(0, 8000));
      return QUEST_HINT.test(s) || MAP_HINT.test(s) || COORD_RE.test(s);
    };
    const observer = new MutationObserver(mutations => {
      for (const m of mutations) {
        if (panel.contains(m.target)) continue;
        let relevant = false;
        if (m.type === 'characterData' && relevantText(m.target.nodeValue)) relevant = true;
        m.addedNodes.forEach(n => {
          if (panel.contains(n)) return;
          if (relevantText(n.textContent)) relevant = true;
        });
        if (relevant) { scheduleScan(); return; }
      }
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    setInterval(scheduleScan, 10000); // 保底慢掃，防抖+限量所以不卡

    $('#rqh-rescan').onclick = () => {
      scanDom();
      const mapMsg = npcEntries.size
        ? '地圖讀到 ' + npcEntries.size + ' 個 NPC' + ((mapState.viewMap || mapState.currentMap) ? '（' + (mapState.viewMap || mapState.currentMap) + '）' : '') + '。'
        : mapState.open
          ? '大地圖已開（' + (mapState.tab === 'monster' ? '怪物資訊頁' : '分頁不明') + '），' +
            (mapState.switchState === 'no-npc-tab' ? '找不到 NPC 分頁按鈕，手動點 NPC 分頁再掃。' : '正在自動切 NPC 清單，稍等再掃。')
          : '地圖還沒讀到：打開大地圖再掃一次（會自動切 NPC 清單）。';
      showStatus(quests.size
        ? '掃描完成：讀到 ' + quests.size + ' 個任務。' + mapMsg + '點卡片按鈕就帶你去。'
        : '掃描完成但沒讀到任務。請先打開<b>任務面板</b>再掃。' + mapMsg,
        quests.size ? 'ok' : 'err');
    };

    /* ============ 尋路層：每步驗證、失敗講清楚+手動步驟 ============ */
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    function findByText(re, maxLen) {
      const els = [...document.querySelectorAll('button,div,span,a,li,td,tr,p')];
      const found = els
        .map(e => ({ e, t: normalizeText(e.textContent) }))
        .filter(x => !panel.contains(x.e) && x.e.children.length < 6 &&
          x.t.length > 0 && x.t.length <= (maxLen || 80) && re.test(x.t))
        .sort((a, b) => a.t.length - b.t.length || a.e.children.length - b.e.children.length)[0];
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
        let mapBtn = findByText(/^大地圖$/, 10) || findByText(/^地圖$/, 10) || findByText(/大地圖|🗺/, 16);
        if (mapBtn) mapBtn.e.click();
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', bubbles: true }));
        await sleep(900);
        scanDom(); // 若開在怪物資訊頁，這裡會自動切 NPC 清單
        if (mapState.open && mapState.tab === 'monster') { await sleep(1000); scanDom(); }
        const mapOpen = !!(findByText(/自動尋路/, 20) || findByText(/任務可完成|可交任務/, 80) ||
          findByText(/NPC\s*\(\d+\)/, 30) || findByText(/傳送點|怪物資訊/, 40) || npcEntries.size);
        if (!mapOpen) {
          log[log.length - 1] = '❌ 1/3 大地圖沒開成（找不到大地圖按鈕，M 鍵也沒反應）';
          paint('手動：點遊戲右下選單的「大地圖」，開好後再點一次這張卡。', 'err');
          return;
        }
        log[log.length - 1] = '✅ 1/3 大地圖已開'; paint();

        // 步驟 2：選目標 NPC
        log.push('⏳ 2/3 找 ' + (q.npc || '任務目標') + '…'); paint();
        let target = null;
        if (q.npc) {
          const variants = [...new Set([q.npc, q.npc.replace(/販賣/g, '販售'), q.npc.replace(/販售/g, '販賣'),
            q.npc.slice(0, Math.min(4, q.npc.length))])].filter(v => v.length >= 2);
          for (const v of variants) { target = findByText(new RegExp(esc(v)), 80); if (target) break; }
        }
        if (!target) target = findByText(/任務可完成|可交任務/, 80);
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
        const go = findByText(/^自動尋路$/, 10) || findByText(/自動尋路/, 24) ||
          findByText(/^尋路前往$|^尋路$/, 10) || findByText(/^移動$/, 10);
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
      toggle.textContent = hide ? '展開' : '收合';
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
  window.__rqhTest = { parseBlock, parseBlocks, parseMapLine, quests, npcEntries, mapState };
})();
