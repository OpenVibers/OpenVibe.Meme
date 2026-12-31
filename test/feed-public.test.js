'use strict';
/**
 * The site's own feed list (plan §10c feed coverage v2): GET /api/v1/feed/public serves the newest
 * public internet memes through openvibe-shared/feed-source, so Network's one reader picks Meme up
 * with no change there. Unlisted entries never appear; the list is public, ETag-cached.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');

(async () => {
    const t = await boot();
    try {
        const now = new Date().toISOString();
        const mk = (slug, title, visibility, first) => t.ctx.entries.createCandidate({
            slug, title, kind: 'joke', scope: 'internet', summary: 'A test entry.', status: 'classic', first_seen_at: first, last_seen_at: now, visibility,
            citations: [{ role: 'origin', source_service: 'chat', source_type: 'chat_message', source_id: '421337', chat_message_id: 1, quote_text: 'a repeated phrase here', url: `${t.upstreams.url}/`, observed_at: now }],
        });
        const { entry } = await mk('feed-meme', 'Feed Meme', 'public', new Date(Date.now() - 3 * 86_400_000).toISOString());
        await mk('feed-unlisted', 'Unlisted Meme', 'unlisted', new Date(Date.now() - 2 * 86_400_000).toISOString());

        await check('feed/public: newest public internet meme listed anonymously; unlisted absent; ETag answers 304', async () => {
            const r = await t.get('/api/v1/feed/public');
            assert.strictEqual(r.status, 200, r.text.slice(0, 300));
            assert.strictEqual(r.headers.get('access-control-allow-origin'), '*');
            const body = r.json();
            assert.strictEqual(body.site, 'meme');
            assert.strictEqual(body.items.length, 1, JSON.stringify(body.items.map((i) => i.id)));
            const [item] = body.items;
            assert.strictEqual(item.id, 'feed-meme');
            assert.strictEqual(item.view_ref, `meme:entry:${entry.id}`, 'the public feed names the same immutable entry as its page');
            assert.strictEqual(item.type, 'meme');
            assert.strictEqual(item.kind, 'meme');
            assert.strictEqual(item.title, 'Feed Meme');
            assert.strictEqual(item.url, 'https://openvibe.meme/m/feed-meme');
            assert.ok(Number.isFinite(Date.parse(item.at)), item.at);
            assert.ok(!r.text.includes('Unlisted Meme'), 'unlisted entries are not feed items');

            const etag = r.headers.get('etag');
            assert.ok(etag, 'an ETag rides the list (Network re-reads it every pass)');
            const again = await t.get('/api/v1/feed/public', { headers: { 'if-none-match': etag } });
            assert.strictEqual(again.status, 304);
        });
    } finally {
        await t.close();
    }
    done();
})();
