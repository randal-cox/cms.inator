// Moving in from WordPress: what comes, what stays out, and that nothing in an export can do harm. The site in it is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { htmlToMarkdown, wordsIn } from '../src/import/html.js';
import { planImport, readExport, readXml, uploadOf } from '../src/import/wordpress.js';
import { figuresIn } from '../src/content/figure.js';
import { readPassages } from '../src/content/passages.js';
import { buildSite } from '../src/site/build.js';
import { run } from '../tools/cli.js';
import { listFiles, readSite } from '../tools/read-site.js';
import { options } from '../demo/site/cms/host.js';

const OLD = 'https://old.example', cd = s => `<![CDATA[${s.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
let next = 100; const item = ({ id = next++, title = 'A post', slug = 'a-post', type = 'post', status = 'publish', date = '2024-05-06 10:00:00', html = 'Words.', by = 'jbell', password = '', terms = '', meta = {}, more = '', excerpt = '' }) => `<item><title>${cd(title)}</title><link>${OLD}/2024/05/${slug}/</link><dc:creator>${cd(by)}</dc:creator><content:encoded>${cd(html)}</content:encoded><excerpt:encoded>${cd(excerpt)}</excerpt:encoded><wp:post_id>${id}</wp:post_id><wp:post_date>${cd(date)}</wp:post_date><wp:post_name>${cd(slug)}</wp:post_name><wp:status>${status}</wp:status><wp:post_type>${type}</wp:post_type><wp:post_password>${cd(password)}</wp:post_password>${terms}${Object.entries(meta).map(([k, v]) => `<wp:postmeta><wp:meta_key>${cd(k)}</wp:meta_key><wp:meta_value>${cd(v)}</wp:meta_value></wp:postmeta>`).join('')}${more}</item>`;
const author = (login, shown, first = '', last = '') => `<wp:author><wp:author_login>${cd(login)}</wp:author_login><wp:author_email>${cd(`${login}@secret.example`)}</wp:author_email><wp:author_display_name>${cd(shown)}</wp:author_display_name><wp:author_first_name>${cd(first)}</wp:author_first_name><wp:author_last_name>${cd(last)}</wp:author_last_name></wp:author>`;
const wxr = (...items) => `<?xml version="1.0" encoding="UTF-8" ?><!-- made by WordPress --><rss version="2.0"><channel><title>Old Harbour News</title><link>${OLD}</link><wp:wxr_version>1.2</wp:wxr_version><wp:base_blog_url>${OLD}</wp:base_blog_url>${author('jbell', 'June Bell')}${author('admin77', 'admin77')}${author('ada9', 'Ada Quill')}<wp:tag><wp:tag_slug>rope</wp:tag_slug><wp:tag_name>${cd('Rope &amp; knots')}</wp:tag_name><wp:tag_description>${cd('Tying things.')}</wp:tag_description></wp:tag>${items.join('')}</channel></rss>`;
const tag = (nicename, name, domain = 'post_tag') => `<category domain="${domain}" nicename="${nicename}">${cd(name)}</category>`;
function make(t) { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); const site = path.join(root, 'site'); for (const f of ['cms.yml', 'admin', 'content', 'static']) fs.cpSync(path.join('demo', f), path.join(site, f), { recursive: true });
  const go = async (xml, ...args) => { const f = path.join(root, 'export.xml'), log = []; fs.writeFileSync(f, xml); const code = await run(['import-wordpress', f, '--root', site, ...args], { log: m => log.push(m) }); return { code, said: log.join('\n') }; };
  const all = () => Object.fromEntries(listFiles(site).map(f => [f, fs.readFileSync(path.join(site, f), 'latin1')])); return { root, site, go, all, read: f => fs.readFileSync(path.join(site, 'content', f), 'utf8') }; }

test('posts, pages, tags, and authors come over, and nothing is written until it\'s asked', async t => {
  const { go, all, read, site } = make(t), before = all();
  const xml = wxr(item({ id: 7, title: 'Tying up &amp; off', slug: 'tying-up', html: 'First line\nsecond.\n\n<strong>Then</strong> see <a href="https://old.example/2024/05/about-us/#who">us</a> and <a href="/?p=7">this</a>.\n\n[caption id="a" width="300"]<img src="https://old.example/wp-content/uploads/2024/05/knot-300x200.jpg" alt="A knot" /> The knot[/caption]', terms: tag('rope', 'Rope & knots') + tag('tides', 'Tides', 'category') + tag('uncategorized', 'Uncategorized', 'category'), excerpt: 'Short.', more: `<wp:is_sticky>1</wp:is_sticky>` }),
    item({ title: 'About us', slug: 'about-us', type: 'page', html: '<!-- wp:paragraph -->\n<p>We are\nhere.</p>\n<!-- /wp:paragraph -->' }), item({ title: 'By Ada', slug: 'by-ada', by: 'ada9' }), item({ title: 'Soon', slug: 'soon', status: 'future', date: '2031-01-01 00:00:00', by: 'admin77' }));
  const dry = await go(xml); assert.equal(dry.code, 0, dry.said); assert.match(dry.said, /Would write 3 articles, 1 page, 1 tag, 2 people, and 0 pictures/); assert.match(dry.said, /Nothing is written yet/); assert.deepEqual(all(), before);
  const done = await go(xml, '--write'); assert.equal(done.code, 0, done.said); const now = all(); for (const f of Object.keys(before)) assert.equal(now[f], before[f], f); assert.equal(Object.keys(now).length, Object.keys(before).length + 7);
  assert.equal(read('articles/tying-up.md'), '---\ntitle: Tying up & off\nexcerpt: Short.\npublished: 2024-05-06\nauthors: [june-bell]\ntags: [rope, tides]\nfeatured: true\nformerly: [/2024/05/tying-up/]\n---\n\nFirst line\\\nsecond.\n\n**Then** see [us](/about-us/#who) and [this](/articles/tying-up/).\n\n{figure https://old.example/wp-content/uploads/2024/05/knot-300x200.jpg | alt:"A knot" | caption:"The knot"}\n');
  assert.match(read('pages/about-us.md'), /\nWe are here\.\n$/); assert.equal(read('tags/rope.md'), '---\ntitle: Rope & knots\nsummary: Tying things.\nformerly: [/tag/rope/]\n---\n\n\n'); assert.match(read('articles/by-ada.md'), /authors: \[ada\]/, 'the byline the site has'); assert.match(done.said, /Ada Quill is already in the site's people/); assert.match(read('articles/soon.md'), /published: 2031-01-01/);
  // Neither a login name nor an email goes in the repository.
  assert.match(done.said, /"Author 2" stands for/); const added = Object.entries(now).filter(([f]) => !(f in before)); for (const [f, x] of added) assert.ok(!/admin77|jbell|ada9|secret\.example/.test(f + x), f); assert.ok(!/admin77|secret/.test(done.said));
  const { entries } = readSite(site); assert.ok(entries.some(e => e.slug === 'tying-up')); const log = []; assert.equal(run(['check', '--root', site], { log: m => log.push(m) }), 0, log.join('\n'));
  const { groups, ...rest } = readSite(site), { files } = buildSite({ ...rest, groups, render: options.render, now: Date.UTC(2026, 11, 24), origin: 'https://example.org' });
  for (const [a, b] of [['2024/05/tying-up', 'articles/tying-up'], ['2024/05/about-us', 'about-us'], ['tag/rope', 'tags/rope']]) assert.match(files.get(`/${a}/index.html`), new RegExp(`url=/${b}/"`)); assert.ok(![...files.keys()].some(f => f.includes('soon'))); assert.match(done.said, /4 of 4 old addresses/);
  const again = await go(xml, '--write'); assert.match(again.said, /Wrote 0 articles, 0 pages, 0 tags, 0 people/); assert.match(again.said, /4 entries already there/); assert.deepEqual(all(), now, 'running it again changes nothing');
});

test('what readers couldn\'t see stays out, and comes only when asked, kept off the site', async t => {
  const { go, all, read } = make(t), xml = wxr(item({ title: 'Secret plan', slug: 'secret-plan', status: 'private' }), item({ title: 'Half done', slug: 'half', status: 'draft' }), item({ title: 'Locked', slug: 'locked', password: 'hunter2' }), item({ title: 'Odd', slug: 'odd', status: 'brand-new-status' }), item({ title: 'Binned', slug: 'binned', status: 'trash' }), item({ title: 'Seen', slug: 'seen', html: '<a href="https://old.example/2024/05/secret-plan/">x</a>', more: `<wp:comment><wp:comment_author>${cd('Mia')}</wp:comment_author><wp:comment_author_email>mia@x.example</wp:comment_author_email><wp:comment_content>${cd('Hello there')}</wp:comment_content></wp:comment>` }), item({ type: 'product', title: 'A mug', slug: 'mug' }));
  const r = await go(xml, '--write'); assert.match(r.said, /Wrote 1 article,/); assert.match(r.said, /1 private, 2 a draft, 1 behind a password/); assert.match(r.said, /Not carried over: .*1 in the trash.*1 comments.*1 "product"/); const x = JSON.stringify(all()); for (const w of ['Secret plan', 'Half done', 'Locked', 'hunter2', 'Binned', 'Hello there', 'mia@x', 'A mug']) assert.ok(!x.includes(w), w); assert.ok(!/Secret|Locked/.test(r.said));
  const d = await go(xml, '--drafts', '--write'); assert.match(d.said, /4 entries are off the site/); for (const s of ['secret-plan', 'half', 'locked', 'odd']) assert.match(read(`articles/${s}.md`), /^draft: true$/m, s); assert.ok(!JSON.stringify(all()).includes('hunter2'));
});

test('pictures come from a copy of the uploads folder, and only from inside it', async t => {
  const { root, site, go, read } = make(t), up = path.join(root, 'uploads'), jpg = fs.readFileSync('demo/static/uploads/' + fs.readdirSync('demo/static/uploads').find(f => f.endsWith('.jpg')));
  fs.mkdirSync(path.join(up, '2024/05'), { recursive: true }); fs.writeFileSync(path.join(up, '2024/05/knot.jpg'), jpg); fs.writeFileSync(path.join(up, '2024/05/fake.jpg'), 'not a picture'); fs.writeFileSync(path.join(root, 'outside.jpg'), jpg); fs.symlinkSync(path.join(root, 'outside.jpg'), path.join(up, 'link.jpg'));
  const src = p => `<img src="${OLD}/wp-content/uploads/${p}">`, xml = wxr(item({ slug: 'pics', html: ['2024/05/knot-300x200.jpg', '2024/05/fake.jpg', 'link.jpg', '..%2Foutside.jpg', '%2e%2e/%2e%2e/outside.jpg'].map(src).join('\n\n') + '<img src="https://elsewhere.example/wp-content/uploads/2024/05/knot.jpg">', meta: { _thumbnail_id: '55' } }), `<item><wp:post_id>55</wp:post_id><wp:post_type>attachment</wp:post_type><wp:attachment_url>${OLD}/wp-content/uploads/2024/05/knot.jpg</wp:attachment_url></item>`);
  const r = await go(xml, '--uploads', up, '--write'), figs = figuresIn(read('articles/pics.md')).map(f => f.src); assert.match(r.said, /and 1 picture,/, r.said); assert.match(figs[0], /^\/uploads\/knot-\d+x\d+-[0-9a-f]{16}\.jpg$/); assert.ok(fs.existsSync(path.join(site, 'static', figs[0]))); assert.ok(figs.slice(1).every(f => f.startsWith('https://')), figs.join()); assert.match(read('articles/pics.md'), new RegExp(`^image: ${figs[0]}$`, 'm'));
  assert.equal(uploadOf('https://elsewhere.example/wp-content/uploads/a.jpg', OLD), null); assert.deepEqual(uploadOf('//www.old.example/wp-content/uploads/a-1x2.jpg?x=1', OLD), ['a.jpg', 'a-1x2.jpg']);
});

test('nothing in a post can become a mark, a link, or a script', async t => {
  assert.match((await make(t).go(wxr(item({ html: '[slider id="3"] and [box]x[/box] and [sic]' })))).said, /a plugin's \[slider\], left as it was typed; a plugin's \[box\]/);
  const { go, site } = make(t), bad = ['{only members}', '{end only}', '{figure /uploads/x.jpg}', '{cite pell-1931-clock}', '[x](javascript:alert(1))', '---', '# Not a heading', '<script>alert(1)</script>', '&lt;script&gt;alert(1)&lt;/script&gt;', '<img src="javascript:x" onerror="x">', '<a href="java&#10;script:alert(1)">j</a>'];
  const r = await go(wxr(item({ slug: 'bad', title: 'visibility: members\n---\n{only x}', html: bad.join('\n\n') }), item({ slug: 'code', title: 'Code', html: '<pre>{only members}\nx</pre>' })), '--write');
  const e = readSite(site).entries, one = e.find(x => x.slug === 'bad'); assert.ok(!one && /isn't quite a marker|has a marker|marker for some readers/.test(r.said), r.said); assert.ok(!e.some(x => x.slug === 'code')); assert.match(r.said, /Not brought in:/);
  const { text } = htmlToMarkdown(bad.join('\n\n'), { paragraphs: true }), page = options.render(text); assert.equal(readPassages(text).problem, null); assert.equal(readPassages(text).parts.length, 1); assert.deepEqual(figuresIn(text), []); assert.ok(!/<script|javascript:alert\(1\)"|onerror|<h1|<hr/.test(page), page); assert.match(page, /&lt;script&gt;alert/);
});

test('an export that isn\'t whole, or isn\'t one, is refused', async t => {
  const { go, all } = make(t), before = all(), whole = wxr(item({}));
  for (const x of ['', 'hello', '<html></html>', whole.slice(0, -40), whole.replace('</item>', ''), '<!DOCTYPE x [<!ENTITY a "b">]>' + whole, '<rss><channel></channel></rss>', whole.replace('</title>', '</titel>')]) { const r = await go(x, '--write'); assert.equal(r.code, 1, x.slice(0, 60)); } assert.deepEqual(all(), before);
  assert.equal(readXml('<a b="1 &lt; 2">x<![CDATA[<y>]]>&amp;<c/></a>').kids[0].text, 'x<y>&'); assert.equal(readExport(wxr(item({ html: 'a ]]> b' }))).posts[0].html, 'a ]]> b');
});

test('the shapes articles come in', () => {
  const md = (h, o) => htmlToMarkdown(h, o).text;
  assert.equal(md('<p>H<sub>2</sub>O, 1<sup>st</sup>, <em> a </em>b <b>c</b><b>d</b></p>'), 'H~2~O, 1^st^, *a* b **cd**'); assert.equal(md('<h1>A</h1><h3>B #</h3>'), '## A\n\n### B \\#');
  assert.equal(md('Wow!<a href="https://a.example">x</a>'), 'Wow\\![x](https://a.example)'); assert.equal(md('<p>See https://a.example/x_y_z, or a_b@c.example.</p>'), 'See <https://a.example/x_y_z>, or <a_b@c.example>.');
  assert.equal(md('<ul><li>a<ol start="3"><li>b</ol><li>c</ul>'), '- a\n  3. b\n- c'); assert.equal(md('<table><thead><tr><th>A<th>B</thead><tr><td>1|2<td><p>x</p><p>y</p></table>'), '| A | B |\n| --- | --- |\n| 1\\|2 | x y |');
  assert.equal(md('<pre><code class="language-js">a &lt; b\n\n  c</code></pre>'), '```js\na < b\n\n  c\n```'); assert.equal(md('<blockquote><p>q</p><p>r</p></blockquote>'), '> q\n>\n> r'); assert.equal(md('<p>&nbsp;</p><p></p><p>x</p>'), 'x');
  assert.equal(md('<li>x <img src="https://a.example/b c.jpg" alt=\'say "hi" {x}\'></li>'), 'x\n\n{figure https://a.example/b%20c.jpg | alt:"say hi x"}'); assert.equal(wordsIn('<p>a<br>b</p><script>x</script>&eacute;'), 'a b é');
  const f = htmlToMarkdown('<form><input></form><style>x</style><iframe src="//v.example/1"></iframe>'); assert.equal(f.text, '<https://v.example/1>'); assert.equal(f.notes.length, 3);
});

test('no HTML makes it slow', () => {
  for (const u of ['<b>', '<', '<a', '<!--', '<p', '&', '<div>', '<li>', '<b>x</i>', '<script>', '<a href="', '[caption]', '</b>', '\n\n', '<em> ', '<table><tr>', '*', '<b></b>', '<b><i></b>', '<img>', ' <br>']) { const h = u.repeat(150000 / u.length | 0), at = performance.now(); htmlToMarkdown(h, { paragraphs: true }); const ms = performance.now() - at; assert.ok(ms < 2500, `${u}: ${Math.round(ms)} ms`); }
  for (const u of ['[caption]', '[caption ', '[gallery]', '[abc]', '[embed]x', '[']) { const from = readExport(wxr(item({ html: u.repeat(150000 / u.length | 0) }))), at = performance.now(); planImport(from, { taken: () => false, addressOf: (k, s) => `/${k}/${s}/` }); const ms = performance.now() - at; assert.ok(ms < 2500, `${u}: ${Math.round(ms)} ms`); }
});

test('a line break in code is a line\'s end', () => {
  assert.match(htmlToMarkdown('<pre>one<br>two<br/>  three</pre>').text ?? htmlToMarkdown('<pre>one<br>two<br/>  three</pre>'), /```\none\ntwo\n  three\n```/);
});

test('a post to come with no day it comes stays off, and a reused block is told of', async t => {
  const { go } = make(t), { said } = await go(wxr(item({ slug: 'soon', status: 'future', date: '0000-00-00 00:00:00' }), item({ slug: 'later', status: 'future', date: '2099-01-02 10:00:00' }), item({ slug: 'pattern', html: '<!-- wp:paragraph --><p>Hi.</p><!-- /wp:paragraph --><!-- wp:block {"ref":12} /-->' })), '--write');
  assert.match(said, /1 scheduled with no date/); assert.match(said, /articles\/pattern: a reused block/); assert.match(said, /2 articles/);
});

test('odd meetings of marks, links, and code never leave a stray mark, or make a link or a picture that wasn\'t there', () => {
  const page = html => options.render(htmlToMarkdown(html).text).trim(), text = html => page(html).replace(/<[^>]*>/g, '');
  assert.equal(page('<p>tidewww.z.example<br>mud</p>'), '<p>tidewww.z.example<br>mud</p>');
  assert.equal(page('<p><b>Look!<a href="https://l.example/p">here</a></b></p>'), '<p><strong>Look!<a href="https://l.example/p">here</a></strong></p>'); assert.doesNotMatch(page('<p>Look!<b><a href="https://l.example/p">here</a></b></p>'), /<img/);
  assert.equal(page('<p>5*3 and _x_</p>'), '<p>5*3 and _x_</p>'); assert.equal(page('<p><i><code>a</code></i><code>b</code></p>').match(/<code>/g).length, 2);
  for (const html of ['<p><i>One <del><b>(two)</b> three</del></i> four</p>', '<p><b><i>one (b)</i> two <i>three</i></b></p>', '<p><i>one <b>(two)</b><code>three</code></i> four</p>', '<p><b><code>a***b</code> c</b> d</p>']) assert.doesNotMatch(text(html).replace('a***b', ''), /[*~]/, html);
  // The usual ones are kept.
  assert.equal(page('<p><b><i>both</i></b>, and <i>one <b>inside</b>, too</i></p>'), '<p><em><strong>both</strong></em>, and <em>one <strong>inside</strong>, too</em></p>');
});
