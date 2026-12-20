export function normalizeChecks(values) {
  if(!Array.isArray(values)||values.length<1||values.length>6)throw Error('需提供 1–6 条可执行的浏览器验收断言')
  const css=new Set(['color','background-color','box-shadow','opacity','transform','transition-duration','animation-name','animation-duration','font-size','font-weight','display','visibility','border-radius','outline-style','outline-color','outline-width','padding','gap','text-decoration-line'])
  const clean=(s,n)=>typeof s==='string'&&s.length>0&&s.length<=n&&!/[\x00-\x1f\x7f]/.test(s)
  return values.map(({selector='',state='default',kind,name='',op='equals',expected},i)=>{
    if(typeof selector!=='string'||selector.length>180||/[\x00-\x1f\x7f]/.test(selector)||!['default','hover'].includes(state)||!['text','css','attribute','enabled','disabled'].includes(kind)||!['equals','contains'].includes(op)||!clean(expected,240))
      throw Error('验收条件 '+(i+1)+' 格式不支持')
    if(kind==='css'&&!css.has(name)||kind==='attribute'&&!/^(aria-[a-z-]+|role|title|placeholder|tabindex|disabled|type|data-[a-z0-9-]+)$/.test(name))throw Error('验收条件 '+(i+1)+' 的属性不支持')
    if(['enabled','disabled'].includes(kind)&&(!['true','false'].includes(expected)||op!=='equals'))throw Error('状态条件值只能是 true 或 false')
    if(['text','css','attribute'].includes(kind)&&op==='contains'&&!expected.trim())throw Error('包含条件不能使用空白')
    return {selector,state,kind,name,op,expected}
  })
}
export const roundReviewSource='const normalizeChecks='+normalizeChecks.toString()+';'
