import { byId, draft, edit, flush, recover, forget } from './store.js'
const field = byId('quick'),
  add = byId('add'),
  status = byId('status')
const [saved] = recover()
let note = Object.assign(draft(), saved)
field.value = note.text
function render() {
  status.replaceChildren()
  if (note.error) {
    const retry = document.createElement('button')
    retry.textContent = note.conflict ? 'Save separately' : 'Retry'
    retry.onclick = () => {
      if (note.conflict) {
        const old = note
        note = draft()
        edit(note, field.value, render)
        forget(old)
      }
      flush(note, render)
    }
    status.append(note.conflict ? 'Note changed. ' : 'Unsaved ', retry)
  }
}
field.oninput = () => edit(note, field.value, render)
field.onblur = () => {
  if (!note.error) flush(note, render)
}
add.onclick = async () => {
  if (add.disabled) return
  add.disabled = true
  await flush(note, render)
  if (!note.dirty) {
    note = draft()
    field.value = ''
  }
  add.disabled = false
  field.focus()
}
if (saved) edit(note, note.text, render)
addEventListener('pagehide', () => flush(note, render))
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flush(note, render)
})
