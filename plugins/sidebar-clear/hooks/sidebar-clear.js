// Adapted from linxuan-sys/cc-skin-pro's sidebar-clear (MIT).
const SOLID_PANES = new Set(['settings', 'changes'])

export function register(on) {
  on('ui.open', ($, e, next) => {
    if (e.backgroundColor !== undefined || SOLID_PANES.has(e.id)) return next(e)
    return next({ ...e, backgroundColor: 'transparent' })
  })
}
