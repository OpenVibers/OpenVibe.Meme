'use strict';
// RSS, Atom and JSON Feed for the newest public entries (seo.feedXml), ETag and 304, head links, llms Feeds line and command line.
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');

const assertAtomRfc4287 = (xml, name, url) => {
    assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/, 'Atom root');
    assert.ok(xml.includes(`<author><name>${name}</name><uri>${url}</uri></author>`), 'feed-level author');
    assert.match(xml, /<updated>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z<\/updated>/, 'feed updated');
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
    assert.ok(entries.length > 0, 'Atom entries');
    for (const e of entries) {
        assert.match(e, /<id>[^<]+<\/id>/, 'entry id');
        assert.match(e, /<title>[^<]+<\/title>/, 'entry title');
        assert.match(e, /<link href="https?:\/\/[^"]+"\/>/, 'entry link');
        assert.match(e, /<updated>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z<\/updated>/, 'entry updated');
    }
};

(async () => {
    const t = await boot();
    const now = new Date().toISOString();
    const mk = (slug, title, visibility, scope = 'internet') => t.ctx.entries.createCandidate({
        slug, title, kind: 'meme', scope, summary: `${title} summary`, status: 'rising',
        first_seen_at: visibility === 'public' ? (slug === 'public-two' ? '2020-06-01T00:00:00Z' : now) : '2020-01-01T00:00:00Z', last_seen_at: now, visibility,
        citations: [{ role: 'origin', source_service: 'web', source_type: 'wikipedia', source_id: `feed-${slug}`, quote_text: `origin ${slug}`, url: 'https://en.wikipedia.org/wiki/Internet_meme', observed_at: now }],
    });
    await mk('public-one', 'Public One', 'public');
    await mk('public-two', 'Public Two', 'public');
    await mk('hidden-one', 'Hidden One', 'hidden');
    await mk('unlisted-one', 'Unlisted One', 'unlisted');
    await mk('openvibe-one', 'OpenVibe Catchphrase', 'public', 'openvibe');
    try {
        await check('feed.xml: RSS of public entries only, newest first, public cache and ETag', async () => {
            const r = await t.get('/feed.xml');
            assert.strictEqual(r.status, 200, r.text);
            assert.match(r.headers.get('content-type'), /^application\/rss\+xml/);
            assert.strictEqual(r.headers.get('cache-control'), 'public, max-age=300');
            assert.ok(r.headers.get('etag'), 'ETag');
            assert.ok(r.text.includes('<rss version="2.0"'));
            assert.ok(r.text.includes('Public One') && r.text.includes('Public Two'));
            assert.ok(r.text.includes('https://openvibe.meme/m/public-one'));
            assert.ok(r.text.indexOf('Public One') < r.text.indexOf('Public Two'), 'newest first');
            for (const gone of ['Hidden One', 'Unlisted One', 'OpenVibe Catchphrase', 'hidden-one', 'unlisted-one', 'openvibe-one']) assert.ok(!r.text.includes(gone), `${gone} stays out of the feed`);
        });
        await check('feed.atom: Atom self link and ETag 304', async () => {
            const r = await t.get('/feed.atom');
            assert.strictEqual(r.status, 200, r.text);
            assert.match(r.headers.get('content-type'), /^application\/atom\+xml/);
            assert.ok(r.text.includes('<feed xmlns="http://www.w3.org/2005/Atom"'));
            assert.ok(r.text.includes('href="https://openvibe.meme/feed.atom"'));
            assert.ok(r.text.includes('Public One') && !r.text.includes('Hidden One'));
            const etag = r.headers.get('etag');
            const cached = await t.get('/feed.atom', { headers: { 'If-None-Match': etag } });
            assert.strictEqual(cached.status, 304);
            assert.strictEqual(cached.text, '');
            const stale = await t.get('/feed.atom', { headers: { 'If-None-Match': '"stale"' } });
            assert.strictEqual(stale.status, 200);
        });
        await check('feed.json: JSON Feed 1.1 of public entries only, ETag 304 and same order', async () => {
            const r = await t.get('/feed.json');
            assert.strictEqual(r.status, 200, r.text);
            assert.match(r.headers.get('content-type'), /^application\/feed\+json/);
            assert.strictEqual(r.headers.get('cache-control'), 'public, max-age=300');
            assert.ok(r.headers.get('etag'), 'ETag');
            const body = JSON.parse(r.text);
            assert.strictEqual(body.version, 'https://jsonfeed.org/version/1.1');
            assert.strictEqual(body.title, 'OpenVibe.Meme: newest public memes');
            assert.strictEqual(body.feed_url, 'https://openvibe.meme/feed.json');
            assert.strictEqual(body.home_page_url, 'https://openvibe.meme/browse?scope=internet');
            assert.deepStrictEqual(body.items.map((it) => it.title), ['Public One', 'Public Two']);
            assert.deepStrictEqual(body.items.map((it) => it.url), ['https://openvibe.meme/m/public-one', 'https://openvibe.meme/m/public-two']);
            for (const gone of ['Hidden One', 'Unlisted One', 'OpenVibe Catchphrase', 'hidden-one', 'unlisted-one', 'openvibe-one']) assert.ok(!r.text.includes(gone), `${gone} stays out of the JSON feed`);
            const cached = await t.get('/feed.json', { headers: { 'If-None-Match': r.headers.get('etag') } });
            assert.strictEqual(cached.status, 304);
            assert.strictEqual(cached.text, '');
        });
        await check('head links (feedLinkTags) and llms.txt Feeds line and command line', async () => {
            const home = await t.get('/');
            assert.strictEqual(home.status, 200);
            assert.ok(home.text.includes('type="application/rss+xml"') && home.text.includes('href="/feed.xml"'));
            assert.ok(home.text.includes('type="application/atom+xml"') && home.text.includes('href="/feed.atom"'));
            assert.ok(home.text.includes('type="application/feed+json"') && home.text.includes('href="/feed.json"'));
            const llms = await t.get('/llms.txt');
            assert.ok(llms.text.includes('https://openvibe.meme/feed.xml'));
            assert.ok(llms.text.includes('https://openvibe.meme/feed.atom'));
            assert.ok(llms.text.includes('https://openvibe.meme/feed.json'), 'llms.txt lists the JSON Feed');
            assert.ok(/Feeds/.test(llms.text));
            assert.ok(llms.text.includes('## Command line'), 'llms.txt has a Command line section');
            assert.ok(llms.text.includes(`curl -fsS "https://openvibe.meme/api/v1/memes?scope=internet&limit=5" | jq '.entries | map({slug, title})'`));
            assert.ok(llms.text.includes(`curl -fsS "https://openvibe.meme/browse.md" | head -20`), 'the recipe uses the verified Markdown twin');
            assert.ok(llms.text.indexOf('## Command line') < llms.text.indexOf('## Optional'), 'command line comes before Optional');
            // Cold and warm: after a public HTML /browse response (cached with Cookie variation only), /browse.md is Markdown.
            const html = await t.get('/browse');
            assert.strictEqual(html.status, 200);
            assert.match(html.headers.get('content-type') || '', /^text\/html/);
            for (let i = 0; i < 2; i++) {
                const md = await t.get('/browse.md');
                assert.strictEqual(md.status, 200);
                assert.match(md.headers.get('content-type') || '', /^text\/markdown/);
                assert.ok(md.text.startsWith('---\n') && md.text.includes('# Explore memes'), 'browse.md serves Markdown before and after warm HTML');
            }
        });
        await check('Atom output is valid RFC 4287 with a feed-level author and entry updates', async () => {
            const r = await t.get('/feed.atom');
            assert.strictEqual(r.status, 200, r.text);
            assertAtomRfc4287(r.text, 'OpenVibe.Meme', 'https://openvibe.meme/');
            const again = await t.get('/feed.atom');
            assert.strictEqual(r.text, again.text, 'Atom is stable between calls');
        });
    } finally { await t.close(); }
    done();
})();
