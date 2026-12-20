// Render outputs only. No permission, source, file, or capture validation is cached here.
export function createViewMemo({limit=8,budget=900000}={}){
  let size=0,generation=0
  const cache=new Map(), pending=new Map()
  const get=key=>{
    const hit=cache.get(key)
    if(!hit)return undefined
    cache.delete(key);cache.set(key,hit)
    return hit.value
  }
  const clear=()=>{generation++;cache.clear();pending.clear();size=0}
  function load(key,produce){
    const hit=get(key)
    if(hit!==undefined)return Promise.resolve(hit)
    if(pending.has(key))return pending.get(key)
    // Untracked overflow does not enter the cache or evict active coalescing.
    const stamp=generation
    const task=Promise.resolve().then(produce).then(value=>{
      if(value&& !value.error && generation===stamp){
        const bytes=(value.png?.length||0)+(value.rgb?.length||0)+(Array.isArray(value.parts)?value.parts.reduce((n,x)=>n+(x.png?.length||0),0):0)+(Array.isArray(value.lines)?value.lines.reduce((n,s)=>n+s.length+1,0):0)
        if(bytes>0&&bytes<=budget&&pending.get(key)===task){
          while(cache.size>=limit||size+bytes>budget){
            const first=cache.keys().next().value
            size-=cache.get(first).bytes;cache.delete(first)
          }
          if(cache.has(key))size-=cache.get(key).bytes
          cache.set(key,{value,bytes});size+=bytes
        }
      }
      return value
    }).finally(()=>{if(pending.get(key)===task)pending.delete(key)})
    if(pending.size<limit)pending.set(key,task)
    return task
  }
  return {get,load,clear}
}
