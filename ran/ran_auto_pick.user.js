// ==UserScript==
// @name         RAN WEB 自動撿
// @namespace    kanna.ran
// @version      2.4.0
// @description  定時按空白鍵撿取＋撿到清單（掃 DOM 系統訊息/背包變化抓物品名）。小介面：開關、間隔手動調整 0.05–3秒（滑桿/輸入框＋0.1/0.2/0.3/0.5/1/2秒快速選項）、狀態、清單一眼看清。預設關，Alt+P 開關，打字/切分頁自動暫停。外部自動化違反條款，可能停權，自行承擔。
// @match        https://ranweb.net/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==
(() => {
  'use strict';
  if (window.__ranAutoPick) return;
  window.__ranAutoPick = true;
  const INTERVALS=[100,200,300,500,1000,2000], LS='ranAutoPick.v2';
  const state={enabled:false,interval:500,collapsed:false,presses:0,timer:null,_s:''};
  try{const s=JSON.parse(localStorage.getItem(LS)||'{}');if(typeof s.interval==='number'&&isFinite(s.interval))state.interval=Math.min(3000,Math.max(50,Math.round(s.interval/10)*10));state.collapsed=!!s.collapsed;}catch(e){}
  const save=()=>{try{localStorage.setItem(LS,JSON.stringify({interval:state.interval,collapsed:state.collapsed}));}catch(e){}};

  /* ---------- 撿到清單 ---------- */
  const loot=new Map();       // name -> {name,count,last,source}
  const recent=new Map();     // name -> {t,source} 跨來源去重（系統訊息+背包同一次撿取只算一次）
  let lootHits=0;             // 成功抓到的筆數（診斷用：0 = DOM 沒出現撿取訊息）
  function cleanName(n){
    if(!n)return '';
    n=String(n).trim().replace(/^[\[【「『"']+|[\]】」』"']+$/g,'').replace(/[。！!]+$/,'').trim();
    n=n.replace(/^(?:了|的|道具|物品)\s*/,'').replace(/\s*(?:個|瓶|張|件)$/,'').trim();
    return n;
  }
  function validName(n){
    if(!n||n.length<1||n.length>24)return false;
    if(/^\d+$/.test(n))return false;
    if(/[，。；：、？?！!]/.test(n))return false;
    if(/(任務|經驗|等級|技能|傷害|攻擊|使用|完成|失敗|聊天|系統|公告|清單|HP|MP|SP|EXP)/i.test(n))return false;
    if(/[（(]\d+[種個）)]/.test(n))return false;
    return true;
  }
  // 解析一行系統訊息 -> {name,count} 或 null。只認明確撿取句式，不猜。
  function parseLine(line){
    if(!line)return null;
    const s=String(line).trim();
    if(!s||s.length>80)return null;
    let m;
    // 金錢：+1,200 金幣 / 金幣 +1200 / 獲得 1200 金錢
    m=s.match(/\+\s*([\d,]+)\s*(?:金幣|金錢|G\b)/i)||s.match(/(?:金幣|金錢)\s*\+\s*([\d,]+)/)||s.match(/(?:獲得|取得|撿到|拾取|得到)\s*([\d,]+)\s*(?:金幣|金錢)/);
    if(m)return{name:'金幣',count:parseInt(m[1].replace(/,/g,''),10)||0};
    // 中文撿取動詞：獲得/取得/撿到/撿取/拾取/拾獲/得到/入手 X [xN]
    m=s.match(/(?:獲得了|取得了|獲得|取得|撿到了|撿到|撿取|拾取了|拾取|拾獲|得到了|得到|入手)\s*[:：]?\s*(.+?)(?:\s*[x×*]\s*(\d+))?\s*$/);
    if(m){const name=cleanName(m[1]);if(validName(name))return{name,count:m[2]?+m[2]:1};}
    // X xN 已放入背包 / 進入背包
    m=s.match(/^(.+?)(?:\s*[x×*]\s*(\d+))?\s*(?:已)?(?:放入背包|進入背包|存入背包)\s*$/);
    if(m){const name=cleanName(m[1]);if(validName(name))return{name,count:m[2]?+m[2]:1};}
    // 英文：Picked up / Obtained / Acquired / Received / Looted X [xN]
    m=s.match(/(?:Picked up|Obtained|Acquired|Received|Looted)\s*[:：]?\s*(.+?)(?:\s*[x×]\s*(\d+))?\s*$/i);
    if(m){const name=cleanName(m[1]);if(validName(name))return{name,count:m[2]?+m[2]:1};}
    return null;
  }
  function addLoot(name,count,source){
    name=cleanName(name);count=+count||1;
    if(!validName(name)||count<=0)return false;
    const now=Date.now(),r=recent.get(name);
    // 同一物品 2 秒內被另一來源又報一次 = 同一次撿取，不重複計
    if(r&&r.source!==source&&now-r.t<2000){recent.set(name,{t:now,source:r.source});return false;}
    recent.set(name,{t:now,source});
    const cur=loot.get(name)||{name,count:0,last:0,source};
    cur.count+=count;cur.last=now;cur.source=source;loot.set(name,cur);
    lootHits++;renderLoot();return true;
  }
  const lastLine=new Map(); // 同一句訊息 800ms 內重複出現 = 畫面重繪，不重複計
  function processText(text,source){
    if(!text)return 0;let n=0;const now=Date.now();
    for(const line of String(text).split(/[\n\r]+/)){
      const key=line.trim();if(!key)continue;
      if(now-(lastLine.get(key)||0)<800)continue;
      const p=parseLine(line);
      if(p){lastLine.set(key,now);if(addLoot(p.name,p.count,source||'訊息'))n++;}
    }
    if(lastLine.size>200)for(const[k,t]of lastLine)if(now-t>5000)lastLine.delete(k);
    return n;
  }
  /* 背包變化：找 id/class 像 bag/inventory/backpack 的容器，解析「名稱 xN」，
     第一次只建基準（開背包不灌清單），之後數量增加才算撿到。找不到容器就沒這路。 */
  let bagBase=null,bagTimer=null;
  function bagContainer(){
    const els=document.querySelectorAll('[id*="bag" i],[class*="bag" i],[id*="inventory" i],[class*="inventory" i],[id*="backpack" i],[class*="backpack" i]');
    for(const e of els){if(e.id!=='ran-auto-pick'&&!(e.closest&&e.closest('#ran-auto-pick')))return e;}
    return null;
  }
  function snapshotBackpack(){
    const c=bagContainer();if(!c)return 0;
    const cur=new Map();
    const nodes=c.querySelectorAll('*');
    for(let i=0;i<nodes.length&&i<500;i++){
      const e=nodes[i];if(e.children&&e.children.length)continue;
      const t=(e.textContent||'').trim();if(!t||t.length>40)continue;
      const m=t.match(/^(.+?)\s*[x×*]\s*(\d+)$/)||t.match(/^(.+?)\s*[（(](\d+)[）)]$/);
      if(m){const name=cleanName(m[1]);if(validName(name))cur.set(name,(cur.get(name)||0)+(+m[2]));}
      else if(validName(cleanName(t))&&!cur.has(cleanName(t)))cur.set(cleanName(t),1);
    }
    if(!bagBase){bagBase=cur;return 0;}   // 基準，不計
    let added=0;
    cur.forEach((cnt,name)=>{const before=bagBase.get(name)||0;if(cnt>before&&addLoot(name,cnt-before,'背包'))added++;});
    bagBase=cur;return added;
  }
  function scheduleBag(){clearTimeout(bagTimer);bagTimer=setTimeout(()=>{try{snapshotBackpack();}catch(e){}},300);}

  /* DOM 觀察：只看新增文字/文字變化，忽略自己面板，不掃全頁、不碰 innerText */
  const seenText=new WeakMap();
  function handleNode(node){
    if(!node)return;
    if(node.nodeType===3){
      const p=node.parentElement;
      if(p&&p.closest&&p.closest('#ran-auto-pick'))return; // 自己面板的文字不掃（防自我觸發）
      const t=node.nodeValue||'';
      if(seenText.get(node)===t)return;seenText.set(node,t);
      if(t.trim())processText(t,'訊息');
      return;
    }
    if(node.nodeType!==1)return;
    if(node.id==='ran-auto-pick'||(node.closest&&node.closest('#ran-auto-pick')))return;
    const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
    let n,count=0;
    while((n=walker.nextNode())&&count<200){count++;handleNode(n);}
  }
  let observer=null;
  function startObserver(){
    if(observer||!document.body)return;
    observer=new MutationObserver(muts=>{
      let outside=false;
      for(const mu of muts){
        const t=mu.target;
        const inPanel=t&&(t.id==='ran-auto-pick'||(t.closest&&t.closest('#ran-auto-pick'))||(t.parentElement&&t.parentElement.closest&&t.parentElement.closest('#ran-auto-pick')));
        if(inPanel)continue;
        outside=true;
        if(mu.type==='characterData')handleNode(mu.target);
        else if(mu.addedNodes)mu.addedNodes.forEach(handleNode);
      }
      if(outside)scheduleBag();
    });
    observer.observe(document.body,{childList:true,subtree:true,characterData:true});
    scheduleBag(); // 建背包基準（若容器已存在）
  }

  /* ---------- 自動撿（空白鍵） ---------- */
  function press(){
    const t=document.querySelector('canvas')||document.body||document;
    const ev=ty=>new KeyboardEvent(ty,{key:' ',code:'Space',keyCode:32,which:32,bubbles:true,cancelable:true,composed:true});
    t.dispatchEvent(ev('keydown'));t.dispatchEvent(ev('keypress'));
    setTimeout(()=>{try{t.dispatchEvent(ev('keyup'));}catch(e){}},40);
    state.presses++;
  }
  const typing=()=>{const e=document.activeElement;if(!e)return false;if(e.closest&&e.closest('#ran-auto-pick'))return false;const g=(e.tagName||'').toUpperCase();return g==='INPUT'||g==='TEXTAREA'||g==='SELECT'||e.isContentEditable===true;};
  const pause=()=>document.hidden?'切分頁暫停':typing()?'打字暫停':'';
  let dot,status,toggle,body,collapseBtn,lootHead,lootList,slider,numInput;const iBtns=[];
  const clampInterval=ms=>Math.min(3000,Math.max(50,Math.round((+ms||500)/10)*10));
  function setIntervalMs(ms){state.interval=clampInterval(ms);save();refresh();}
  function setStatus(txt,on){
    if(state._s===txt)return;state._s=txt;
    if(status)status.textContent=txt;
    if(dot)dot.style.background=on?'#3ddc84':'#666';
  }
  function renderLoot(){
    if(!lootList)return;
    lootHead.textContent='撿到清單（'+loot.size+'種）';
    lootList.textContent='';
    if(!loot.size){
      lootList.appendChild(el('div','color:#8f8262;','還沒抓到撿取訊息'));
      return;
    }
    const rows=[...loot.values()].sort((a,b)=>b.last-a.last).slice(0,12);
    for(const r of rows){
      const row=el('div','display:flex;gap:4px;padding:1px 0;border-bottom:1px solid rgba(138,109,47,.25);');
      row.appendChild(el('span','flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',r.name));
      row.appendChild(el('b','color:#ffd76a;flex:none;','×'+r.count));
      lootList.appendChild(row);
    }
  }
  function clearLoot(){loot.clear();recent.clear();lootHits=0;bagBase=null;scheduleBag();renderLoot();}
  function refresh(){
    if(!toggle)return;
    toggle.textContent=state.enabled?'■ 停':'▶ 撿';
    toggle.style.background=state.enabled?'#c0392b':'#8a6d2f';
    if(slider&&document.activeElement!==slider)slider.value=state.interval/1000;
    if(numInput&&document.activeElement!==numInput)numInput.value=(state.interval/1000).toFixed(2);
    iBtns.forEach(b=>{const on=+b.dataset.ms===state.interval;b.style.background=on?'#8a6d2f':'transparent';b.style.color=on?'#fff':'#cbbd93';b.style.fontWeight=on?'700':'400';});
    body.style.display=state.collapsed?'none':'block';
    collapseBtn.textContent=state.collapsed?'＋':'－';
    if(!state.enabled)setStatus('關 · '+state.presses+'次',false);
  }
  function tick(){
    if(!state.enabled)return;
    const p=pause();
    if(p){setStatus(p+' · '+state.presses+'次',false);state.timer=setTimeout(tick,250);return;}
    press();setStatus('撿中 · '+state.presses+'次',true);
    state.timer=setTimeout(tick,state.interval);
  }
  function setEnabled(on){
    state.enabled=!!on;clearTimeout(state.timer);refresh();
    if(state.enabled){setStatus('撿中 · '+state.presses+'次',true);state.timer=setTimeout(tick,50);}
  }
  function el(tag,css,text){const n=document.createElement(tag);n.style.cssText=css;if(text!=null)n.textContent=text;return n;}
  function build(){
    const panel=el('div','position:fixed;right:8px;bottom:100px;z-index:2147483647;width:168px;background:rgba(18,14,8,.92);color:#f5e6c4;border:1px solid #8a6d2f;border-radius:8px;font:11px/1.4 sans-serif;padding:6px;box-sizing:border-box;user-select:none;');
    panel.id='ran-auto-pick';
    const head=el('div','display:flex;align-items:center;gap:5px;cursor:move;');
    dot=el('span','width:8px;height:8px;border-radius:50%;background:#666;flex:none;');
    head.appendChild(dot);
    head.appendChild(el('b','font-size:11px;color:#ffd76a;flex:1;','自動撿'));
    status=el('span','color:#cbbd93;font-size:11px;','關 · 0次');
    head.appendChild(status);
    collapseBtn=el('button','border:0;background:transparent;color:#cbbd93;cursor:pointer;font-size:12px;padding:0 2px;','－');
    collapseBtn.title='收合/展開';
    collapseBtn.addEventListener('click',()=>{state.collapsed=!state.collapsed;save();refresh();});
    head.appendChild(collapseBtn);
    panel.appendChild(head);
    body=el('div','margin-top:6px;');
    const row=el('div','display:flex;gap:4px;');
    toggle=el('button','flex:1;border:0;border-radius:6px;padding:6px 0;font-size:12px;font-weight:700;cursor:pointer;background:#8a6d2f;color:#fff;','▶ 撿');
    toggle.addEventListener('click',()=>setEnabled(!state.enabled));
    row.appendChild(toggle);
    body.appendChild(row);
    const iRow=el('div','display:flex;gap:3px;margin-top:4px;');
    INTERVALS.forEach(ms=>{
      const b=el('button','flex:1;border:1px solid #8a6d2f;border-radius:5px;padding:4px 0;font-size:10px;cursor:pointer;background:transparent;color:#cbbd93;',(ms/1000)+'s');
      b.dataset.ms=ms;b.title='每 '+(ms/1000)+' 秒按一次';
      b.addEventListener('click',()=>setIntervalMs(ms));
      iBtns.push(b);iRow.appendChild(b);
    });
    body.appendChild(iRow);
    const sRow=el('div','display:flex;align-items:center;gap:4px;margin-top:4px;');
    slider=el('input','flex:1;min-width:0;height:14px;cursor:pointer;accent-color:#c9a24a;');
    slider.type='range';slider.min='0.05';slider.max='3';slider.step='0.05';slider.value=state.interval/1000;
    slider.title='拖動調整間隔（0.05–3 秒）';
    slider.addEventListener('input',()=>setIntervalMs(parseFloat(slider.value)*1000));
    sRow.appendChild(slider);
    numInput=el('input','width:42px;flex:none;background:#241a0c;color:#ffd76a;border:1px solid #8a6d2f;border-radius:4px;padding:2px 3px;font-size:11px;box-sizing:border-box;');
    numInput.type='number';numInput.min='0.05';numInput.max='3';numInput.step='0.05';numInput.value=(state.interval/1000).toFixed(2);
    numInput.title='手動輸入間隔秒數（0.05–3）';
    const applyNum=()=>{const v=parseFloat(numInput.value);if(isFinite(v))setIntervalMs(v*1000);numInput.value=(state.interval/1000).toFixed(2);};
    numInput.addEventListener('change',applyNum);
    numInput.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Enter'){applyNum();numInput.blur();}});
    sRow.appendChild(numInput);
    sRow.appendChild(el('span','color:#cbbd93;font-size:10px;flex:none;','秒'));
    body.appendChild(sRow);
    const lootBar=el('div','display:flex;align-items:center;gap:4px;margin-top:6px;');
    lootHead=el('b','flex:1;color:#ffd76a;font-size:11px;','撿到清單（0種）');
    lootBar.appendChild(lootHead);
    const clearBtn=el('button','border:1px solid #8a6d2f;border-radius:4px;background:transparent;color:#cbbd93;cursor:pointer;font-size:10px;padding:1px 5px;','清除');
    clearBtn.addEventListener('click',clearLoot);
    lootBar.appendChild(clearBtn);
    body.appendChild(lootBar);
    lootList=el('div','margin-top:2px;max-height:120px;overflow-y:auto;');
    body.appendChild(lootList);
    body.appendChild(el('div','margin-top:4px;color:#8f8262;font-size:10px;','Alt+P 開關'));
    panel.appendChild(body);
    let drag=null;
    head.addEventListener('mousedown',e=>{if(e.target===collapseBtn)return;const r=panel.getBoundingClientRect();drag={dx:e.clientX-r.left,dy:e.clientY-r.top};e.preventDefault();});
    document.addEventListener('mousemove',e=>{if(!drag)return;panel.style.left=Math.max(0,e.clientX-drag.dx)+'px';panel.style.top=Math.max(0,e.clientY-drag.dy)+'px';panel.style.right='auto';panel.style.bottom='auto';});
    document.addEventListener('mouseup',()=>drag=null);
    document.body.appendChild(panel);
    refresh();renderLoot();startObserver();
  }
  document.addEventListener('keydown',e=>{if(e.altKey&&(e.key==='p'||e.key==='P')){e.preventDefault();setEnabled(!state.enabled);}});
  if(document.body)build();else document.addEventListener('DOMContentLoaded',build);
  window.__ranAutoPickTest={state,setEnabled,setIntervalMs,clampInterval,press,pause,parseLine,processText,addLoot,clearLoot,snapshotBackpack,loot,get lootHits(){return lootHits;}};
})();
