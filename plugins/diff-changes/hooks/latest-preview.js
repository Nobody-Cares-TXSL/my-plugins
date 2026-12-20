// Serialize paints and keep only the latest requested job while one is running.
export function createLatestPreviewQueue(){
  let running=false, pending=null
  const drain=async()=>{
    if(running||!pending)return
    const job=pending;pending=null;running=true
    try{job.resolve(await job.run())}catch(e){job.reject(e)}
    finally{running=false;void drain()}
  }
  return {
    run(run){return new Promise((resolve,reject)=>{
      if(pending)pending.resolve({cancelled:true})
      pending={run,resolve,reject};void drain()
    })},
    clear(){if(pending)pending.resolve({cancelled:true});pending=null},
  }
}
