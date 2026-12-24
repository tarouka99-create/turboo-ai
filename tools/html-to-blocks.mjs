/**
 * Convert the printable HTML guide into the simple block markup that
 * tools/PdfGuide.java renders into PDF pages.
 *
 * Output grammar (one record per line, `;;` = cell separator, `||` = row):
 *   COVER|title|subtitle|badge|meta1;meta2;meta3
 *   H1|text
 *   H2|text
 *   P|text
 *   B|text            bullet
 *   N|text            numbered item
 *   CALLOUT|note|title|text
 *   CODE|one line     (repeated per line)
 *   TABLE|h1;;h2||r1c1;;r1c2||...
 *   FOOT|text
 *   PAGEBREAK
 */
import fs from 'node:fs';
import path from 'node:path';

const SRC = process.argv[2] || path.join(import.meta.dirname, '..', 'docs', 'turboo-ai-guide.html');
const OUT = process.argv[3] || path.join(import.meta.dirname, '..', 'docs', 'guide-blocks.txt');

const html = fs.readFileSync(SRC, 'utf8');
const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'));
const VOID = new Set(['meta', 'br', 'link', 'img', 'hr', 'input']);

// ---------- tiny DOM ----------
function parse(src) {
  const root = { tag: '#root', attrs: '', children: [] };
  const stack = [root];
  const re = /<\/?([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    const [raw, name, attrs, text] = m;
    if (text !== undefined) {
      stack.at(-1).children.push({ tag: '#text', text });
      continue;
    }
    const closing = raw.startsWith('</');
    const tag = name.toLowerCase();
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) { stack.length = i; break; }
      }
      continue;
    }
    const node = { tag, attrs: attrs || '', children: [] };
    stack.at(-1).children.push(node);
    if (!VOID.has(tag) && !raw.endsWith('/>')) stack.push(node);
  }
  return root;
}

const collapse = (s) => s.replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ').trim();

function text(node) {
  if (node.tag === '#text') return node.text;
  if (node.tag === 'br') return ' ';
  return node.children.map(text).join('');
}

function cls(node) {
  const m = /class="([^"]*)"/.exec(node.attrs || '');
  return m ? m[1] : '';
}

function find(node, pred, out = []) {
  for (const c of node.children || []) {
    if (c.tag && pred(c)) out.push(c);
    if (c.children) find(c, pred, out);
  }
  return out;
}

const clean = (s) => collapse(s).replace(/;;/g, '؛؛').replace(/\|\|/g, '∥');

// ---------- walk ----------
const out = [];
const doc = parse(body);

// Walk the tree: `section` and plain `div` are containers; a div that carries a
// callout/code/footer class is a leaf block.
function walk(node) {
  const c = cls(node);

  if (node.tag === 'section' && c.includes('cover')) {
    const h1 = find(node, (n) => n.tag === 'h1')[0];
    const sub = find(node, (n) => cls(n) === 'sub')[0];
    const badge = find(node, (n) => cls(n) === 'badge')[0];
    const metas = find(node, (n) => n.tag === 'div')
      .filter((d) => d.children.every((x) => x.tag === '#text'))
      .map((d) => clean(text(d)))
      .filter(Boolean);
    out.push(['COVER', clean(text(h1 || {})), clean(text(sub || {})), clean(text(badge || {})), metas.join(';')].join('|'));
    return;
  }

  if (node.tag === 'section' && c.includes('toc')) {
    const items = find(node, (n) => n.tag === 'li').map((li) => {
      const spans = li.children.filter((x) => x.tag === 'span');
      const num = spans[0] ? clean(text(spans[0])) : '';
      const label = spans[1] ? clean(text(spans[1])) : clean(text(li));
      return label ? num + '  ' + label : '';
    }).filter(Boolean);
    out.push('TOC|' + items.join(';;'));
    return;
  }

  if (node.tag === 'section') {
    if (c.includes('part')) out.push('PAGEBREAK');
    for (const child of node.children) walk(child);
    return;
  }

  if (node.tag === 'div' && !['flow', 'note', 'warn', 'tip', 'foot'].includes(c)) {
    for (const child of node.children) walk(child);
    return;
  }

  emit(node);
}

for (const node of doc.children) walk(node);

function emit(node) {
  if (!node.tag) return;
  const t = clean(text(node));

  switch (node.tag) {
    case 'h2': {
      const num = find(node, (n) => cls(n) === 'n')[0];
      const n = num ? clean(text(num)) : '';
      const title = clean(text(node)).replace(n, '').trim();
      out.push('H1|' + (n ? n + '  ' : '') + title);
      return;
    }
    case 'h3': out.push('H2|' + t); return;
    case 'h4': out.push('H2|' + t); return;
    case 'p': if (t) out.push('P|' + t); return;
    case 'pre':
    case 'div': {
      const c = cls(node);
      if (c === 'flow' || node.tag === 'pre') {
        for (const line of text(node).split('\n').map((s) => s.replace(/\s+$/, '')).filter((s, i, a) => s.trim() || a[i - 1]?.trim())) {
          out.push('CODE|' + line.replace(/\|/g, '∣'));
        }
        return;
      }
      if (c === 'note' || c === 'warn' || c === 'tip') {
        const b = find(node, (n) => n.tag === 'b')[0];
        const title = b ? clean(text(b)) : '';
        const rest = clean(text(node)).replace(title, '').trim();
        out.push('CALLOUT|' + c + '|' + title + '|' + rest);
        return;
      }
      if (c === 'foot') { out.push('FOOT|' + t); return; }
      for (const child of node.children) emit(child);
      return;
    }
    case 'ul':
    case 'ol': {
      let i = 0;
      for (const li of node.children.filter((x) => x.tag === 'li')) {
        i++;
        const item = clean(text(li));
        if (item) out.push((node.tag === 'ol' ? 'N|' + i + '. ' : 'B|') + item);
      }
      return;
    }
    case 'table': {
      const rows = find(node, (n) => n.tag === 'tr').map((tr) => {
        const cells = tr.children.filter((c) => c.tag === 'td' || c.tag === 'th');
        return cells.map((c) => clean(text(c))).join(';;');
      }).filter(Boolean);
      if (rows.length) out.push('TABLE|' + rows.join('||'));
      return;
    }
    case 'section': for (const child of node.children) emit(child); return;
    default:
      for (const child of node.children || []) emit(child);
  }
}

// `emit` is used before its declaration for hoisting; functions are hoisted.
fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');

const counts = {};
for (const l of out) { const k = l.split('|')[0]; counts[k] = (counts[k] || 0) + 1; }
console.log('blocks →', OUT);
console.log('records:', out.length, counts);
