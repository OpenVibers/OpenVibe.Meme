'use strict';
/**
 * The site is wired to openvibe-sdk's analytics.forService (the SDK tests the collector itself): off in a drill,
 * mounted before the routes with this app's router prefixes, and flushed by the last step of the process stop.
 */
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const { boot, check, done } = require('./helpers/boot');
const { createLifecycle } = require('../server');

(async () => {
    const batches = [];
    const order = [];
    const ingest = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => { order.push('analytics'); batches.push({ auth: req.headers.authorization, body: JSON.parse(body) }); res.writeHead(202).end(); });
    });
    await new Promise((r) => ingest.listen(0, '127.0.0.1', r));
    process.env.ANALYTICS_INGEST_URL = `http://127.0.0.1:${ingest.address().port}/api/v1/analytics/ingest`;
    process.env.ANALYTICS_VISITOR_KEY = crypto.randomBytes(32).toString('base64url');

    await check('a restore drill counts nothing, even with the ingest set', async () => {
        const t = await boot();
        assert.strictEqual(t.ctx.traffic, null);
        await t.close();
    });

    const t = await boot({ env: { MEME_DRILL: null } });
    await check('requests are labelled with their router prefix and sent by the last stop step', async () => {
        assert.strictEqual(typeof t.ctx.traffic, 'function');
        await t.get('/api/v1/memes/no-such-meme');
        await t.get('/auth/me');
        let code = null;
        await createLifecycle({ server: null, ctx: t.ctx, exit: (c) => { code = c; }, signals: false, extra: [() => { order.push('subscriptions'); }] }).stop();
        assert.strictEqual(code, 0);
        assert.deepStrictEqual(order, ['subscriptions', 'analytics']);
        assert.match(batches[0].auth, /^Bearer \S+$/);
        assert.strictEqual(t.network.tokenRequests.filter((r) => r.scope === 'network.analytics.ingest').length, 1);
        const events = batches[0].body.events;
        assert.deepStrictEqual(events.map((e) => [e.site, e.route, e.status]), [
            ['openvibe.meme', '/api/v1/memes/:slug', 404],
            ['openvibe.meme', '/auth/me', 200],
        ]);
    });
    await t.network.close();
    await t.upstreams.close();
    await t.ai.close();
    ingest.close();
    done();
})();
