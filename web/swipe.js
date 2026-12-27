// One tray follows the swiped row. Native scrolling owns vertical gestures.
export function swipeActions(list, tray, configure) {
  let open,
    drag,
    suppressClick = false

  function close() {
    open?.classList.remove('open')
    open = null
    if (drag) {
      drag.row.classList.remove('dragging')
      drag.row.style.removeProperty('--shift')
    }
    drag = null
    tray.inert = true
    tray.hidden = true
    if (tray.parentElement !== list.parentElement) list.after(tray)
  }

  document.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return
    suppressClick = false
    if (tray.contains(event.target)) return
    const row = event.target.closest('.entry')
    if (open && open !== row) close()
    if (!row) return
    drag = { row, id: event.pointerId, x: event.clientX, y: event.clientY }
  })
  list.onpointermove = (event) => {
    if (event.pointerId !== drag?.id) return
    const { row, x, y } = drag
    const dx = x - event.clientX
    if (!drag.width) {
      const dy = Math.abs(y - event.clientY)
      if (Math.max(Math.abs(dx), dy) < 8) return
      if (dy > Math.abs(dx) || (!open && dx < 0)) {
        drag = null
        return
      }
      row.setPointerCapture(event.pointerId)
      row.classList.add('dragging')
      row.append(tray)
      configure(row)
      tray.hidden = false
      tray.inert = true
      drag.width = tray.offsetWidth
      suppressClick = true
    }
    drag.offset = Math.max(0, Math.min(drag.width, (open ? drag.width : 0) + dx))
    row.style.setProperty('--shift', drag.offset + 'px')
  }
  list.onpointerup = (event) => {
    if (event.pointerId !== drag?.id) return
    if (drag.width && drag.offset >= drag.width * (open ? 2 / 3 : 1 / 3)) {
      open = drag.row
      open.style.removeProperty('--shift')
      open.classList.remove('dragging')
      open.classList.add('open')
      tray.inert = false
    } else if (drag.width) close()
    drag = null
  }
  list.onpointercancel = close
  list.addEventListener(
    'click',
    (event) => {
      if (suppressClick && event.detail) {
        event.stopPropagation()
        suppressClick = false
      } else if (open) {
        if (!tray.contains(event.target)) event.stopPropagation()
        close()
      }
    },
    true,
  )
  list.onscroll = () => {
    if (open || drag) close()
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && open) close()
  })
  return close
}
