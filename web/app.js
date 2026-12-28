import {
  byId as $,
  ship,
  api,
  data,
  request,
  command,
  isDeletion,
  requestId,
  extract,
  write,
  draft,
  edit,
  flush,
  title,
  split,
  fetchShared,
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
const card = document.body.classList.contains('card')
const compact = matchMedia(
  card
    ? '(max-width: 150px), (max-height: 230px)'
    : '(max-width: 150px), (max-width: 540px) and (max-height: 230px)',
)
const quickTitle = $('quick-title')

// Keep the insertion point in Jot while Starscape's resize grip tracks the pointer.
const frameWindow = window.frameElement?.closest('.window-body')?.closest('.window')
if (frameWindow) {
  const keepFocus = (event) => {
    if (
      event.target.matches('.grip') &&
      document.hasFocus() &&
      (document.activeElement === editor || document.activeElement === quickTitle)
    )
      event.preventDefault()
  }
  addEventListener('pageshow', () => frameWindow.addEventListener('mousedown', keepFocus))
  addEventListener('pagehide', () => frameWindow.removeEventListener('mousedown', keepFocus))
}

let quick = compact.matches
const editorText = (text) => (quick ? split(text).body : text)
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
  editor.replaceChildren(preview(text, !quick))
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
const canRemove = (n) => ready && !n.busy && !n.pending && !n.missing && n.token !== 'new'
const shortTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const closeActions = swipeActions(list, $('actions'), (row) => {
  const n = row.note
  const shareButton = $('row-share'),
    removeButton = $('row-remove')
  shareButton.disabled = !row.canShare
  removeButton.disabled = !row.canRemove
  shareButton.onclick = () => share(n)
  removeButton.onclick = () => remove(n)
})
mobile.addEventListener('change', () => {
  if (mobile.matches && current.text && !quick) main.classList.add('editing')
  rows()
})

// Starscape handles dragging and scrolling over cards. Only render complete rows.
let rowLimit = card ? 0 : Infinity
if (card) {
  new ResizeObserver(([{ contentRect }]) => {
    const height = parseFloat(getComputedStyle(list).getPropertyValue('--row-height'))
    const limit = Math.floor(contentRect.height / height)
    if (limit === rowLimit) return
    rowLimit = limit
    rows()
  }).observe(list)
}

function rows() {
  if (quick || !rowLimit) {
    closeActions()
    list.replaceChildren()
    return
  }
  const query = search.value.trim().toLowerCase()
  const entries = []
  const today = new Date().toDateString()
  for (const n of ordered()) {
    if (entries.length === rowLimit) break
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
    const display = n.text.trimStart()
    row.append(create('b', n.missing ? 'Unavailable' : title(display)))
    const detail = n.ref
      ? 'Shared · ' + n.ref.label
      : display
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
  const locked = !ready || n.busy || n.pending || n.missing || (n.deleted && !n.dirty)
  // Starscape identifies typing targets via [contenteditable="true"].
  const mode = locked ? 'false' : card ? 'true' : 'plaintext-only'
  if (quick) {
    const first = n.text.split('\n', 1)[0]
    if (quickTitle.value !== first) quickTitle.value = first
    quickTitle.disabled = !!locked
    $('quick-shared').hidden = !n.ref
    $('quick-shared').title = n.ref?.label || ''
  }
  const text = editorText(n.text)
  if (editor.contentEditable !== mode || editor.textContent !== text) {
    editor.contentEditable = mode
    highlight(text)
    if (locked) for (const box of editor.querySelectorAll('.task input')) box.disabled = true
  }
  $('undo').disabled = !!locked || !n.history.length
  $('share').disabled = !canShare(n)
  $('shared').hidden = !n.ref
  $('shared').textContent = n.ref ? 'Shared · ' + n.ref.label : ''
  $('shared').title = $('shared').textContent
  $('remove').disabled = !canRemove(n)
  $('remove').title = n.ref ? 'Delete shared note' : 'Delete note'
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
  if (quick && !n.text) quickTitle.focus()
  else editor.focus()
}
function change(value, caret = editorText(value).length) {
  notes.set(current.key, current)
  highlight(editorText(value), caret)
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
  const source = editorText(current.text)
  if (!value && range.collapsed) {
    const previous = event.inputType === 'deleteContentBackward'
    const char = graphemes.segment(source).containing(previous ? start - 1 : start)
    if (!char) return
    start = char.index
    end = start + char.segment.length
  }
  const text = source.slice(0, start) + value + source.slice(end)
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
if (card) editor.ondrop = (event) => event.preventDefault()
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
  if (event.isComposing || editor.textContent === editorText(current.text)) return
  const { focusNode, focusOffset } = getSelection()
  record(editor.textContent, offset(focusNode, focusOffset), event)
}
editor.oninput = readEdit
editor.oncompositionend = readEdit
function record(text, caret, event) {
  const now = Date.now()
  const inTitle = event.target === quickTitle
  if (
    current.inTitle !== inTitle ||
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
  current.inTitle = inTitle
  if (inTitle) {
    notes.set(current.key, current)
    edit(current, text, render)
  } else change(quick ? quickTitle.value + '\n' + text : text, caret)
}
function undo() {
  if ($('undo').disabled) return
  current.typing = 0
  const inTitle = quick && document.activeElement === quickTitle
  change(current.history.pop(), inTitle ? null : undefined)
  if (!inTitle) editor.focus()
}
editor.onkeydown = (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    undo()
  }
}
document.addEventListener('selectionchange', () => reveal(editor))
editor.onfocus = () => {
  main.classList.add('editing')
  reveal(editor)
}
editor.onblur = () => {
  reveal(editor)
  if (!current.error) flush(current, render)
}
editor.onchange = (event) => {
  const box = event.target
  if (!box.matches('.task input') || !editor.isContentEditable) return
  const task = box.parentElement
  const pos = offset(task, 0) + task.textContent.indexOf('[') + 1
  const source = editorText(current.text)
  const text = source.slice(0, pos) + (box.checked ? 'x' : ' ') + source.slice(pos + 1)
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
$('add').onclick = $('editor-add').onclick = () => {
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
  const name = '“' + title(n.text.trimStart()) + '”'
  const ref = n.ref
  const confirmed = ref
    ? await ask(
        'Delete shared note?',
        name +
          ' will be permanently deleted from Jot and the Tlon notebook “' +
          ref.label +
          '” for everyone. This can’t be undone.',
        'Delete everywhere',
        true,
      )
    : await ask(
        'Delete note?',
        name + ' will be permanently deleted. This can’t be undone.',
        'Delete',
        true,
      )
  if (!confirmed || notes.get(n.key) !== n || n.ref !== ref || !canRemove(n)) return
  n.busy = true
  render()
  try {
    await n.saving
    clearTimeout(n.timer)
    if (n.ref && n.dirty) {
      n.error = 'Could not sync the last edit. Keep a private copy before deleting.'
      return
    }
    if (ref && !n.deleted) {
      await command(
        ref.flag,
        { type: 'note', id: ref.id, action: { type: 'delete' } },
        requestId(),
      )
      n.deleted = true
    }
    await unlink(n)
    forget(n)
    watch()
  } catch (error) {
    n.error =
      (n.deleted
        ? 'Deleted in Tlon. Could not remove the Jot link. '
        : 'Could not delete note. ') + error.message
    if (n.deleted) schedule()
  } finally {
    n.busy = false
    render()
  }
}

async function unlink(n) {
  await write(n, null)
  notes.delete(n.key)
  if (current === n) {
    current = card || mobile.matches ? draft() : ordered()[0] || draft()
    if (n.ref) main.classList.remove('editing')
  }
}

function schedule(response) {
  if (response?.update?.noteUpdate?.type === 'note-deleted') {
    for (const n of notes.values()) if (n.ref && isDeletion(response, n.ref)) n.deleted = true
  }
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
async function readShared(n, read) {
  const ref = n.ref
  const remote = n.remote
  const stale = () =>
    read !== lastRead ||
    dirty(n) ||
    n.ref !== ref ||
    remote !== n.remote ||
    notes.get(n.key) !== n
  try {
    const note = n.deleted ? null : await fetchShared(ref)
    if (stale()) return
    if (note && !n.deleted) {
      if (remote && note.revision < remote.revision) return
      if (!remote || note.title !== remote.title || note.bodyMd !== remote.bodyMd) {
        n.text = full(note)
        n.history = []
      }
      n.remote = note
      n.time = note.updatedAt * 1000
      n.missing = false
      n.error = ''
      return
    }
    n.deleted = true
    n.busy = true
    render()
    try {
      await unlink(n)
    } finally {
      n.busy = false
    }
  } catch (error) {
    if (stale()) return
    n.missing = true
    n.error =
      (n.deleted ? 'Could not remove the Jot link. ' : 'Cannot open the shared note. ') +
      error.message
    if (n.deleted || [403, 404].includes(error.status)) {
      n.text = ''
      n.history = []
      n.remote = null
    }
    if (n.deleted && error.status === 409) schedule()
  }
}
async function sync() {
  // Start quick entry without waiting for the notes list.
  if (quick && ready && !lastRead) return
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
    await Promise.all(
      [...notes.values()].filter((n) => n.ref && !dirty(n)).map((n) => readShared(n, read)),
    )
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
        if (quick && !current.text) current = n
        edit(n, cached.text, render)
      }
      ready = true
    }
    if (
      !card &&
      !quick &&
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

let sharing,
  lookup = 0
$('share').onclick = () => share(current)
async function share(note) {
  const turn = ++lookup
  sharing = note
  const exportOnly = !!(note.ref || note.error)
  $('share-title').textContent = exportOnly ? 'Share' : 'Share to Tlon'
  $('notebooks').hidden = exportOnly
  $('share-note').hidden = exportOnly
  const dest = $('dest'),
    finding = $('finding')
  dest.disabled = true
  dest.hidden = !exportOnly
  const small = card || (mobile.matches && (innerWidth <= 335 || innerHeight <= 315))
  $('notebooks').querySelector('p').textContent = small
    ? 'Notebook readers will see this note and future edits. Changes sync both ways.'
    : 'Everyone who can read this notebook will see your note and future edits. Changes in Tlon will appear here too.'
  dest.replaceChildren(new Option(small ? 'Choose notebook' : 'Choose a notebook', ''))
  finding.hidden = exportOnly
  finding.classList.remove('waiting')
  $('notebooks').setAttribute('aria-busy', String(!exportOnly))
  $('share-note').disabled = true
  $('message').textContent = note.ref ? 'Shared in ' + note.ref.label : note.error || ''
  picker.showModal()
  if (exportOnly) return
  const active = () => picker.open && turn === lookup
  const timer = setTimeout(() => {
    if (active()) finding.classList.add('waiting')
  }, 500)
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
    if (!active()) return
    dest.append(...choices.filter(Boolean))
    dest.disabled = !choices.some(Boolean)
    $('message').textContent = choices.some(Boolean)
      ? ''
      : 'Join a Tlon notebook with edit access to share here.'
  } catch (error) {
    if (active()) $('message').textContent = 'Unable to load notebooks. ' + error.message
  } finally {
    clearTimeout(timer)
    if (active()) {
      finding.hidden = true
      dest.hidden = false
      $('notebooks').setAttribute('aria-busy', 'false')
    }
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

quickTitle.onblur = () => {
  if (!current.error) flush(current, render)
}
quickTitle.onkeydown = (event) => {
  if (event.isComposing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    if (!current.text.includes('\n'))
      record(current.text + '\n', current.text.length + 1, event)
    editor.focus()
    getSelection().collapse(editor, 0)
  } else editor.onkeydown(event)
}
quickTitle.oninput = (event) => {
  const value = quickTitle.value
  const body = editor.textContent
  const hasBody = current.text.includes('\n')
  record(value + (hasBody ? '\n' + body : ''), quickTitle.selectionStart, event)
  // Pasting several lines into the title moves the remaining lines to the body.
  if (value.includes('\n')) {
    editor.focus()
    highlight(editorText(current.text), split(value).body.length)
  }
}
function sizeEditor() {
  const wasQuick = quick
  const inTitle = document.activeElement === quickTitle
  const selection = getSelection()
  const position = inTitle
    ? quickTitle.selectionStart
    : document.activeElement === editor && editor.contains(selection.focusNode)
      ? offset(selection.focusNode, selection.focusOffset) +
        (quick ? quickTitle.value.length + 1 : 0)
      : null
  quick = compact.matches
  if (quick && !wasQuick && !main.classList.contains('editing') && position == null)
    current = draft()
  if (
    !quick &&
    wasQuick &&
    (current.text || document.activeElement === editor || document.activeElement === quickTitle)
  )
    main.classList.add('editing')
  document.body.classList.toggle('compact', quick)
  quickTitle.hidden = !quick
  editor.setAttribute('aria-placeholder', quick ? 'Start writing…' : 'New note…')
  editor.setAttribute('aria-label', quick ? 'Note body' : 'Note editor')
  if (wasQuick !== quick) {
    const first = current.text.split('\n', 1)[0].length
    const focusTitle = quick && position != null && position <= first
    if (inTitle && !quick) editor.focus()
    highlight(
      editorText(current.text),
      position == null || focusTitle
        ? null
        : Math.min(position, current.text.length) - (quick ? first + 1 : 0),
    )
    render()
    if (focusTitle) {
      quickTitle.focus()
      quickTitle.setSelectionRange(position, position)
    }
  } else render()
}
if (quick && !recover().length) ready = true
sizeEditor()
compact.addEventListener('change', () => {
  sizeEditor()
  if (!quick && !lastRead) sync()
})
sync()
