const assert = require('node:assert/strict')
const path = require('node:path')
const { readFile } = require('node:fs/promises')
const { chromium } = require('playwright-core')

async function run() {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-background-networking'],
  })
  try {
    const ctx = await browser.newContext({
      baseURL: 'http://jot.test',
      // Browser emulation overrides the color scheme inherited by child frames.
      colorScheme: null,
      viewport: { width: 840, height: 480 },
    })
    const flag = '~zod/pad',
      api = '/notes/~/v1',
      dest = api + '/notebooks/' + flag
    const records = {},
      faults = [],
      actions = []
    const deletion = {
      type: 'update',
      host: '~zod',
      flagName: 'pad',
      update: { type: 'note-update', noteUpdate: { type: 'note-deleted', id: 3 } },
    }
    let unconfirmed = false,
      slow = false,
      inaccessible = false
    let note,
      reject = false
    ctx.on('page', (page) => {
      page.on('pageerror', (e) => faults.push(e.message))
      page.setDefaultTimeout(4000)
    })
    await ctx.addInitScript(() => {
      window.EventSource = class {
        constructor() {
          window.events = this
        }
        close() {}
      }
    })
    await ctx.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        p = url.pathname
      const json = (data) => route.fulfill({ json: data })
      if (url.host !== 'jot.test') return route.abort()
      if (p === '/map') return route.fulfill({ body: 'map', contentType: 'text/html' })
      if (p === '/desktop')
        return route.fulfill({
          contentType: 'text/html',
          body: `
        <style>.window-body iframe{color-scheme:normal}.placed iframe{color-scheme:inherit}</style>
        <div class="window">
          <div class="window-body"><iframe src="/apps/jot/index.html" width="720" height="345"></iframe></div>
          <div class="grip">Resize</div>
        </div>
        <div class="placed"><iframe src="/apps/jot/card.html"></iframe></div>`,
        })
      if (p === '/session.js')
        return route.fulfill({ contentType: 'text/javascript', body: 'window.ship="zod"' })
      if (p.startsWith('/~/channel/')) return json({})
      if (p === '/apps/jot/data') return json(records)
      if (p.startsWith('/apps/jot/data/')) {
        const [id, old, next] = p.split('/').slice(-3)
        if ((records[id]?.[0] || 'new') !== old) return route.fulfill({ status: 409 })
        const value = req.postDataJSON()
        if (value) records[id] = [next, value]
        else delete records[id]
        return route.fulfill({ status: 204 })
      }
      if (p.startsWith('/apps/jot/'))
        return route.fulfill({ path: path.join(__dirname, '../web', path.basename(p)) })
      if (p === '/~/scry/groups/v3/groups.json')
        return json({
          group: { meta: { title: 'Garden' }, channels: { ['notes/' + flag]: {} } },
        })
      if (p === api + '/notebooks' && slow)
        await new Promise((resolve) => setTimeout(resolve, 950))
      if (p === api + '/notebooks')
        return json([
          { host: '~zod', flagName: 'pad', notebook: { title: 'Plans', rootFolderId: 2 } },
        ])
      if (p === dest + '/members') return json([{ ship: '~zod', role: 'owner' }])
      if (p === dest + '/notes/3') return note ? json(note) : route.fulfill({ status: 404 })
      if (p === dest + '/notes')
        return inaccessible ? route.fulfill({ status: 403 }) : json(note ? [note] : [])
      if (p === api) {
        const { action, requestId } = req.postDataJSON()
        assert.equal(action.flag, flag)
        const a = action.action
        actions.push(a)
        if (reject) return json({ body: { type: 'error', errorType: 'not-authorized' } })
        if (a.type === 'create-note') {
          assert.match(requestId, /^0v[a-v0-9]{1,5}(\.[a-v0-9]{5})+$/)
          assert.equal(a.folder, 2)
          note = {
            title: a.title,
            bodyMd: a.body,
            id: 3,
            updatedAt: Math.floor(Date.now() / 1000),
            revision: 0,
          }
        } else {
          assert.equal(a.id, 3)
          const patch = a.action
          if (patch.type === 'delete') {
            if (unconfirmed) return json({ body: { type: 'no-change' } })
            assert.equal(a.type, 'note')
            assert.match(requestId, /^0v/)
            note = undefined
            return json({ body: { type: 'ok', response: deletion } })
          }
          if (patch.type === 'rename') note.title = patch.title
          else {
            if (note.revision !== patch.expectedRevision)
              return json({ body: { type: 'error', errorType: 'conflict' } })
            note.bodyMd = patch.body
            note.revision++
          }
        }
        return json({
          body: {
            type: 'ok',
            response: { type: 'update', update: { type: 'note-update', noteUpdate: { note } } },
          },
        })
      }
      return route.fulfill({ status: 404 })
    })
    const desktop = await ctx.newPage()
    await desktop.goto('/desktop')
    for (const [scheme, sheet] of [
      ['light', '#fff'],
      ['dark', '#242b35'],
      ['light', '#fff'],
    ]) {
      await desktop.evaluate((s) => (document.documentElement.style.colorScheme = s), scheme)
      await desktop.waitForFunction(
        (expected) =>
          Array.from(document.querySelectorAll('iframe')).every(
            (frame) =>
              getComputedStyle(frame.contentDocument.body)
                .getPropertyValue('--sheet')
                .trim() === expected,
          ),
        sheet,
      )
    }
    const windowFrame = desktop.locator('.window-body iframe')
    const windowApp = desktop.frameLocator('.window-body iframe')
    const windowEditor = windowApp.locator('#editor')
    const windowTitle = windowApp.locator('#quick-title')
    async function resizeWindow(width, height) {
      await desktop.locator('.grip').click()
      await windowFrame.evaluate(
        (el, [w, h]) => {
          el.width = w
          el.height = h
        },
        [width, height],
      )
    }
    await windowApp.locator('#editor[contenteditable="plaintext-only"]').waitFor()
    await windowEditor.fill('Project log\nBring supplies')
    await windowEditor.evaluate((el) => getSelection().collapse(el.lastChild, 5))
    await resizeWindow(420, 350)
    await windowApp.locator('#back').waitFor()
    await resizeWindow(318, 182)
    await windowTitle.waitFor()
    assert.equal(await windowTitle.inputValue(), 'Project log')
    await desktop.keyboard.type(' more')
    assert.equal(await windowEditor.textContent(), 'Bring more supplies')
    await windowTitle.focus()
    await windowTitle.evaluate((el) => el.setSelectionRange(7, 7))
    await resizeWindow(735, 350)
    await windowTitle.waitFor({ state: 'hidden' })
    await desktop.keyboard.type(' work')
    assert.equal(await windowEditor.textContent(), 'Project work log\nBring more supplies')
    await resizeWindow(318, 320)
    await windowApp.locator('#back').click()
    await windowApp.locator('#search').waitFor()
    await resizeWindow(318, 182)
    await windowTitle.waitFor()
    assert.equal(await windowTitle.inputValue(), '')
    assert.equal(await windowEditor.textContent(), '')
    await desktop.waitForTimeout(450)
    assert.equal(Object.keys(records).length, 1)
    assert.equal(Object.values(records)[0][1].text, 'Project work log\nBring more supplies')
    await windowTitle.fill('New draft')
    await windowTitle.press('Enter')
    await resizeWindow(720, 350)
    await windowTitle.waitFor({ state: 'hidden' })
    await desktop.keyboard.type('First line')
    assert.equal(await windowEditor.textContent(), 'New draft\nFirst line')
    await desktop.waitForTimeout(450)
    assert.equal(Object.keys(records).length, 2)
    await desktop.close()
    for (const key of Object.keys(records)) delete records[key]
    const app = await ctx.newPage()
    await app.goto('/apps/jot/index.html')
    await app.waitForSelector('#editor[contenteditable="plaintext-only"]')
    const card = await ctx.newPage()
    await card.setViewportSize({ width: 172, height: 172 })
    await card.goto('/apps/jot/card.html')
    const capture = async (name) => {
      if (process.env.JOT_PREVIEW)
        await card.screenshot({
          path: process.env.JOT_PREVIEW.replace('.png', '-' + name + '.png'),
        })
    }
    const field = card.locator('#editor[contenteditable="true"]')
    await field.waitFor()
    assert.equal(await card.locator('header a').count(), 0)
    const quickTitle = card.getByPlaceholder('Title')
    assert.equal(await field.getAttribute('aria-placeholder'), 'Start writing…')
    await capture('quick')
    await field.click()
    await card.keyboard.type('No title yet')
    assert.equal(await quickTitle.inputValue(), '')
    await card.keyboard.press('Enter')
    await card.keyboard.type('Second line')
    await card.click('#add')
    await quickTitle.fill('Groceries')
    await field.click()
    await card.keyboard.type('Bread and oranges')
    assert.equal(await quickTitle.inputValue(), 'Groceries')
    assert.equal(await field.textContent(), 'Bread and oranges')
    await card.click('#add')
    await card.keyboard.type('Saturday morning')
    await card.keyboard.press('Enter')
    await card.keyboard.press('Enter')
    await card.keyboard.type('Bring the blue blanket.')
    await card.waitForTimeout(490)
    await capture('tiny')
    await card.setViewportSize({ width: 264, height: 172 })
    await quickTitle.waitFor()
    assert.equal(await quickTitle.inputValue(), 'Saturday morning')
    await card.setViewportSize({ width: 172, height: 264 })
    await card.click('#back')
    const bodyOnly = card.locator('.note').filter({ hasText: 'No title yet' })
    assert.equal(await bodyOnly.locator('b').textContent(), 'No title yet')
    assert.equal(await bodyOnly.locator('span').textContent(), 'Second line')
    await capture('narrow')
    await bodyOnly.click()
    assert.equal(await field.textContent(), '\nNo title yet\nSecond line')
    for (const id of ['back', 'undo', 'share', 'remove', 'editor-add']) {
      const { x, width } = await card.locator('#' + id).boundingBox()
      assert.ok(x >= 0 && x + width <= 172 && width >= 32, id)
    }
    await capture('narrow-edit')
    await card.click('#share')
    await card.waitForSelector('#dest:enabled')
    await capture('narrow-share')
    assert.ok(
      await card.locator('#picker').evaluate((el) => el.scrollHeight <= el.clientHeight),
    )
    await card.click('#cancel')
    await card.click('#remove')
    await capture('narrow-delete')
    assert.ok(
      await card.locator('#confirmation').evaluate((el) => el.scrollHeight <= el.clientHeight),
    )
    await card.click('#confirmation button[value=cancel]')
    await card.click('#back')
    for (const [width, height] of [
      [172, 356],
      [264, 264],
      [264, 356],
    ]) {
      await card.setViewportSize({ width, height })
      await card.locator('#search').waitFor()
      await card.locator('#add').waitFor()
    }
    await card.waitForFunction(() => document.querySelector('#list').clientHeight === 280)
    await capture('medium')
    await card.click('#add')
    await card.keyboard.type('Draft')
    await card.setViewportSize({ width: 172, height: 172 })
    await quickTitle.waitFor()
    await card.keyboard.type(' title')
    assert.equal(await quickTitle.inputValue(), 'Draft title')
    await card.keyboard.press('Enter')
    await card.keyboard.type('**Bold**')
    assert.equal(await field.locator('b').textContent(), '**Bold**')
    await card.setViewportSize({ width: 264, height: 264 })
    await card.locator('#back').waitFor()
    await card.keyboard.type(' body')
    assert.equal(await field.textContent(), 'Draft title\n**Bold** body')
    await card.click('#back')
    await card.getByText('Groceries', { exact: true }).click()
    assert.equal(await field.textContent(), 'Groceries\nBread and oranges')
    await card.setViewportSize({ width: 172, height: 172 })
    await quickTitle.waitFor()
    assert.equal(await quickTitle.inputValue(), 'Groceries')
    assert.equal(await field.textContent(), 'Bread and oranges')
    await card.setViewportSize({ width: 356, height: 356 })
    await card.click('#back')
    await card.fill('#search', 'Saturday')
    await card.locator('.note').click()
    assert.equal(await field.textContent(), 'Saturday morning\n\nBring the blue blanket.')
    await card.keyboard.press('End')
    await card.keyboard.type('!')
    await card.click('#undo')
    assert.equal(await field.textContent(), 'Saturday morning\n\nBring the blue blanket.')
    await card.click('#share')
    await card.click('#cancel')
    await card.click('#back')
    await card.fill('#search', '')
    await capture('large')
    await card.setViewportSize({ width: 172, height: 264 })
    await card.reload()
    await card.locator('#search').waitFor()
    await card.locator('.note').first().click()
    await card.click('#editor-add')
    assert.equal(await field.textContent(), '')
    await card.setViewportSize({ width: 172, height: 172 })
    await quickTitle.waitFor()
    await quickTitle.fill('Pasted title\n**First line**\nSecond line')
    assert.equal(await quickTitle.inputValue(), 'Pasted title')
    assert.equal(await field.textContent(), '**First line**\nSecond line')
    await card.waitForTimeout(480)
    await card.close()
    const notify = () =>
      app.evaluate(() =>
        window.events.onmessage({
          data: JSON.stringify({ response: 'diff' }),
          lastEventId: '2',
        }),
      )
    await notify()
    await app.locator('#list').getByText('Saturday morning').click()
    await app.fill(
      '#editor',
      'Saturday morning\n\nBring the blue blanket and a book.\n\n- Coffee\n- A thermos',
    )
    await app.waitForTimeout(470)
    if (process.env.JOT_PREVIEW) await app.screenshot({ path: process.env.JOT_PREVIEW })
    async function checkExport(filename) {
      const text = await app.textContent('#editor')
      const count = actions.length
      await app.getByRole('button', { name: 'Share', exact: true }).click()
      if (process.env.JOT_PREVIEW && !count)
        await app.screenshot({ path: process.env.JOT_PREVIEW.replace('.png', '-share.png') })
      const pending = app.waitForEvent('download')
      await app.click('#export')
      const download = await pending
      assert.equal(download.suggestedFilename(), filename)
      assert.equal(await readFile(await download.path(), 'utf8'), text)
      assert.equal(actions.length, count)
      assert.ok(await app.isHidden('#picker'))
    }
    slow = true
    await app.click('#share')
    await app.waitForSelector('#finding.waiting .busy')
    assert.ok(await app.isDisabled('#dest'))
    assert.ok(await app.isEnabled('#export'))
    if (process.env.JOT_PREVIEW)
      await app.screenshot({ path: process.env.JOT_PREVIEW.replace('.png', '-busy.png') })
    await app.waitForSelector('#dest:enabled')
    assert.ok(await app.isHidden('#finding'))
    await app.click('#cancel')
    slow = false
    await checkExport('Saturday morning.md')
    const heading = app.locator('#editor strong')
    assert.equal(await heading.textContent(), 'Saturday morning')
    const typography = await heading.evaluate((el) => [
      getComputedStyle(el).fontSize,
      getComputedStyle(el).fontWeight,
      getComputedStyle(el.parentElement).fontSize,
    ])
    assert.deepEqual(typography, ['26px', '700', '16px'])
    await app.click('#remove')
    await app.waitForSelector('#confirmation:modal')
    assert.ok((await app.textContent('#consequence')).includes('Saturday morning'))
    if (process.env.JOT_PREVIEW)
      await app.screenshot({ path: process.env.JOT_PREVIEW.replace('.png', '-delete.png') })
    await app.keyboard.press('Escape')
    await app.waitForSelector('#confirmation', { state: 'hidden' })
    assert.equal(await heading.textContent(), 'Saturday morning')
    await app.fill('#search', 'oranges')
    await app.locator('#list').getByText('Groceries').click()
    await app.fill('#search', '')
    await app.fill('#editor', 'Wrong edit')
    await app.click('#undo')
    assert.equal(await app.textContent('#editor'), 'Groceries\nBread and oranges')
    const share = async () => {
      await app.click('#share')
      await app.selectOption('#dest', flag)
      await app.click('#share-note')
    }
    await share()
    await app.waitForSelector('#shared:visible')
    assert.equal(note.title, 'Groceries')
    assert.equal(note.bodyMd, 'Bread and oranges')
    assert.equal(Object.values(records).find(([, x]) => x.ref)[1].text, undefined)
    await app.fill('#editor', 'Shopping\n**Coffee**')
    await app.waitForTimeout(540)
    assert.equal(note.title, 'Shopping')
    assert.equal(note.bodyMd, '**Coffee**')
    await checkExport('Shopping.md')
    note.bodyMd = 'From Tlon'
    note.revision++
    await notify()
    await app.waitForFunction(
      () => document.querySelector('#editor').textContent === 'Shopping\nFrom Tlon',
    )
    await app.reload()
    await app.locator('#list').getByText('Shopping').click()
    assert.equal(await app.textContent('#editor'), 'Shopping\nFrom Tlon')
    assert.equal(actions.filter((a) => a.type === 'create-note').length, 1)
    await app.click('#remove')
    assert.equal(await app.textContent('#confirm'), 'Delete everywhere')
    assert.match(
      await app.textContent('#consequence'),
      /from Jot and the Tlon notebook .*Garden \/ Plans.*for everyone/,
    )
    await app.click('#confirmation button[value=cancel]')
    note.revision++
    note.bodyMd = 'Other editor'
    await app.fill('#editor', 'Shopping\nUnsaved edit')
    await app.getByText(/conflict/).waitFor()
    assert.equal(note.bodyMd, 'Other editor')
    assert.equal(await app.textContent('#editor'), 'Shopping\nUnsaved edit')
    await app.getByText('Keep private copy').click()
    await app.waitForTimeout(650)
    assert.ok(Object.values(records).some(([, item]) => item.text === 'Shopping\nUnsaved edit'))
    await app.setViewportSize({ width: 390, height: 740 })
    await app.click('#back')
    await app.click('#add')
    await app.fill('#editor', 'Private note')
    reject = true
    await share()
    await app
      .locator('#status')
      .filter({ hasText: /not-authorized/ })
      .waitFor()
    assert.ok(
      Object.values(records).some(([, item]) => item.text === 'Private note' && !item.pending),
    )
    await app.click('#remove')
    await app.click('#confirm')
    await app.waitForTimeout(150)
    assert.ok(!Object.values(records).some(([, item]) => item.text === 'Private note'))
    await app.click('#back')
    await app.click('#add')
    const longTitle = 'Planning a Sunday picnic in the botanical gardens'
    await app.keyboard.type(longTitle)
    await app.keyboard.press('Enter')
    await app.keyboard.type('Bread')
    await app.keyboard.press('Enter')
    await app.keyboard.type('Coffee')
    assert.equal(await app.textContent('#editor'), longTitle + '\nBread\nCoffee')
    assert.equal(await heading.textContent(), longTitle)
    assert.ok(await heading.evaluate((el) => el.getClientRects().length > 1))
    await app.emulateMedia({ colorScheme: 'dark' })
    await app.waitForTimeout(480)
    await app.click('#remove')
    if (process.env.JOT_PREVIEW)
      await app.screenshot({ path: process.env.JOT_PREVIEW.replace('.png', '-mobile.png') })
    await app.click('#confirmation button[value=cancel]')
    assert.equal(await heading.textContent(), longTitle)
    await app.focus('#editor')
    await app.evaluate(() => {
      const editor = document.querySelector('#editor')
      const sel = getSelection()
      sel.selectAllChildren(editor)
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', 'First line\nSecond line\nThird')
      clipboardData.setData('text/html', '<b>Wrong</b>')
      editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }))
    })
    assert.equal(await app.textContent('#editor'), 'First line\nSecond line\nThird')
    await app.keyboard.press('Backspace')
    await app.keyboard.type('d')
    await app.keyboard.press('Enter')
    await app.keyboard.press('Backspace')
    assert.equal(await app.textContent('#editor'), 'First line\nSecond line\nThird')
    await app.evaluate(() =>
      getSelection().collapse(document.querySelector('#editor strong').firstChild, 5),
    )
    await app.keyboard.press('Enter')
    assert.equal(await heading.textContent(), 'First')
    await app.keyboard.press('Backspace')
    assert.equal(await heading.textContent(), 'First line')
    assert.equal(await app.textContent('#editor'), 'First line\nSecond line\nThird')
    await app.setViewportSize({ width: 930, height: 670 })
    await app.emulateMedia({ colorScheme: 'light' })
    await app.click('#add')
    const source = [
      'Weekend field notes',
      '## Saturday morning',
      'Meet **Alex** at the *north entrance* by 9. Check the [trail map](http://jot.test/map).',
      '',
      '### To pack',
      '- [x] Water and snacks',
      '- [ ] Camera',
      '- [ ] A spare battery',
      '',
      '## Trail log',
      'Use `distance` in miles.',
      '```js',
      'const miles = [2.4, 1.7]',
      'miles.reduce((a, b) => a + b)',
      '```',
      '',
      '> Take the scenic route.',
    ].join('\n')
    await app.fill('#editor', source)
    await app.locator('#search').focus()
    await app.locator('#editor .heading').first().waitFor()
    assert.equal(await app.textContent('#editor'), source)
    assert.equal(await app.innerText('#editor b'), 'Alex')
    assert.equal(await app.innerText('#editor em'), 'north entrance')
    assert.equal(await app.innerText('#editor a'), 'trail map')
    assert.equal(await app.innerText('#editor code:not(.fence)'), 'distance')
    assert.equal(
      await app.innerText('#editor .fence'),
      'const miles = [2.4, 1.7]\nmiles.reduce((a, b) => a + b)',
    )
    assert.equal(await app.locator('#editor .syntax:visible').count(), 0)
    if (process.env.JOT_PREVIEW)
      await app.screenshot({ path: process.env.JOT_PREVIEW.replace('.png', '-preview.png') })
    await app.locator('#editor b').click()
    await app.locator('#editor b.active').waitFor()
    assert.equal(await app.innerText('#editor b'), '**Alex**')
    await app.locator('#editor em').click()
    await app.locator('#editor em.active').waitFor()
    assert.equal(await app.innerText('#editor b'), 'Alex')
    await app
      .locator('#editor b')
      .evaluate((el) => getSelection().collapse(el.childNodes[1], 4))
    await app.keyboard.type('a')
    assert.equal(await app.textContent('#editor'), source.replace('Alex', 'Alexa'))
    await app.click('#undo')
    assert.equal(await app.textContent('#editor'), source)
    const camera = app.getByRole('checkbox', { name: 'Camera' })
    await camera.check()
    const toggled = source.replace('[ ] Camera', '[x] Camera')
    assert.equal(await app.textContent('#editor'), toggled)
    await app.click('#undo')
    assert.equal(await app.textContent('#editor'), source)
    await camera.check()
    await checkExport('Weekend field notes.md')
    await app.reload()
    await app.locator('#list').getByText('Weekend field notes').click()
    assert.equal(await app.textContent('#editor'), toggled)
    assert.ok(await camera.isChecked())
    const popup = app.waitForEvent('popup')
    await app.locator('#editor a').click()
    const target = await popup
    assert.equal(target.url(), 'http://jot.test/map')
    await target.close()
    await app.fill(
      '#editor',
      'Safety\n[Bad](javascript:alert(1)) <img src=x>\n```\n**literal**\n```',
    )
    assert.equal(await app.locator('#editor a,#editor img,#editor b').count(), 0)
    await app.fill('#editor', 'Typing')
    await app.keyboard.press('Enter')
    await app.keyboard.type('**Bold** and *italic* here')
    assert.equal(await app.textContent('#editor'), 'Typing\n**Bold** and *italic* here')
    assert.equal(await app.innerText('#editor b'), 'Bold')
    assert.equal(await app.innerText('#editor em'), 'italic')
    await app.fill('#editor', 'Typing\n**abc** 🌱')
    await app.keyboard.press('Backspace')
    await app.keyboard.press('Backspace')
    assert.equal(await app.textContent('#editor'), 'Typing\n**abc**')
    await app.fill('#editor', 'Typing\nA **abc**')
    await app.evaluate(() =>
      getSelection().collapse(document.querySelector('#editor b').previousSibling, 1),
    )
    await app.keyboard.press('Delete')
    assert.equal(await app.textContent('#editor'), 'Typing\nA**abc**')
    await app.close()
    for (const key of Object.keys(records)) delete records[key]
    const fixtures = [
      ['Weekend field notes', '## Saturday morning'],
      ['Groceries', 'Bread, oranges, coffee and fresh basil'],
      ['Garden plans', 'Order bulbs before the first frost.'],
      ['Books to read', 'The Left Hand of Darkness'],
      ['Recipe ideas', 'Lemon tart with a shortbread crust'],
      ['Studio', 'Ask about the new prints.'],
      ['Road trip', 'Pick up the car at 9.'],
      ['The long way home', ''],
    ]
    for (const [index, [name, body]] of fixtures.entries())
      records[index] = [
        'initial',
        { text: name + '\n' + body, time: Date.now() - index * 86400000 },
      ]
    for (let i = 8; i < 20; i++)
      records[i] = ['initial', { text: 'Note ' + i, time: Date.now() - i * 86400000 }]
    const recent = await ctx.newPage()
    await recent.setViewportSize({ width: 172, height: 264 })
    await recent.goto('/apps/jot/card.html')
    for (const [width, height, count] of [
      [172, 264, 3],
      [172, 356, 5],
      [264, 264, 3],
      [264, 356, 5],
      [356, 356, 3],
      [356, 448, 4],
      [540, 356, 3],
      [632, 264, 2],
      [172, 264, 3],
    ]) {
      await recent.setViewportSize({ width, height })
      await recent.waitForFunction((count) => {
        const list = document.querySelector('#list')
        const last = list?.lastElementChild
        return (
          list?.querySelectorAll('.note').length === count &&
          list.scrollHeight <= list.clientHeight &&
          last.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom &&
          getComputedStyle(list).overflowY === 'clip'
        )
      }, count)
      assert.deepEqual(
        await recent.locator('.note b').allTextContents(),
        fixtures.slice(0, count).map(([name]) => name),
      )
    }
    await recent.fill('#search', 'new prints')
    await recent.locator('.note').getByText('Studio').click()
    assert.equal(await recent.textContent('#editor'), 'Studio\nAsk about the new prints.')
    await recent.click('#back')
    const selected = recent.locator('.note[aria-current=true]')
    await selected.waitFor()
    assert.ok(
      await selected.evaluate(
        (row) =>
          row.querySelector('b').getBoundingClientRect().bottom <=
          row.querySelector('span').getBoundingClientRect().top,
      ),
    )
    await recent.fill('#search', 'missing phrase')
    await recent.getByText('No matching notes').waitFor()
    await recent.fill('#search', '')
    await recent.getByText('Weekend field notes', { exact: true }).waitFor()
    await recent.close()
    const phone = await ctx.newPage()
    const cdp = await ctx.newCDPSession(phone)
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    await phone.setViewportSize({ width: 390, height: 740 })
    await phone.emulateMedia({ colorScheme: 'light' })
    await phone.goto('/apps/jot/index.html')
    const row = (name) => phone.locator('.note').filter({ hasText: name })
    const swipe = async (name, dx = -140, dy = 0) => {
      const { y, height } = await row(name).boundingBox()
      for (let i = 0; i <= 6; i++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: i === 0 ? 'touchStart' : 'touchMove',
          touchPoints: [
            { x: (dx > 0 ? 45 : 240) + (dx * i) / 6, y: y + height / 2 + (dy * i) / 6 },
          ],
        })
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    // Tap at screen coordinates so automation doesn't scroll the swiped row into view.
    const tapAction = async (selector) => {
      const action = phone.locator(selector)
      await action.waitFor()
      await action.evaluate((el) =>
        Promise.all(el.parentElement.getAnimations().map((a) => a.finished)),
      )
      const { x, y, width, height } = await action.boundingBox()
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
      })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    const shot = async (name) => {
      if (process.env.JOT_PREVIEW)
        await phone.screenshot({
          path: process.env.JOT_PREVIEW.replace('.png', '-' + name + '.png'),
          animations: 'disabled',
        })
    }
    const tray = phone.locator('#actions')
    await row('Weekend field notes').waitFor()
    assert.equal(
      await row('Weekend field notes').locator('span').innerText(),
      'Saturday morning',
    )
    await shot('notes')
    await swipe('Groceries')
    await tray.waitFor()
    await shot('actions')
    await swipe('Groceries', 130)
    assert.ok(await tray.isHidden())
    await swipe('Groceries')
    await tapAction('#row-share')
    await phone.locator('#picker').waitFor()
    assert.equal(await phone.innerText('#share-title'), 'Share to Tlon')
    await shot('picker')
    const fromRow = phone.waitForEvent('download')
    await phone.click('#export')
    assert.equal(await readFile(await (await fromRow).path(), 'utf8'), records[1][1].text)
    assert.ok(await phone.isVisible('aside'))
    assert.equal(await phone.locator('#list').evaluate((el) => el.scrollTop), 0)
    await swipe('Garden plans')
    await tapAction('#row-remove')
    assert.match(await phone.innerText('#consequence'), /Garden plans/)
    await phone.click('#confirmation button[value=cancel]')
    assert.ok(records[2])
    await swipe('Garden plans')
    await tapAction('#row-remove')
    await phone.click('#confirm')
    await row('Garden plans').waitFor({ state: 'detached' })
    assert.ok(!records[2] && records[0] && records[1])
    reject = false
    await swipe('Groceries')
    await tapAction('#row-share')
    await phone.selectOption('#dest', flag)
    await phone.click('#share-note')
    await row('Groceries')
      .getByText(/Shared/)
      .waitFor()
    assert.equal(note.title, 'Groceries')
    assert.ok(!records[0][1].ref)
    await swipe('Groceries')
    assert.equal(await phone.innerText('#row-remove'), 'Delete')
    await tapAction('#row-remove')
    assert.match(
      await phone.innerText('#consequence'),
      /from Jot and the Tlon notebook .*Garden \/ Plans.*for everyone/,
    )
    await phone.click('#confirmation button[value=cancel]')
    await row('Weekend field notes').click()
    for (const id of ['back', 'share', 'undo', 'remove']) {
      const size = await phone.locator('#' + id).boundingBox()
      assert.ok(size.width >= 44 && size.height >= 44, id)
    }
    await phone.fill(
      '#editor',
      'Weekend field notes\n## Saturday morning\nMeet **Alex** at the north entrance by 9.\n\n### To pack\n- [x] Water and snacks\n- [ ] Camera\n- [ ] A spare battery',
    )
    await phone.locator('#editor').blur()
    await shot('toolbar')
    await phone.click('#undo')
    assert.equal(await phone.textContent('#editor'), 'Weekend field notes\n## Saturday morning')
    await phone.click('#back')
    await phone.waitForTimeout(500)
    await swipe('Studio', -10, -210)
    await phone.waitForFunction(() => document.querySelector('#list').scrollTop > 0)
    assert.ok(await tray.isHidden())
    await phone.close()
    const linked = records[1]
    const shared = structuredClone(note)
    const page = await ctx.newPage()
    await page.goto('/apps/jot/index.html')
    await page.locator('.note').filter({ hasText: 'Groceries' }).click()
    reject = true
    await page.click('#remove')
    await page.click('#confirm')
    await page.waitForFunction(() =>
      document.querySelector('#status').textContent.includes('not-authorized'),
    )
    assert.ok(records[1] && note)
    reject = false
    unconfirmed = true
    await page.click('#remove')
    await page.click('#confirm')
    await page.waitForFunction(() =>
      document.querySelector('#status').textContent.includes('did not confirm'),
    )
    assert.ok(records[1] && note)
    unconfirmed = false
    await page.click('#remove')
    await page.click('#confirm')
    await page.waitForSelector('#shared', { state: 'hidden' })
    assert.ok(!note && !records[1])
    records[1] = linked
    note = shared
    await page.reload()
    await page.locator('.note').filter({ hasText: 'Groceries' }).click()
    const previous = actions.length
    inaccessible = true
    note = undefined
    await page.evaluate(
      (json) =>
        window.events.onmessage({
          data: JSON.stringify({ response: 'diff', json }),
          lastEventId: '3',
        }),
      deletion,
    )
    await page.waitForSelector('#shared', { state: 'hidden' })
    assert.ok(!records[1])
    assert.equal(actions.length, previous)
    records[1] = linked
    await page.reload()
    await page.getByText('Unavailable').waitFor()
    assert.ok(records[1])
    inaccessible = false
    await page.reload()
    await page.waitForSelector('#editor[contenteditable="plaintext-only"]')
    assert.equal(await page.getByText('Unavailable').count(), 0)
    assert.ok(!records[1])
    records[1] = linked
    note = shared
    await page.reload()
    await page.locator('.note').filter({ hasText: 'Groceries' }).click()
    reject = true
    await page.fill('#editor', 'Groceries\nUnsaved changes')
    await page.waitForFunction(() =>
      document.querySelector('#status').textContent.includes('Could not save'),
    )
    note = undefined
    await page.evaluate(
      (json) =>
        window.events.onmessage({
          data: JSON.stringify({ response: 'diff', json }),
          lastEventId: '4',
        }),
      deletion,
    )
    await page.waitForResponse((r) => r.url().endsWith('/apps/jot/data'))
    await page.getByText('Keep private copy').click()
    await page.waitForFunction(() => document.querySelector('#shared').hidden)
    assert.equal(await page.textContent('#editor'), 'Groceries\nUnsaved changes')
    await page.waitForTimeout(500)
    assert.ok(Object.values(records).some(([, n]) => n.text === 'Groceries\nUnsaved changes'))
    assert.ok(!records[1])
    await page.close()
    assert.deepEqual(faults, [])
    console.log(
      'PASS complete card rows, full-library search, window resize, cursor preservation, two-way delete, access failure, notebook loading, responsive cards, mobile toolbar, swipe to share/export/delete, vertical scroll, live Markdown, checkbox, links, Starscape theme, Markdown export, title, multiline paste, delete dialog, card, search, undo, Tlon linking, update, incoming edit, reload, conflict, private recovery, mobile, rejected share',
    )
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
