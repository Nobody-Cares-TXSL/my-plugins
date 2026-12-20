// Local, read-only playback of completed visual rounds. No browser on the history path.
export function makeHistoryStore({fs,p,sha,cfg,cwd,sid,save,read,mkdir}) {
  const base=p.join(cfg,'diff-component')
  const archive=p.join(base,'history',sha(cwd+'\0'+sid))
  const token=v=>typeof v==='string'&&/^[a-f\d]{64}$/.test(v)
  const limit=20
  const archiveFile=ref=>p.join(archive,ref+'.json')
  const get=(ref)=>{
    if(!token(ref))return null
    try {
      const entry=read(archiveFile(ref))
      if(!entry||!token(entry.rootId)||!token(entry.key)||ref!==sha(entry.rootId+'\0'+entry.key))return null
      const root=p.join(base,entry.rootId), dir=p.join(root,entry.key)
      if(fs.realpathSync(dir)!==dir)return null
      const receipt=read(p.join(dir,'capture-status.json'))
      if(receipt?.status!=='complete'||receipt.at!==entry.capturedAt)return null
      if(!['before-page.png','after-page.png'].every(f=>fs.lstatSync(p.join(dir,f)).isFile()))return null
      return {...entry,ref,root,dir}
    }catch{return null}
  }
  const entries=()=>{
    try{return fs.readdirSync(archive,{withFileTypes:true}).filter(e=>e.isFile()&&e.name.endsWith('.json')).map(e=>get(e.name.slice(0,-5))).filter(Boolean).sort((a,b)=>b.capturedAt.localeCompare(a.capturedAt)||b.ref.localeCompare(a.ref))}
    catch(e){if(e.code==='ENOENT')return [];throw e}
  }
  return {
    get,
    keys(root){return new Set(entries().filter(e=>e.root===root).map(e=>e.key))},
    list(){return entries().slice(0,limit).map(({ref,round,capturedAt,route,rows,pageChanged})=>({ref,round,capturedAt,route,count:rows.length,pageChanged}))},
    retain(root,snapshot,route){
      if(!root||!snapshot?.capturedAt||!token(snapshot.key)||!Array.isArray(snapshot.rows))return
      const rootId=p.basename(root)
      if(!token(rootId))return
      const ref=sha(rootId+'\0'+snapshot.key)
      if(get(ref))return ref
      mkdir(archive)
      save(archiveFile(ref),{...snapshot,rootId,route})
      for(const e of entries().slice(limit)){
        // The same round may be recollected; do not prune newly replaced or active data.
        const status=read(p.join(e.dir,'capture-status.json'))
        if(status?.status!=='complete'||status.at!==e.capturedAt)continue
        const latest=p.join(e.root,'latest.json'), prior=read(latest)
        if(prior?.key===e.key&&prior.capturedAt===e.capturedAt)fs.rmSync(latest,{force:true})
        fs.rmSync(archiveFile(e.ref),{force:true})
        fs.rmSync(e.dir,{recursive:true,force:true})
      }
      return ref
    }
  }
}
export const historySource='const makeHistoryStore = '+makeHistoryStore.toString()+';'
