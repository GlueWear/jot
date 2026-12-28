// A single JSON channel also works inside Starscape's connection multiplexer.
export function listen(flags, onChange, onError) {
  const path = '/~/channel/jot-' + Date.now() + '-' + Math.random().toString(36).slice(2)
  let id = 0,
    source,
    closed = false
  const put = async (actions) => {
    const r = await fetch(path, { method: 'PUT', body: JSON.stringify(actions) })
    if (!r.ok) throw Error('Channel returned ' + r.status)
  }
  const sub = (app, path) => ({ id: ++id, action: 'subscribe', app, path, ship: window.ship })
  const subs = [
    sub('jot', '/changes'),
    ...flags.map((flag) => sub('notes', '/v0/notes/' + flag + '/stream')),
  ]
  put(subs)
    .then(() => {
      if (closed) return
      source = new EventSource(path)
      source.onopen = onChange
      source.onerror = onError
      source.onmessage = (event) => {
        const msg = JSON.parse(event.data)
        if (msg.response === 'diff') onChange(msg.json)
        if (msg.err || msg.response === 'quit') onError()
        put([{ id: ++id, action: 'ack', 'event-id': Number(event.lastEventId) }]).catch(onError)
      }
    })
    .catch(onError)
  return () => {
    closed = true
    source?.close()
    navigator.sendBeacon(path, JSON.stringify([{ id: ++id, action: 'delete' }]))
  }
}
