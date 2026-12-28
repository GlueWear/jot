import { Lexer } from './marked.js'

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

// Keep the original characters in the editable tree, including hidden punctuation.
// Selection offsets, the stored text and the file download all use the same string.
const syntax = (text) => element('span', 'syntax', text)

function inline(parent, tokens) {
  for (const token of tokens) {
    const { type, raw, tokens: children } = token
    const tag = { strong: 'b', em: 'em', del: 's', codespan: 'code', link: 'a' }[type]
    if (!tag) {
      parent.append(raw)
      continue
    }
    const part = element(tag, 'md')
    let left, right
    if (type === 'link') {
      if (!/^(https?:\/\/|mailto:)/i.test(token.href)) {
        parent.append(raw)
        continue
      }
      part.href = token.href
      part.target = '_blank'
      part.rel = 'noopener noreferrer'
      part.title = token.href
      left = raw.startsWith('[') || raw.startsWith('<') ? 1 : 0
      right = left + token.text.length
    } else {
      left =
        type === 'codespan' ? raw.match(/^`+/)[0].length : (raw.length - token.text.length) / 2
      right = raw.length - left
    }
    if (left) part.append(syntax(raw.slice(0, left)))
    if (children) inline(part, children)
    else part.append(raw.slice(left, right))
    if (right < raw.length) part.append(syntax(raw.slice(right)))
    parent.append(part.textContent === raw ? part : raw)
  }
}

function lineNodes(line, first) {
  const heading = line.match(/^(#{1,6})[ \t]+/)
  if (first || heading) {
    const node = first ? element('strong') : element('span', 'heading h' + heading[1].length)
    if (heading) {
      node.classList.add('md')
      node.append(syntax(heading[0]))
      line = line.slice(heading[0].length)
    }
    inline(node, Lexer.lexInline(line))
    return node
  }
  const row = document.createDocumentFragment()
  const marker = line.match(/^(\s*)([-*+]|\d+[.)]|>)[ \t]+(\[[ xX]\](?:[ \t]+|$))?/)
  if (marker) {
    row.append(marker[1])
    const prefix = marker[0].slice(marker[1].length)
    line = line.slice(marker[0].length)
    if (marker[3] && marker[2] !== '>') {
      const task = element('span', 'md task')
      const box = element('input')
      box.type = 'checkbox'
      box.checked = marker[3][1] !== ' '
      box.setAttribute('aria-label', line || 'Task')
      task.append(syntax(prefix), box)
      row.append(task)
    } else if (/^[-*+>]$/.test(marker[2])) {
      const part = element('span', marker[2] === '>' ? 'md quote' : 'md bullet')
      part.append(syntax(prefix))
      row.append(part)
    } else row.append(prefix)
  }
  inline(row, Lexer.lexInline(line))
  return row
}

export function preview(text, withTitle = true) {
  const ink = document.createDocumentFragment()
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (i) ink.append('\n')
    const line = lines[i]
    if (!line) continue
    const first = withTitle && i === 0
    const fence = !first && line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (!fence) {
      ink.append(lineNodes(line, first))
      continue
    }
    const closes = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$')
    let end = i + 1
    while (end < lines.length && !closes.test(lines[end])) end++
    const block = element('code', 'md fence')
    if (end === lines.length) {
      block.textContent = lines.slice(i).join('\n')
    } else {
      block.append(
        syntax(line + '\n'),
        lines.slice(i + 1, end).join('\n'),
        syntax((end > i + 1 ? '\n' : '') + lines[end]),
      )
    }
    ink.append(block)
    i = end
  }
  // The lexer can normalize escaped characters. Never commit a normalized preview.
  if (ink.textContent !== text) ink.replaceChildren(text)
  if (text.endsWith('\n')) ink.append(document.createElement('br'))
  return ink
}

export function reveal(editor) {
  const selection = getSelection()
  const range =
    document.activeElement === editor && selection.rangeCount ? selection.getRangeAt(0) : null
  for (const part of editor.querySelectorAll('.md')) {
    part.classList.toggle('active', !!range && range.intersectsNode(part))
  }
}
