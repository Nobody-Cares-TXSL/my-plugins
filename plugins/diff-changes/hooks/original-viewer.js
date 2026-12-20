export function openOriginalComparison(files,req) {
  const fs=require('node:fs'), p=require('node:path'), os=require('node:os'), {spawn}=require('node:child_process')
  const mode=['split','stack','swipe'].includes(req.mode)?req.mode:'split'
  const split=Math.max(0,Math.min(100,Math.round(Number(req.split)||0)))
  const sources=files.map(f=>{
    if(!f)return null
    const fd=fs.openSync(f,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
    try{
      const st=fs.fstatSync(fd)
      if(!st.isFile()||st.size>4_000_000)throw Error('原始截图超过 4 MB 或不是普通文件')
      const b=fs.readFileSync(fd)
      if(!b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('没有可放大的 PNG 原图')
      return 'data:image/png;base64,'+b.toString('base64')
    }finally{fs.closeSync(fd)}
  })
  if(!sources.some(Boolean))throw Error('没有可放大的原图')
  const dir=fs.mkdtempSync(p.join(os.tmpdir(),'diff-original-'))
  const file=p.join(dir,'对比原图.html')
  const state=JSON.stringify({mode,split,sources})
  const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>Diff Changes · 原图</title>'+
    '<style>:root{color-scheme:dark;font:16px system-ui;background:#111722;color:#e9effb}body{margin:0}header{position:sticky;top:0;z-index:3;padding:14px;background:#192233;display:flex;align-items:center;gap:8px;flex-wrap:wrap;box-shadow:0 2px 7px #0008}button{font:inherit;padding:7px 11px;cursor:pointer}button[aria-pressed=true]{background:#a5d7ff;color:#111722}input{width:min(330px,64vw)}main{padding:14px;display:grid;gap:20px;align-items:start}main.split{grid-template-columns:repeat(2,minmax(0,1fr))}figure{margin:0;min-width:0;overflow:auto}figcaption{padding:5px 0 8px;color:#adc3e5}img{display:block;height:auto;max-width:100%;cursor:zoom-in}figure.zoom img{width:auto;max-width:none;height:auto;cursor:zoom-out}.wipe{position:relative;width:100%;touch-action:none;cursor:ew-resize}.wipe img{width:100%;cursor:ew-resize}.wipe img+img{position:absolute;inset:0;height:100%;object-fit:contain;object-position:top left}.seam{position:absolute;top:0;bottom:0;width:2px;background:white;pointer-events:none}.labels{display:flex;justify-content:space-between}main.stack{grid-template-columns:minmax(0,1fr)}.hint{color:#adc3e5}[hidden]{display:none!important}</style>'+
    '<header><strong>对比原图</strong><button data-mode="split">并排</button><button data-mode="stack">上下</button><button data-mode="swipe">滑动</button><button id="zoom" aria-pressed="false">原始像素 1:1</button><label id="slide">分割线 <input id="range" type="range" min="0" max="100" aria-label="分割线"><output id="percent"></output></label><span class="hint" id="hint"></span></header><main></main>'+
    '<script>const s='+state+';const root=document.querySelector("main"),range=document.querySelector("#range"),zoom=document.querySelector("#zoom");let large=false,fromSwipe=false;function img(n){const i=new Image();i.src=s.sources[n];i.alt=n?"修改后":"修改前";i.draggable=false;return i}function apply(v){s.split=Math.max(0,Math.min(100,Math.round(v)));range.value=s.split;document.querySelector("#percent").value=s.split+"%";const a=document.querySelector(".wipe img+img"),h=document.querySelector(".seam");if(a)a.style.clipPath="inset(0 "+(100-s.split)+"% 0 0)";if(h)h.style.left=s.split+"%"}function draw(){root.className=s.mode;root.replaceChildren();document.querySelectorAll("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode===s.mode)));document.querySelector("#slide").hidden=s.mode!=="swipe"||!s.sources.every(Boolean);zoom.setAttribute("aria-pressed",String(large));document.querySelector("#hint").textContent=s.mode==="swipe"?"可点击或拖动分割线；点 1:1 看原像素":"点击图片切换适应窗口 / 原始像素";if(s.mode==="swipe"&&s.sources.every(Boolean)){const f=document.createElement("figure"),w=document.createElement("div"),h=document.createElement("div"),caption=document.createElement("figcaption");w.className="wipe";if(large)w.style.width=Math.max(...s.sizes)+"px";h.className="seam";caption.className="labels";for(const t of ["修改前","修改后"]){const a=document.createElement("span");a.textContent=t;caption.append(a)}w.append(img(1),img(0),h);f.append(caption,w);root.append(f);w.onpointerdown=e=>{w.setPointerCapture(e.pointerId);move(e)};w.onpointermove=e=>{if(w.hasPointerCapture(e.pointerId))move(e)};function move(e){const r=w.getBoundingClientRect();apply((e.clientX-r.left)*100/r.width)}}else{for(let n=0;n<2;n++){const f=document.createElement("figure"),title=document.createElement("figcaption");title.textContent=n?"修改后":"修改前";f.classList.toggle("zoom",large);f.append(title);if(s.sources[n]){const i=img(n);i.onclick=()=>{f.classList.toggle("zoom")};f.append(i)}else f.append("无图");root.append(f)}}apply(s.split)}document.querySelectorAll("[data-mode]").forEach(b=>b.onclick=()=>{s.mode=b.dataset.mode;draw()});range.oninput=()=>apply(Number(range.value));zoom.onclick=()=>{large=!large;draw()};Promise.all(s.sources.map(src=>new Promise(r=>{if(!src){r(0);return}const x=new Image();x.onload=()=>r(x.naturalWidth);x.onerror=()=>r(0);x.src=src}))).then(w=>{s.sizes=w;draw()});</script>'
  fs.writeFileSync(file,html,{mode:0o600,flag:'wx'})
  if(req.test===true)return {ok:true,file}
  return new Promise((resolve,reject)=>{
    const child=spawn('xdg-open',[file],{detached:true,stdio:'ignore'})
    child.once('error',reject);child.once('spawn',()=>{child.unref();resolve({ok:true})})
  })
}
export const originalViewerSource='const openOriginalComparison='+openOriginalComparison.toString()+';'
