// Small Markdown renderer for chat replies.
// It escapes all HTML first, so replies can never add tags or scripts.
// It supports headings, lists, code blocks, inline code, bold and italic.

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inline(escaped) {
  const codes = [];
  let s = escaped.replace(/`([^`\n]+)`/g, (_, code) => {
    codes.push(`<code>${code}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

const UL = /^\s*[-*+]\s+/;
const OL = /^\s*\d+[.)]\s+/;
const FENCE = /^\s*```/;
const HEAD = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

export function renderMarkdown(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  let i = 0;

  const flush = () => {
    if (para.length) {
      out.push(`<p>${para.join('<br>')}</p>`);
      para = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    if (FENCE.test(line)) {
      flush();
      const code = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1;
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    const head = line.match(HEAD);
    if (head) {
      flush();
      const n = head[1].length;
      out.push(`<h${n}>${inline(escapeHtml(head[2]))}</h${n}>`);
      i += 1;
      continue;
    }

    if (/^\s*$/.test(line)) {
      flush();
      i += 1;
      continue;
    }

    if (UL.test(line) || OL.test(line)) {
      flush();
      const ordered = OL.test(line);
      const re = ordered ? OL : UL;
      const items = [];
      while (i < lines.length && re.test(lines[i])) {
        const item = lines[i].replace(re, '');
        items.push(`<li>${inline(escapeHtml(item))}</li>`);
        i += 1;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.join('')}</${tag}>`);
      continue;
    }

    para.push(inline(escapeHtml(line)));
    i += 1;
  }

  flush();
  return out.join('\n');
}
