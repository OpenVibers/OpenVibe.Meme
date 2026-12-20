'use strict';
/**
 * Server request analytics wiring (plan-analytics-1219 P1, Meme): with ANALYTICS_INGEST_URL unset the
 * collector builder returns null and nothing is mounted (the IndexNow pattern); configured, requests are counted
 * with the service token scoped network.analytics.ingest, visitors are salted hashes (never a raw address) and
 * no account is named; a half-configured env (ingest without a visitor key) stays off instead of throwing at boot.
 */
const assert = require('assert');
const http = require('http');
const express = require('express');
const { createAnalyticsCollector } = require('../server/analytics');

const VISITOR_KEY = Buffer.alloc(32, 23).toString('base64url');
const ACCESS_TOKEN = ['svc', 'tok', 'en-1'].join('-');
const CONFIG = { oauth: { clientId: 'meme', clientSecret: 'shh' }, networkInternalUrl: 'http://network.test', baseUrl: 'https://openvibe.meme' };
const silent = { warn() {}, log() {}, error() {} };

function fakeFetch(calls) {
    return async (url, init = {}) => {
        const u = String(url);
        if (u.includes('/oauth/token')) {
            calls.tokens.push({ url: u, body: String(init.body || '') });
            return new Response(JSON.stringify({ access_token: ACCESS_TOKEN, expires_in: 300 }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        calls.ingest.push({
            url: u,
            auth: init.headers && typeof init.headers.get === 'function' ? init.headers.get('authorization') : (init.headers || {}).authorization,
            body: JSON.parse(String(init.body || '{}')),
        });
        return new Response(null, { status: 202 });
    };
}

function builder(over = {}) {
    return createAnalyticsCollector({ config: CONFIG, log: silent, ...over });
}

async function get(port, path) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path }, (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
        }).on('error', reject);
    });
}

(async () => {
    const saved = { url: process.env.ANALYTICS_INGEST_URL, key: process.env.ANALYTICS_VISITOR_KEY };
    try {
        // Unset: off, nothing mounted.
        delete process.env.ANALYTICS_INGEST_URL;
        delete process.env.ANALYTICS_VISITOR_KEY;
        assert.strictEqual(builder(), null, 'no ingest URL: no collector');

        // Half-configured: off with a warning, never a boot throw.
        const warns = [];
        process.env.ANALYTICS_INGEST_URL = 'https://network.test/api/v1/analytics/ingest';
        assert.strictEqual(createAnalyticsCollector({ config: CONFIG, log: { warn: (m) => warns.push(String(m)), log() {}, error() {} } }), null, 'ingest without a visitor key: no collector');
        assert.ok(warns.length >= 1, 'the half-configured env is logged');

        // Configured: one request becomes one ingest event, token scoped, visitor hashed, no account, no raw IP.
        process.env.ANALYTICS_VISITOR_KEY = VISITOR_KEY;
        const calls = { tokens: [], ingest: [] };
        const collector = builder({ fetchImpl: fakeFetch(calls) });
        assert.ok(collector, 'configured env: collector built');
        const app = express();
        app.use(collector);
        app.get('/m/:slug', (req, res) => res.send('ok'));
        const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
        try {
            assert.strictEqual(await get(server.address().port, '/m/feed-meme'), 200);
            await collector.flush();
            await collector.stop();
        } finally { server.close(); }
        assert.strictEqual(calls.tokens.length, 1, 'one service token fetched');
        assert.ok(calls.tokens[0].body.includes('network.analytics.ingest'), `token scoped to ingest: ${calls.tokens[0].body}`);
        assert.strictEqual(calls.ingest.length, 1, 'one ingest batch');
        assert.strictEqual(calls.ingest[0].url, 'https://network.test/api/v1/analytics/ingest');
        assert.strictEqual(calls.ingest[0].auth, `Bearer ${ACCESS_TOKEN}`);
        const events = calls.ingest[0].body.events;
        assert.strictEqual(events.length, 1, 'one event in the batch');
        const [e] = events;
        assert.strictEqual(e.site, 'openvibe.meme', 'canonical host (the collector rejects short site names)');
        assert.strictEqual(e.route, '/m/:slug', 'route template, not the requested label');
        assert.strictEqual(e.method, 'GET');
        assert.strictEqual(e.status, 200);
        assert.match(e.visitor, /^[0-9a-f]{64}$/, 'visitor is a salted hash');
        assert.strictEqual(e.account, null, 'no account named by the collector alone');
        assert.ok(!JSON.stringify(calls.ingest[0].body).includes('127.0.0.1'), 'no raw address in the batch');

        // No service token: off at boot, never silently dropping every event at send time.
        const noTokenWarns = [];
        assert.strictEqual(createAnalyticsCollector({
            config: { oauth: { clientId: 'meme', clientSecret: '' }, networkInternalUrl: 'http://network.test', baseUrl: 'https://openvibe.meme' },
            log: { warn: (m) => noTokenWarns.push(String(m)), log() {}, error() {} },
        }), null, 'ingest without a service token: no collector');
        assert.ok(noTokenWarns.some((m) => m.includes('no service token')), 'the missing token is logged');

        // Drill mode: an inherited ingest env must not enable collection during a restore drill.
        const drillWarns = [];
        assert.strictEqual(createAnalyticsCollector({
            config: { ...CONFIG, drill: true },
            log: { warn: (m) => drillWarns.push(String(m)), log() {}, error() {} },
        }), null, 'drill mode: no collector even with the env set');
        assert.ok(drillWarns.some((m) => m.includes('drill')), 'the drill refusal is logged');

        // Proxied visitors stay distinct (trusted resolved address), mounted routes keep their
        // prefix, grouped aliases label the requested form, and all three Markdown twin forms
        // (path, ?format=, Accept) carry a label.
        const calls2 = { tokens: [], ingest: [] };
        const collector2 = builder({ fetchImpl: fakeFetch(calls2) });
        assert.ok(collector2, 'second collector builds');
        const app2 = express();
        app2.set('trust proxy', true);
        app2.use(collector2);
        const sub = express();
        sub.get('/thing/:id', (req, res) => res.send('ok'));
        app2.use('/api/v1', sub);
        app2.get(['/feed-a.xml', '/feed-b.xml'], (req, res) => res.send('feed'));
        app2.use((req, res) => res.send('page')); // twin stand-in: fallthrough handler, no route pattern (agent-layer shape)
        const server2 = await new Promise((r) => { const s = app2.listen(0, '127.0.0.1', () => r(s)); });
        const getH = (path, headers) => new Promise((resolve, reject) => {
            http.get({ host: '127.0.0.1', port: server2.address().port, path, headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }).on('error', reject);
        });
        try {
            const UA = { 'user-agent': 'ReviewBot/1.0' };
            assert.strictEqual(await getH('/api/v1/thing/42', { ...UA, 'x-forwarded-for': '203.0.113.1' }), 200);
            assert.strictEqual(await getH('/api/v1/thing/43', { ...UA, 'x-forwarded-for': '198.51.100.9' }), 200);
            assert.strictEqual(await getH('/feed-b.xml', { ...UA, 'x-forwarded-for': '203.0.113.1' }), 200);
            assert.strictEqual(await getH('/page?format=markdown', { ...UA, 'x-forwarded-for': '203.0.113.1' }), 200);
            assert.strictEqual(await getH('/page', { ...UA, accept: 'text/markdown', 'x-forwarded-for': '203.0.113.1' }), 200);
            await collector2.flush();
        } finally { server2.close(); }
        await collector2.stop();
        const events2 = calls2.ingest.flatMap((b) => b.body.events || []);
        assert.strictEqual(events2.length, 5, `five events ingested (got ${events2.length})`);
        assert.notStrictEqual(events2[0].visitor, events2[1].visitor, 'two proxied visitors with one User-Agent are two visitors');
        assert.notStrictEqual(events2[0].session, events2[1].session, 'different visitors never share a session');
        assert.strictEqual(events2[0].route, '/api/v1/thing/:id', 'mounted route keeps its /api/v1 prefix');
        assert.strictEqual(events2[2].route, '/feed-b.xml', 'grouped alias route labels the requested form');
        assert.strictEqual(events2[3].route, '/page.md', '?format=markdown twin carries the .md label');
        assert.strictEqual(events2[4].route, '/page.md', 'Accept: text/markdown twin carries the .md label');

        // Shutdown: a stalled analytics stop is bounded, and the store still closes.
        const { createLifecycle } = require('../server/index');
        const stopFn = () => {};
        let storeClosed = false, exitCode = null;
        const ctx = {
            keys: { client: { stop: stopFn } }, importer: { stop: stopFn }, reverifier: { stop: stopFn },
            judgeJob: { stop: stopFn }, reddit: { stop: stopFn }, searchRelay: { stop: stopFn },
            eventOutbox: { stop: stopFn }, telemetryTick: null, retention: null, telemetry: null,
            analytics: { stop: () => new Promise(() => {}) }, // never settles: a stalled ingest
            s: { close: () => { storeClosed = true; } },
        };
        const lifecycle = createLifecycle({ server: null, ctx, exit: (code) => { exitCode = code; }, signals: false });
        const t0 = Date.now();
        const code = await lifecycle.stop('test');
        assert.strictEqual(code, 0, 'shutdown completes with exit 0 despite the stalled analytics');
        assert.strictEqual(exitCode, 0);
        assert.ok(storeClosed, 'the store still closes');
        assert.ok(Date.now() - t0 < 9000, `shutdown stayed inside the deadline (${Date.now() - t0} ms)`);

        console.log('analytics-collect: env-gated Meme collector sends one hashed, unaccounted event with its scoped token; unset, half-configured, tokenless or drill stays off; proxied visitors stay distinct; mounted/grouped/twin routes keep labels; stalled analytics cannot eat the shutdown');
    } finally {
        if (saved.url === undefined) delete process.env.ANALYTICS_INGEST_URL; else process.env.ANALYTICS_INGEST_URL = saved.url;
        if (saved.key === undefined) delete process.env.ANALYTICS_VISITOR_KEY; else process.env.ANALYTICS_VISITOR_KEY = saved.key;
    }
})().catch((e) => { console.error(e); process.exit(1); });
