// Runs in the browser with a uniquely resolved, already-selected root.
// Returns rendered CSS-pixel rectangles, not a claim about framework component ownership.
export function measureBoundary(root,{width,height,viewportOnly=false}) {
  const parent=e=>e.assignedSlot||e.parentElement||(e.getRootNode()?.host||null)
  const actual = box=>({l:box.left,t:box.top,r:box.right,b:box.bottom})
  const cut=(a,b,x=true,y=true)=>({l:x?Math.max(a.l,b.l):a.l,t:y?Math.max(a.t,b.t):a.t,r:x?Math.min(a.r,b.r):a.r,b:y?Math.min(a.b,b.b):a.b})
  const valid=r=>r.r-r.l>0.5&&r.b-r.t>0.5
  const combine=rs=>({l:Math.min(...rs.map(r=>r.l)),t:Math.min(...rs.map(r=>r.t)),r:Math.max(...rs.map(r=>r.r)),b:Math.max(...rs.map(r=>r.b))})
  const surface=viewportOnly?{l:0,t:0,r:width,b:height}:{l:-scrollX,t:-scrollY,r:width-scrollX,b:height-scrollY}
  const clipOverflow=x=>/^(hidden|clip|scroll|auto)$/.test(x)
  // One synchronous measurement, no DOM writes: every descendant shares the
  // same ancestor styles and clipping geometry for the duration of this call.
  // Never retain them across frames, page edits, scrolling or independent picks.
  const snapshots=new WeakMap()
  function info(el){
    let n=snapshots.get(el);if(n)return n
    const s=getComputedStyle(el)
    n={style:s,hidden:s.opacity==='0'||s.contentVisibility==='hidden',fixed:s.position==='fixed',
       transformed:s.transform!=='none',approx:null,clips:null,clipRect:null}
    snapshots.set(el,n);return n
  }
  function approx(n){
    if(n.approx===null){
      const s=n.style
      n.approx=!!(s.clipPath!=='none'||(s.maskImage&&s.maskImage!=='none')||n.transformed||
        s.borderRadius!=='0px'||s.boxShadow!=='none'||s.filter!=='none')
    }
    return n.approx
  }
  function clipOf(el,n){
    if(n.clips===false)return null
    if(n.clipRect)return n.clipRect
    const s=n.style,paint=/paint|strict|content/.test(s.contain)
    const x=paint||clipOverflow(s.overflowX),y=paint||clipOverflow(s.overflowY)
    if(!x&&!y){n.clips=false;return null}
    const q=el.getBoundingClientRect()
    const sx=el.offsetWidth?q.width/el.offsetWidth:1,sy=el.offsetHeight?q.height/el.offsetHeight:1
    const l=q.left+(el.clientLeft||0)*sx,t=q.top+(el.clientTop||0)*sy
    return n.clipRect=[{l,t,r:l+el.clientWidth*sx,b:t+el.clientHeight*sy},x,y]
  }
  const flags=new Set(), ownerId=root.getAttribute('data-diff-id')
  function walk(root,limit){
    const out=[root], found=new Set(out)
    for(let i=0;i<out.length;i++){
      if(out.length>limit)return null
      const el=out[i]
      const children=el.shadowRoot?[...el.shadowRoot.children]:
        el.localName==='slot'&&el.assignedElements?.().length?el.assignedElements({flatten:true}):[...el.children]
      for(const x of children)if(!found.has(x)){found.add(x);out.push(x)}
    }
    return out
  }
  const descendants=walk(root,900)
  if(!descendants)return {status:'unreliable',reason:'组件后代超过 900，不能可靠测量'}
  const seen=new Set(descendants)
  function boxes(el) {
    const here=info(el),s=here.style
    if(s.display==='none'||s.visibility!=='visible'||here.hidden)return []
    const rects=[...el.getClientRects()].map(actual).filter(valid)
    if(!rects.length)return []
    const clipping=[]
    let fixed=null, viewportFixed=false, outsideFixed=false
    for(let n=el;n;n=parent(n))if(info(n).fixed){fixed=n;break}
    if(fixed){
      let context=null
      for(let n=parent(fixed);n;n=parent(n)){
        const s=info(n).style
        if([s.transform,s.perspective,s.filter,s.backdropFilter,s.translate,s.rotate,s.scale].some(v=>v&&v!=='none')||
           /layout|paint|strict|content/.test(s.contain)||s.contentVisibility==='auto'||
           /transform|perspective|filter|contain/.test(s.willChange)){context=n;break}
      }
      viewportFixed=!context
      if(context)flags.add('定位容器内的固定元素按可见矩形近似')
    }
    for(let n=el;n&&n!==document.documentElement;n=parent(n)){
      const a=info(n)
      if(a.hidden)return []
      if(approx(a))flags.add('矩形边界不等于轮廓、阴影或滤镜')
      if(outsideFixed&&viewportFixed)continue
      if(n===fixed)outsideFixed=true
      if(n===el||n===document.body)continue
      const clip=clipOf(n,a)
      if(clip){
        if(a.transformed)flags.add('变换的裁剪容器仅近似')
        clipping.push(clip)
      }
    }
    return rects.map(r=>{
      const vis=clipping.reduce((curr,[bound,x,y])=>cut(curr,bound,x,y),r)
      if(vis.l!==r.l||vis.t!==r.t||vis.r!==r.r||vis.b!==r.b) flags.add('已按滚动或裁剪容器限制边界')
      return cut(vis,surface)
    }).filter(valid)
  }
  const rs=descendants.flatMap(boxes)
  if(!rs.length)return {status:'not-in-frame',reason:'组件隐藏、完全被裁剪或不在本次画面'}
  const base=combine(rs), owned=[], explicit=new Set()
  const popup='[role="menu"],[role="listbox"],[role="dialog"],dialog,[role="tooltip"],[role="tree"]'
  const ownersFor=id=>document.querySelectorAll('[aria-controls~='+CSS.escape(id)+'],[aria-owns~='+CSS.escape(id)+']')
  const keyRoots=key=>[...document.querySelectorAll('[data-diff-id]')].filter(e=>e.getAttribute('data-diff-id')===key)
  if(ownerId){
    const unique=keyRoots(ownerId).length===1
    for(const el of document.querySelectorAll('[data-diff-owner]')){
      if(el.getAttribute('data-diff-owner')!==ownerId||seen.has(el))continue
      const refs=el.id&&el.matches(popup)?[...ownersFor(el.id)]:[]
      if(!unique||refs.some(t=>!seen.has(t))||(refs.length&&document.querySelectorAll('#'+CSS.escape(el.id)).length!==1)){
        flags.add('浮层归属不唯一，未自动归属');continue
      }
      explicit.add(el)
    }
  }
  // aria-controls only upgrades a visible popup type with a single unambiguous owner.
  // IDs without a popup role are not enough to infer component ownership.
  for(const trigger of descendants){
    for(const ref of ((trigger.getAttribute('aria-owns')||'')+' '+(trigger.getAttribute('aria-controls')||'')).trim().split(/\s+/)){
      if(!ref)continue
      const candidates=document.querySelectorAll('#'+CSS.escape(ref))
      if(candidates.length!==1){if(candidates.length)flags.add('浮层 ID 重复，未自动归属');continue}
      const el=candidates[0]
      if(seen.has(el)||!el.matches(popup))continue
      if(el.hasAttribute('data-diff-owner')){
        const key=el.getAttribute('data-diff-owner'), roots=key?keyRoots(key):[]
        if(roots.length!==1||!seen.has(roots[0])){flags.add('浮层标记与控制关系不一致，未自动归属');continue}
      }
      const owners=[...ownersFor(ref)]
      if(owners.some(e=>!seen.has(e))){
        flags.add('浮层存在多个组件所有者，未自动归属')
        continue
      }
      explicit.add(el)
    }
  }
  if(explicit.size>8)return {status:'unreliable',reason:'独立浮层超过 8，未生成组件框'}
  let portalNodes=0
  for(const e of explicit){
    const branch=walk(e,400-portalNodes)
    if(!branch)return {status:'unreliable',reason:'关联浮层后代超过 400，无法可靠测量'}
    portalNodes+=branch.length
    const a=branch.flatMap(boxes)
    if(a.length)owned.push(combine(a))
  }
  if(owned.length)flags.add('含关联的独立浮层')
  const all=[base,...owned], r=combine(all)
  // Conservative viewport hit tests. A covering element can cause a false attribution.
  // Pointer-transparent overlays and pixel precision deliberately remain out of scope.
  if(!viewportOnly){
    const composedWithin=(el,ancestor)=>{for(let n=el;n;n=parent(n)){if(n===ancestor)return true}return false}
    const obstructed=all.some(rect=>{
      const w=rect.r-rect.l,h=rect.b-rect.t
      return [[.5,.5],[.2,.25],[.8,.25],[.2,.75],[.8,.75]].some(([x,y])=>{
        const px=rect.l+x*w,py=rect.t+y*h
        if(px<0||py<0||px>=innerWidth||py>=innerHeight)return false
        const top=document.elementFromPoint(px,py)
        if(!top||seen.has(top)||composedWithin(root,top))return false
        return ![...explicit].some(e=>composedWithin(top,e)||composedWithin(e,top))
      })
    })
    if(obstructed)return {status:'unreliable',reason:'采样点被组件外的元素覆盖，保留整页，不归因给组件'}
  }
  const array=x=>{
    const sx=viewportOnly?0:scrollX,sy=viewportOnly?0:scrollY
    const l=Math.max(0,Math.floor(x.l+sx)), t=Math.max(0,Math.floor(x.t+sy)), r=Math.min(width,Math.ceil(x.r+sx)),b=Math.min(height,Math.ceil(x.b+sy))
    return [l,t,r-l,b-t]
  }
  return {status:'visible',rect:array(r),fragments:all.map(array),flags:[...flags],withinCrop:r.r-r.l<=1500&&r.b-r.t<=1200,portalCount:owned.length}
}
