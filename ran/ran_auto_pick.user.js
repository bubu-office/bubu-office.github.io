// ==UserScript==
// @name         RAN WEB 自動撿
// @namespace    kanna.ran
// @version      2.0.0
// @description  定時按空白鍵撿取。小介面：開關、間隔、狀態一眼看清。預設關，Alt+P 開關，打字/切分頁自動暫停。外部自動化違反條款，可能停權，自行承擔。
// @match        https://ranweb.net/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==
(() => {
  'use strict';
  if (window.__ranAutoPick) return;
  window.__ranAutoPick = true;
  const INTERVALS=[300,500,1000], LS='ranAutoPick.v2';
  const state={enabled:false,interval:500,collapsed:false,presses:0,timer:null,_s:''};
  try{const s=JSON.parse(localStorage.getItem(LS)||'{}');if(INTERVALS.includes(s.interval))state.interval=s.interval;state.collapsed=!!s.collapsed;}catch(e){}
  const save=()=>{try{localStorage.setItem(LS,JSON.stringify({interval:state.interval,collapsed:state.collapsed}));}catch(e){}};
  function press(){
    const t=document.querySelector('canvas')||document.body||document;
    const ev=ty=>new KeyboardEvent(ty,{key:' ',code:'Space',keyCode:32,which:32,bubbles:true,cancelable:true,composed:true});
    t.dispatchEvent(ev('keydown'));t.dispatchEvent(ev('keypress'));
    setTimeout(()=>{try{t.dispatchEvent(ev('keyup'));}catch(e){}},40);
    state.presses++;
  }
  const typing=()=>{const e=document.activeElement;if(!e)return false;const g=(e.tagName||'').toUpperCase();return g==='INPUT'||g==='TEXTAREA'||g==='SELECT'||e.isContentEditable===true;};
  const pause=()=>document.hidden?'切分頁暫停':typing()?'打字暫停':'';
  let dot,status,toggle,body,collapseBtn;const iBtns=[];
  function setStatus(txt,on){
    if(state._s===txt)return;state._s=txt;
    if(status)status.textContent=txt;
    if(dot)dot.style.background=on?'#3ddc84':'#666';
  }
  function refresh(){
    if(!toggle)return;
    toggle.textContent=state.enabled?'■ 停':'▶ 撿';
    toggle.style.background=state.enabled?'#c0392b':'#8a6d2f';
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
    const panel=el('div','position:fixed;right:8px;bottom:100px;z-index:2147483647;width:150px;background:rgba(18,14,8,.92);color:#f5e6c4;border:1px solid #8a6d2f;border-radius:8px;font:11px/1.4 sans-serif;padding:6px;box-sizing:border-box;user-select:none;');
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
    INTERVALS.forEach(ms=>{
      const b=el('button','flex:1;border:1px solid #8a6d2f;border-radius:6px;padding:6px 0;font-size:11px;cursor:pointer;background:transparent;color:#cbbd93;',(ms/1000)+'s');
      b.dataset.ms=ms;
      b.addEventListener('click',()=>{state.interval=ms;save();refresh();if(state.enabled)setStatus('撿中 · '+state.presses+'次',true);});
      iBtns.push(b);row.appendChild(b);
    });
    body.appendChild(row);
    body.appendChild(el('div','margin-top:4px;color:#8f8262;font-size:10px;','Alt+P 開關'));
    panel.appendChild(body);
    let drag=null;
    head.addEventListener('mousedown',e=>{if(e.target===collapseBtn)return;const r=panel.getBoundingClientRect();drag={dx:e.clientX-r.left,dy:e.clientY-r.top};e.preventDefault();});
    document.addEventListener('mousemove',e=>{if(!drag)return;panel.style.left=Math.max(0,e.clientX-drag.dx)+'px';panel.style.top=Math.max(0,e.clientY-drag.dy)+'px';panel.style.right='auto';panel.style.bottom='auto';});
    document.addEventListener('mouseup',()=>drag=null);
    document.body.appendChild(panel);
    refresh();
  }
  document.addEventListener('keydown',e=>{if(e.altKey&&(e.key==='p'||e.key==='P')){e.preventDefault();setEnabled(!state.enabled);}});
  if(document.body)build();else document.addEventListener('DOMContentLoaded',build);
  window.__ranAutoPickTest={state,setEnabled,press,pause};
})();
