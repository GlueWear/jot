import {
  byId as $,
  ship,
  api,
  data,
  request,
  command,
  requestId,
  extract,
  write,
  draft,
  edit,
  flush,
  title,
  split,
  url,
  full,
  recover,
  forget,
} from './store.js'
import { listen } from './stream.js'
import { preview, reveal } from './preview.js'
import { swipeActions } from './swipe.js'

// Starscape resets app frames to the browser theme. Opt in to the desktop theme like cards do.
if (window.frameElement?.closest('.window-body'))
  window.frameElement.style.colorScheme = 'inherit'

const editor = $('editor'),
  list = $('list'),
  search = $('search')
const main = document.querySelector('main'),
  picker = $('picker')
const notes = new Map()
let current = draft(),
  ready = false,
  lastRead = 0,
  refreshTimer,
  closeStream,
  watching,
  connectionError = ''
const dirty = (n) => n.dirty || n.saving || n.busy
const ordered = () => [...notes.values()].sort((a, b) => b.time - a.time)
const create = (tag, text) => {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}

function highlight(text, caret) {
  editor.replaceChildren(preview(text))
  if (caret == null) return
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (caret <= node.length) {
      const selection = getSelection()
      selection.collapse(node, caret)
      reveal(editor)
      const cursor = selection.getRangeAt(0).getBoundingClientRect()
      const box = editor.getBoundingClientRect()
      if (cursor.height && cursor.bottom > box.bottom)
        editor.scrollTop += cursor.bottom - box.bottom + 12
      if (cursor.height && cursor.top < box.top) editor.scrollTop -= box.top - cursor.top + 12
      return
    }
    caret -= node.length
  }
  getSelection().collapse(editor, 0)
}

function offset(node, index) {
  const range = document.createRange()
  range.selectNodeContents(editor)
  range.setEnd(node, index)
  return range.toString().length
}

function ask(question, consequence, label, destructive = false) {
  const dialog = $('confirmation')
  $('question').textContent = question
  $('consequence').textContent = consequence
  $('confirm').textContent = label
  $('confirm').classList.toggle('destructive', destructive)
  dialog.returnValue = 'cancel'
  dialog.showModal()
  return new Promise((resolve) => {
    dialog.onclose = () => resolve(dialog.returnValue === 'confirm')
  })
}

const mobile = matchMedia('(max-width: 540px)')
const canShare = (n) => ready && !n.busy && !n.pending && !n.missing && !!n.text.trim()
const canRemove = (n) => ready && !n.busy && !n.pending && n.token !== 'new'
const shortTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const closeActions = swipeActions(list, $('actions'), (row) => {
  const n = row.note
  const shareButton = $('row-share'),
    removeButton = $('row-remove')
  shareButton.disabled = !row.canShare
  removeButton.disabled = !row.canRemove
  removeButton.querySelector('span').textContent = n.ref ? 'Remove' : 'Delete'
  shareButton.onclick = () => share(n)
  removeButton.onclick = () => remove(n)
})
mobile.addEventListener('change', rows)

function rows() {
  const query = search.value.trim().toLowerCase()
  const entries = []
  const today = new Date().toDateString()
  for (const n of ordered()) {
    if (n.token === 'new' && !n.text.trim()) continue
    if (!n.text.toLowerCase().includes(query)) continue
    const row = create('button', '')
    row.className = 'note'
    row.setAttribute('aria-current', String(current === n))
    if (mobile.matches) {
      const date = new Date(n.time)
      const format = date.toDateString() === today ? shortTime : shortDate
      row.append(create('time', format.format(date)))
    }
    row.append(create('b', n.missing ? 'Unavailable' : title(n.text)))
    const detail = n.ref
      ? 'Shared · ' + n.ref.label
      : n.text
          .split('\n')
          .slice(1)
          .find((line) => line.trim())
    if (mobile.matches && n.error) {
      const error = create('span', n.error)
      error.className = 'error'
      row.append(error)
    } else if (detail)
      row.append(create('span', mobile.matches ? detail.replace(/^\s*#{1,6}\s+/, '') : detail))
    row.onclick = () => openNote(n)
    if (mobile.matches) {
      const entry = create('div', '')
      entry.className = 'entry'
      entry.note = n
      entry.canShare = canShare(n)
      entry.canRemove = canRemove(n)
      entry.append(row)
      entries.push(entry)
    } else entries.push(row)
  }
  // A background sync can arrive mid-swipe. Keep pointer capture on unchanged rows.
  if (
    mobile.matches &&
    entries.length &&
    entries.length === list.childElementCount &&
    entries.every((entry, i) => {
      const old = list.children[i]
      return (
        old.note === entry.note &&
        old.canShare === entry.canShare &&
        old.canRemove === entry.canRemove &&
        old.firstChild.isEqualNode(entry.firstChild)
      )
    })
  )
    return
  closeActions()
  list.replaceChildren(...entries)
  if (!list.childElementCount)
    list.append(create('p', query ? 'No matching notes' : ready ? 'No notes yet' : 'Loading…'))
}
function render() {
  rows()
  const n = current
  const locked = !ready || n.busy || n.pending || n.missing
  const mode = locked ? 'false' : 'plaintext-only'
  if (editor.contentEditable !== mode || editor.textContent !== n.text) {
    editor.contentEditable = mode
    highlight(n.text)
    if (locked) for (const box of editor.querySelectorAll('.task input')) box.disabled = true
  }
  $('undo').disabled = !!locked || !n.history.length
  $('share').disabled = !canShare(n)
  $('shared').hidden = !n.ref
  $('shared').textContent = n.ref ? 'Shared · ' + n.ref.label : ''
  $('shared').title = $('shared').textContent
  $('remove').disabled = !canRemove(n)
  $('remove').title = n.ref ? 'Remove from Jot' : 'Delete note'
  $('remove').setAttribute('aria-label', $('remove').title)
  const status = $('status')
  const failed = ordered().find((note) => note.error && note.dirty)
  status.replaceChildren()
  function action(text, run) {
    const button = create('button', text)
    button.onclick = run
    status.append(button)
  }
  if (n.error) {
    status.append(n.error + ' ')
    if (n.pending) {
      action('Check status', () => resume(n))
      if (!n.busy)
        action('Keep private', async () => {
          if (
            !(await ask(
              'Keep this draft private?',
              'Any copy already shared with Tlon will remain there.',
              'Keep private',
            )) ||
            current !== n ||
            n.busy ||
            !n.pending
          )
            return
          n.busy = true
          try {
            await write(n, { text: n.text, time: n.time })
            n.pending = null
            n.error = ''
          } catch (error) {
            n.error = error.message
          } finally {
            n.busy = false
            render()
          }
        })
    } else if (n.dirty) {
      action('Retry', () => flush(n, render))
      action('Keep private copy', () => preserve(n))
    } else action('Refresh', sync)
  } else if (n.pending) status.append('Waiting for Tlon…')
  else if (failed) action('Check unsaved note', () => openNote(failed))
  else if (connectionError) {
    status.append(connectionError + ' ')
    action('Reconnect', () => {
      watching = undefined
      sync()
    })
  }
}
function openNote(n) {
  if (current !== n && !current.error) flush(current, render)
  current = n
  main.classList.add('editing')
  render()
  editor.scrollTop = 0
  editor.focus()
}
function change(value, caret = value.length) {
  notes.set(current.key, current)
  highlight(value, caret)
  edit(current, value, render)
  list.scrollTop = 0
}
// Native contenteditable deletion can eat adjacent hidden Markdown. Apply
// edits to the source offsets, keeping a composed character together.
const graphemes = new Intl.Segmenter()
function replaceSelection(event, value) {
  event.preventDefault()
  if (!editor.isContentEditable) return
  const range = getSelection().getRangeAt(0)
  let start = offset(range.startContainer, range.startOffset)
  let end = range.collapsed ? start : offset(range.endContainer, range.endOffset)
  if (!value && range.collapsed) {
    const previous = event.inputType === 'deleteContentBackward'
    const char = graphemes.segment(current.text).containing(previous ? start - 1 : start)
    if (!char) return
    start = char.index
    end = start + char.segment.length
  }
  const text = current.text.slice(0, start) + value + current.text.slice(end)
  record(text, start + value.length, event)
}
function copySelection(event) {
  const range = getSelection().getRangeAt(0)
  if (range.collapsed) return
  event.preventDefault()
  event.clipboardData.setData('text/plain', range.toString())
  if (event.type === 'cut') replaceSelection(event, '')
}
editor.oncopy = editor.oncut = copySelection
editor.onpaste = (event) => {
  event.preventDefault()
  const text = event.clipboardData.getData('text/plain')
  if (text) replaceSelection(event, text.replace(/\r\n?/g, '\n'))
}
editor.onbeforeinput = (event) => {
  if (!event.cancelable || event.isComposing) return
  if (event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph')
    replaceSelection(event, '\n')
  else if (
    event.inputType === 'deleteContentBackward' ||
    event.inputType === 'deleteContentForward'
  )
    replaceSelection(event, '')
  else if (event.inputType === 'insertText' && event.data) replaceSelection(event, event.data)
}
function readEdit(event) {
  if (event.isComposing || editor.textContent === current.text) return
  const { focusNode, focusOffset } = getSelection()
  record(editor.textContent, offset(focusNode, focusOffset), event)
}
editor.oninput = readEdit
editor.oncompositionend = readEdit
function record(text, caret, event) {
  const now = Date.now()
  if (
    event.inputType !== 'insertText' ||
    now - current.typing > 800 ||
    current.caret + 1 !== caret ||
    /\s/.test(event.data)
  ) {
    current.history.push(current.text)
    if (current.history.length > 100) current.history.shift()
  }
  current.typing = event.inputType === 'insertText' ? now : 0
  current.caret = caret
  change(text, caret)
}
function undo() {
  if ($('undo').disabled) return
  current.typing = 0
  change(current.history.pop())
  editor.focus()
}
editor.onkeydown = (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    undo()
  }
}
document.addEventListener('selectionchange', () => reveal(editor))
editor.onfocus = () => reveal(editor)
editor.onblur = () => {
  reveal(editor)
  if (!current.error) flush(current, render)
}
editor.onchange = (event) => {
  const box = event.target
  if (!box.matches('.task input') || !editor.isContentEditable) return
  const task = box.parentElement
  const pos = offset(task, 0) + task.textContent.indexOf('[') + 1
  const text =
    current.text.slice(0, pos) + (box.checked ? 'x' : ' ') + current.text.slice(pos + 1)
  record(text, null, event)
}
editor.onmousedown = (event) => {
  if (event.target.closest('a:not(.active)') && !event.altKey) event.preventDefault()
}
editor.onclick = (event) => {
  const link = event.target.closest('a')
  if (!link) return
  event.preventDefault()
  if (!event.altKey && (!link.classList.contains('active') || event.metaKey || event.ctrlKey))
    window.open(link.href, '_blank', 'noopener,noreferrer')
}
$('undo').onclick = undo
$('add').onclick = () => {
  search.value = ''
  openNote(draft())
}
$('back').onclick = () => main.classList.remove('editing')
search.oninput = rows
function preserve(n) {
  const copy = draft()
  const text = n.text
  notes.delete(n.key)
  openNote(copy)
  change(text)
  forget(n)
  sync()
}
$('remove').onclick = () => remove(current)
async function remove(n) {
  const name = '“' + title(n.text) + '”'
  const confirmed = n.ref
    ? await ask(
        'Remove from Jot?',
        name + ' will stay in Tlon. Only the link in Jot will be removed.',
        'Remove from Jot',
        true,
      )
    : await ask(
        'Delete note?',
        name + ' will be permanently deleted. This can’t be undone.',
        'Delete',
        true,
      )
  if (!confirmed || notes.get(n.key) !== n || !canRemove(n)) return
  n.busy = true
  render()
  try {
    await n.saving
    clearTimeout(n.timer)
    if (n.ref && n.dirty) {
      n.error = 'Could not sync the last edit. Keep a private copy before removing this link.'
      return
    }
    if (n.token !== 'new') await write(n, null)
    forget(n)
    notes.delete(n.key)
    if (current === n) current = ordered()[0] || draft()
  } catch (error) {
    n.error = 'Could not remove note. ' + error.message
  } finally {
    n.busy = false
    render()
  }
}

function schedule() {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(sync, 120)
}
function watch() {
  const flags = [
    ...new Set(
      ordered()
        .filter((n) => n.ref && !n.missing)
        .map((n) => n.ref.flag),
    ),
  ].sort()
  const key = flags.join(',')
  if (watching === key) return
  watching = key
  closeStream?.()
  closeStream = listen(flags, schedule, () => {
    if (watching === key) {
      connectionError = 'Live updates interrupted.'
      render()
    }
  })
}
async function readShared(n) {
  const ref = n.ref
  const remote = n.remote
  try {
    const note = await request(url(ref))
    if (dirty(n) || n.ref !== ref || remote !== n.remote) return
    if (remote && note.revision < remote.revision) return
    if (!remote || note.title !== remote.title || note.bodyMd !== remote.bodyMd) {
      n.text = full(note)
      n.history = []
    }
    n.remote = note
    n.time = note.updatedAt * 1000
    n.missing = false
    n.error = ''
  } catch (error) {
    if (dirty(n) || n.ref !== ref) return
    n.missing = true
    n.error = 'Cannot open the shared note. ' + error.message
    if ([403, 404].includes(error.status)) {
      n.text = ''
      n.history = []
      n.remote = null
    }
  }
}
async function sync() {
  const read = ++lastRead
  try {
    const before = new Map([...notes].map(([key, n]) => [key, n.token]))
    const records = await request(data)
    if (read !== lastRead) return
    for (const [key, token] of before) {
      const n = notes.get(key)
      if (n && !records[key] && !dirty(n) && n.token === token && token !== 'new') {
        notes.delete(key)
        if (n === current) current = draft()
      }
    }
    for (const [key, [token, value]] of Object.entries(records)) {
      let n = notes.get(key)
      if (n && (dirty(n) || before.get(key) !== n.token)) continue
      if (!n || token !== n.token) {
        n = Object.assign(draft(), { key, token }, value)
        n.missing = !!n.ref
        notes.set(key, n)
        if (current.key === key) current = n
      }
      if (n.pending && !n.error) resume(n)
    }
    await Promise.all([...notes.values()].filter((n) => n.ref && !dirty(n)).map(readShared))
    if (read !== lastRead) return
    if (!ready) {
      for (const cached of recover()) {
        const saved = notes.get(cached.key)
        if (saved?.text === cached.text) {
          forget(cached)
          continue
        }
        const n =
          saved &&
          !saved.pending &&
          saved.token === cached.token &&
          saved.remote?.revision === cached.revision
            ? saved
            : draft()
        if (!saved && cached.token === 'new') n.key = cached.key
        notes.set(n.key, n)
        edit(n, cached.text, render)
      }
      ready = true
    }
    if (
      !current.text &&
      !notes.has(current.key) &&
      document.activeElement !== editor &&
      !main.classList.contains('editing')
    ) {
      current = ordered()[0] || current
    }
    if (watching === undefined) connectionError = ''
    watch()
    render()
  } catch (error) {
    connectionError = 'Unable to load Jot. ' + error.message
    render()
  }
}

let sharing
$('share').onclick = () => share(current)
async function share(note) {
  sharing = note
  const exportOnly = !!(note.ref || note.error)
  $('share-title').textContent = exportOnly ? 'Share' : 'Share to Tlon'
  $('notebooks').hidden = exportOnly
  $('share-note').hidden = exportOnly
  $('dest').replaceChildren(new Option('Choose a notebook', ''))
  $('share-note').disabled = true
  $('message').textContent = note.ref
    ? 'Shared in ' + note.ref.label
    : note.error || 'Looking for notebooks…'
  picker.showModal()
  if (exportOnly) return
  try {
    const [books, groups] = await Promise.all([
      request(api + '/notebooks'),
      request('/~/scry/groups/v3/groups.json'),
    ])
    const choices = await Promise.all(
      books.map(async (book) => {
        const flag = book.host + '/' + book.flagName
        const group = Object.values(groups).find((g) =>
          Object.hasOwn(g.channels, 'notes/' + flag),
        )
        if (!group) return
        const members = await request(api + '/notebooks/' + flag + '/members')
        if (!members.some((m) => m.ship === ship && ['owner', 'editor'].includes(m.role)))
          return
        const option = new Option(group.meta.title + ' / ' + book.notebook.title, flag)
        option.dataset.folder = book.notebook.rootFolderId
        return option
      }),
    )
    if (!picker.open || sharing !== note) return
    $('dest').append(...choices.filter(Boolean))
    $('message').textContent = choices.some(Boolean)
      ? ''
      : 'Join a Tlon notebook with edit access to share here.'
  } catch (error) {
    if (picker.open && sharing === note)
      $('message').textContent = 'Unable to load notebooks. ' + error.message
  }
}
$('dest').onchange = () => {
  $('share-note').disabled = !$('dest').value
}
$('cancel').onclick = () => picker.close()
$('export').onclick = () => {
  const text = sharing.text
  const name = title(text)
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\.md$/i, '')
    .trim()
  const file = new Blob([text], { type: 'text/markdown;charset=utf-8' })
  const link = document.createElement('a')
  link.download = (Array.from(name).slice(0, 60).join('') || 'Untitled') + '.md'
  link.href = URL.createObjectURL(file)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  picker.close()
}

// Record the request before creating the Tlon entry so reopening Jot can finish
// linking it by request ID without creating another copy.
async function connect(n, note) {
  const ref = { flag: n.pending.flag, id: note.id, label: n.pending.label }
  await write(n, { ref, time: note.updatedAt * 1000 })
  Object.assign(n, {
    ref,
    remote: note,
    text: full(note),
    time: note.updatedAt * 1000,
    pending: null,
    history: [],
    error: '',
  })
  watch()
  schedule()
}
async function rejected(n, error) {
  if (error.rejected) {
    try {
      await write(n, { text: n.text, time: n.time })
      n.pending = null
    } catch (saveError) {
      n.error = saveError.message
      return
    }
  }
  n.error = error.message
}
async function resume(n) {
  if (n.busy || !n.pending || notes.get(n.key) !== n) return
  n.busy = true
  try {
    const { body } = await request(api + '/request/' + n.pending.rid)
    if (body.type === 'pending') {
      setTimeout(() => resume(n), 2500)
      return
    }
    await connect(n, extract(body))
  } catch (error) {
    if (error.status === 404)
      n.error = 'Sharing could not be confirmed. Check Tlon before trying again.'
    else await rejected(n, error)
  } finally {
    n.busy = false
    render()
  }
}
$('share-note').onclick = async () => {
  const n = sharing
  if (n !== notes.get(n.key)) {
    $('message').textContent =
      'The note changed while the picker was open. Close it and check the note before sharing.'
    $('share-note').disabled = true
    return
  }
  if (n.busy || n.pending || n.ref) return
  const option = $('dest').selectedOptions[0]
  const pending = { flag: option.value, label: option.text, rid: requestId() }
  picker.close()
  n.busy = true
  render()
  try {
    await flush(n, render)
    if (n.dirty) return
    await write(n, { text: n.text, time: n.time, pending })
    n.pending = pending
    const note = await command(
      pending.flag,
      { type: 'create-note', folder: Number(option.dataset.folder), ...split(n.text) },
      pending.rid,
    )
    await connect(n, note)
  } catch (error) {
    await rejected(n, error)
  } finally {
    n.busy = false
    render()
  }
}

function saveAll() {
  for (const n of notes.values()) if (n.dirty && !n.error) flush(n, render)
}
document.addEventListener('visibilitychange', () => (document.hidden ? saveAll() : schedule()))
addEventListener('focus', schedule)
addEventListener('pagehide', () => {
  saveAll()
  closeStream?.()
  watching = undefined
})
addEventListener('pageshow', (event) => {
  if (event.persisted) sync()
})
sync()
