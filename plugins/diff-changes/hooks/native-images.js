// Shared by the isolated Node workers; Claude owns the Image wire protocol.
export function supportsNativeImages() {
  const env=process.env
  if(env.NO_COLOR||env.STY||env.CLAUDE_DIFF_UI_NATIVE_IMAGES==='0') return false
  if(!env.TMUX) return env.TERM_PROGRAM==='ghostty'||/^xterm-(kitty|ghostty)$/.test(env.TERM||'')
  const socket=env.TMUX.match(/^(\/[^,\r\n]+),\d+,\d+$/)?.[1], pane=env.TMUX_PANE
  if(!socket||!/^%\d+$/.test(pane||'')) return false
  const {spawnSync}=require('node:child_process')
  const run=args=>{
    const r=spawnSync('tmux',['-S',socket,...args],{encoding:'utf8',timeout:400,maxBuffer:8192,windowsHide:true})
    return r.status===0?r.stdout.trim():''
  }
  // Use the pane's own session, never another Ghostty client on the server.
  const [sid,pass,focus,bigger]=run(['display-message','-p','-t',pane,'#{session_id}|#{allow-passthrough}|#{focus-events}|#{window_bigger}']).split('|')
  if(!/^\$\d+$/.test(sid||'')||pass!=='on'||focus!=='1'||bigger!=='0') return false
  const clients=run(['list-clients','-t',sid,'-F','#{client_termname}|#{client_termtype}|#{client_control_mode}']).split('\n')
  // Conservative when detached, via control mode, or when clients can disagree.
  if(clients.length!==1) return false
  const [term,type,control]=clients[0].split('|')
  return control==='0'&&(/^xterm-(ghostty|kitty)$/.test(term)||/^(ghostty|kitty)(?:\s|$)/i.test(type||''))
}
export const nativeImagesSource='const supportsNativeImages = '+supportsNativeImages.toString()+';'
