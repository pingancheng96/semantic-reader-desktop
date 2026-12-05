import test from 'node:test';
import assert from 'node:assert/strict';
import {renderNoteMarkdown,safeNoteLink} from '../dist/note-markdown.js';
test('note Markdown supports headings, emphasis, links and line breaks',()=>{
 const html=renderNoteMarkdown('# 标题\n\n**重点 _语气_**，~~划掉~~ 和 `word`\n下一行\n\n[词典](https://example.com/?a=1&b=2)');
 for(const part of ['<h1>标题</h1>','<strong>重点 <em>语气</em></strong>','<del>划掉</del>','<code>word</code>','<br>','href="https://example.com/?a=1&amp;b=2"'])assert.ok(html.includes(part),part);
});
test('lists, quotations, tables, code and task lists are rendered',()=>{
 const html=renderNoteMarkdown('- 一个\n- 另一个\n\n1. first\n2. second\n\n> 引用\n\n| 词 | 含义 |\n|---|---|\n| incensed | 愤怒的 |\n\n```js\nx < 2\n```\n\n- [x] 已掌握\n- [ ] 待复习');
 for(const part of ['<ul>','<ol>','<blockquote>','<table>','<td>愤怒的</td>','<pre><code class="language-js">','x &lt; 2','type="checkbox"','disabled'])assert.ok(html.includes(part),part);
});
test('raw HTML is displayed as text instead of being executed',()=>{
 const html=renderNoteMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<iframe src="https://example.com"></iframe>');
 assert.doesNotMatch(html,/<(?:script|img|iframe)\b/i);assert.ok(html.includes('&lt;script&gt;'));
});
test('active or local URL protocols never become clickable note links',()=>{
 for(const url of ['javascript:alert(1)','data:text/html,test','file:///etc/passwd','javascript%3Aalert(1)','https://user:password@example.com'])assert.equal(safeNoteLink(url),null);
 for(const markdown of ['[bad](javascript:alert%281%29)','[bad](jav&#x61;script:alert%281%29)','[bad](data:text/html,test)','[bad](file:///tmp/test)'])assert.doesNotMatch(renderNoteMarkdown(markdown),/<a\b/i);
 assert.equal(safeNoteLink('https://example.com/a'),'https://example.com/a');assert.equal(safeNoteLink('mailto:hello@example.com'),'mailto:hello@example.com');
});
test('images render safe remote URLs and owned attachments only',()=>{
 const html=renderNoteMarkdown('![示意图](https://example.com/image.png)');assert.match(html,/<img src="https:\/\/example.com\/image.png"/);assert.match(html,/referrerpolicy="no-referrer"/);
 const id='12345678-1234-1234-1234-123456789abc';assert.match(renderNoteMarkdown(`![本地](note-image:${id})`,{[id]:'data:image/png;base64,test'}),/<img/);assert.doesNotMatch(renderNoteMarkdown(`![本地](note-image:${id})`),/<img/);
 for(const url of ['javascript:alert(1)','file:///tmp/x','data:image/svg+xml,test','mailto:a@b.com'])assert.doesNotMatch(renderNoteMarkdown(`![bad](${url})`),/<img/);
});
