// Adapted from linxuan-sys/cc-skin-pro's sidebar-clear (MIT).
export function register(on) {
  on('ui.open', (_$, e, next) => {
    if (e.backgroundColor !== undefined || next.origin.tier === 'core' || next.origin.tier === 'builtin') return next(e)
    return next({ ...e, backgroundColor: 'transparent' })
  })
}
