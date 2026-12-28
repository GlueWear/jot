// Use the same editor, dialogs and note list at every card size.
try {
  const response = await fetch('/apps/jot/index.html', { redirect: 'error' })
  if (!response.ok) throw Error('Ship returned ' + response.status)
  const page = new DOMParser().parseFromString(await response.text(), 'text/html')
  document.body.replaceChildren(...page.body.children)
  await import('./app.js')
} catch (error) {
  console.error('Jot card', error)
  document.body.textContent = 'Could not load Jot.'
}
