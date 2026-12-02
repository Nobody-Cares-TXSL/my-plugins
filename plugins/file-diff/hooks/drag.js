export default function Drag({ offset, max, trackpad }, surface) {
  surface.onKey(({ key, ctrl, meta }) => {
    const moves = { up: -1, down: 1, pageup: -10, pagedown: 10 }
    if (key === 'left' || key === 'right') {
      const step = ctrl && meta ? 12 : 8
      surface.post({ x: offset + (key === 'left' ? -step : step) })
    }
    if (key === 'home' || key === 'end') surface.post({ x: key === 'home' ? 0 : max })
    if (key === 'up' || key === 'down' || key === 'pageup' || key === 'pagedown') {
      surface.post({ dy: moves[key] })
    }
  })
  surface.onPointer(({ type, button, x, alt, ctrl, shift }) => {
    if (trackpad && button === 'right' && alt && ctrl) {
      if (type === 'down') surface.post({ dx: shift ? 12 : -12 })
      return
    }
    if (type === 'down' && button === 'left') surface.setState({ x, offset })
    const start = surface.state
    if (!start) return
    if (type === 'move' || type === 'up') surface.post({ x: start.offset + start.x - x })
    if (type === 'up') surface.setState(null)
  })

  return surface.elements.Box({ width: '100%', height: '100%' })
}
