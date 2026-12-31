import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../public/markdown.js';

test('renders headings, lists, code blocks and inline marks', () => {
  const md = [
    '# Title',
    '',
    'Text with **bold**, *soft* and `code`.',
    '',
    '- one',
    '- two',
    '',
    '1. first',
    '2. second',
    '',
    '```js',
    'const a = 1 < 2 && 3 > 2;',
    '```',
  ].join('\n');
  const html = renderMarkdown(md);
  assert.match(html, /<h1>Title<\/h1>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>soft<\/em>/);
  assert.match(html, /<code>code<\/code>/);
  assert.match(html, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.match(html, /<ol><li>first<\/li><li>second<\/li><\/ol>/);
  assert.match(html, /<pre><code>const a = 1 &lt; 2 &amp;&amp; 3 &gt; 2;<\/code><\/pre>/);
});

test('escapes HTML so a reply cannot add tags or scripts', () => {
  const html = renderMarkdown('<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\n# <b>hi</b>');
  assert.doesNotMatch(html, /<img|<script|<b>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /<h1>&lt;b&gt;hi&lt;\/b&gt;<\/h1>/);
});

test('keeps plain text readable with line breaks', () => {
  assert.equal(renderMarkdown('Hello\nworld'), '<p>Hello<br>world</p>');
  assert.equal(renderMarkdown(''), '');
});
