export const byId = (id) => document.getElementById(id)
export const ship = '~' + window.ship
export const data = '/apps/jot/data'
export const api = '/notes/~/v1'
const uid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
export const draft = () => ({
  key: uid(),
  token: 'new',
  text: '',
  time: Date.now(),
  history: [],
})
export const title = (text) => text.split('\n', 1)[0].trim() || 'Untitled'
export const split = (text) => ({
  title: title(text),
  body: text.slice(text.indexOf('\n') < 0 ? text.length : text.indexOf('\n') + 1),
})
export const full = (note) => note.title + (note.bodyMd ? '\n' + note.bodyMd : '')
const url = (ref) => api + '/notebooks/' + ref.flag + '/notes/' + ref.id
export async function request(path, payload) {
  const options =
    payload === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          keepalive: true,
        }
  // Browsers limit the combined size of in-flight keepalive bodies to 64 KiB.
  if (options.body && new Blob([options.body]).size > 60000) options.keepalive = false
  const response = await fetch(path, { ...options, cache: 'no-store', redirect: 'error' })
  if (!response.ok)
    throw Object.assign(
      new Error(
        response.status === 409
          ? 'This note changed elsewhere.'
          : 'Ship returned ' + response.status + '.',
      ),
      { status: response.status },
    )
  if (response.status !== 204) return response.json()
}
export async function fetchShared(ref) {
  try {
    return await request(url(ref))
  } catch (error) {
    if (error.status !== 404) throw error
    // A missing notebook can also give a 404. Only an accessible notebook can confirm absence.
    const entries = await request(api + '/notebooks/' + ref.flag + '/notes')
    if (entries.some((entry) => entry.id === ref.id)) throw error
    return null
  }
}
export async function write(n, value) {
  const next = uid()
  await request([data, n.key, n.token, next].join('/'), value)
  n.token = next
}
export function requestId() {
  return (
    '0v' +
    BigInt('0x' + uid())
      .toString(32)
      .replace(/\B(?=(?:.{5})+$)/g, '.')
  )
}
export async function command(flag, action, requestId) {
  let result = await request(api, { requestId, action: { type: 'notebook', flag, action } })
  while (result.body.type === 'pending') {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    result = await request(api + '/request/' + result.requestId)
  }
  const note = extract(result.body)
  if (
    action.type === 'note' &&
    action.action.type === 'delete' &&
    (result.body.type !== 'ok' || !isDeletion(result.body.response, { flag, id: action.id }))
  )
    throw Error('Tlon did not confirm deletion.')
  return note
}
export function isDeletion(response, ref) {
  const change = response?.update?.noteUpdate
  return (
    change?.type === 'note-deleted' &&
    change.id === ref.id &&
    response.host + '/' + response.flagName === ref.flag
  )
}
export function extract(body) {
  if (body.type === 'error')
    throw Object.assign(new Error('Tlon reported ' + body.errorType + '.'), { rejected: true })
  return body.response?.update?.noteUpdate?.note
}
async function updateShared(n, text) {
  const { flag, id } = n.ref
  const { title, body } = split(text)
  const rename = title !== n.remote.title
  const patch = (action) => command(flag, { type: 'note', id, action })
  if (body !== n.remote.bodyMd) {
    const updated = await patch({ type: 'update', body, expectedRevision: n.remote.revision })
    if (updated) {
      if (!rename && updated.title !== n.remote.title) {
        n.text = updated.title + n.text.slice(n.text.split('\n', 1)[0].length)
      }
      n.remote = updated
    }
  }
  if (rename && title !== n.remote.title) {
    n.remote = (await patch({ type: 'rename', title })) || n.remote
  }
}
const prefix =
  'jot.' + ship + '.' + (document.body.classList.contains('card') ? 'card' : 'main') + '.'
export function edit(n, text, render) {
  n.text = text
  n.time = Date.now()
  n.dirty = true
  n.error = ''
  clearTimeout(n.timer)
  n.timer = setTimeout(() => flush(n, render), 350)
  try {
    sessionStorage.setItem(
      prefix + n.key,
      JSON.stringify({ text, time: n.time, token: n.token, revision: n.remote?.revision }),
    )
  } catch (error) {
    console.error('Could not cache unsent edit', error)
  }
  render()
}
export function recover() {
  return Object.keys(sessionStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => ({
      key: key.slice(prefix.length),
      ...JSON.parse(sessionStorage.getItem(key)),
    }))
}
export function forget(n) {
  sessionStorage.removeItem(prefix + n.key)
}
export function flush(n, render) {
  clearTimeout(n.timer)
  if (n.saving) return n.saving
  if (!n.dirty) return
  if (n.token === 'new' && !n.text.trim()) {
    n.dirty = false
    forget(n)
    return
  }
  n.error = ''
  n.saving = (async () => {
    try {
      while (n.dirty) {
        const { text, time } = n
        if (n.ref) await updateShared(n, text)
        else await write(n, { text, time })
        n.dirty = n.text !== text
        if (!n.dirty) forget(n)
      }
    } catch (error) {
      n.conflict = error.status === 409
      n.error = 'Could not save. ' + error.message
      console.error('Jot autosave', error)
    } finally {
      n.saving = null
      render()
    }
  })()
  return n.saving
}
