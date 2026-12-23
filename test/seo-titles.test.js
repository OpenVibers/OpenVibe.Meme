'use strict';
/**
 * Searched titles (M6-1): the home fallback title names what people search for (meme encyclopedia,
 * meme maker) cleanly instead of the slogan sentence; the fallback description leads with internet
 * memes, origins, templates and captioning; llms-full home title matches the served title and Start
 * here links carry searched notes. Per-entry titles come from the held http/pages.js (#381 glossary)
 * and are unchanged here.
 */
delete process.env.NODE_USE_ENV_PROXY;
process.env.NO_PROXY = '127.0.0.1,localhost';
const assert = require('assert');
const http = require('http');
const express = require('express');
const { renderPage } = require('../server/render/layout');
const { createDiscoveryRoutes, publicPages, DESCRIPTION } = require('../server/http/discovery');
const { createPageRoutes } = require('../server/http/pages');
const { createAgentPages } = require('../server/agent-pages');

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const titleOf = (html) => decode((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '');
const metaOf = (html, name) => decode((html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`)) || [])[1] || '');

const config = { baseUrl: 'https://openvibe.meme' };
const page = (o) => String(renderPage({ config, index: true, viewer: { kind: 'anonymous' }, path: '/', body: '<p>x</p>', ...o }));

function get(server, path) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: server.address().port, path, agent: false }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (d) => { body += d; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
        }).on('error', reject);
    });
}

(async () => {
    let failed = 0;
    const check = async (name, fn) => {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.log(`  ✗ ${name}\n      ${e.message}`); }
    };

    await check('the home fallback title and description carry the searched meme words', () => {
        const html = page({});
        assert.strictEqual(titleOf(html), 'OpenVibe.Meme: Meme Encyclopedia & Meme Maker');
        assert.ok(titleOf(html).length <= 60, `home title too long (${titleOf(html).length})`);
        assert.strictEqual(metaOf(html, 'og:title'), titleOf(html));
        assert.strictEqual(metaOf(html, 'twitter:title'), titleOf(html));
        const desc = metaOf(html, 'description');
        assert.ok(desc.startsWith('An open encyclopedia of internet memes'), desc);
        assert.ok(desc.length <= 160, `fallback description too long (${desc.length})`);
    });

    await check('a short title still carries the site suffix', () => {
        const html = page({ title: 'Explore internet memes', path: '/browse' });
        assert.strictEqual(titleOf(html), 'Explore internet memes · OpenVibe.Meme');
    });

    const LONG_ENTRY = 'Success Kid Original Story And Variations Explained';
    assert.ok(LONG_ENTRY.length > 43 && LONG_ENTRY.length <= 60, `fixture entry title ${LONG_ENTRY.length} chars`);
    await check('a long entry title keeps its full text instead of a clipped suffix', () => {
        const html = page({ title: LONG_ENTRY, path: '/e/success-kid' });
        assert.strictEqual(titleOf(html), LONG_ENTRY);
        assert.strictEqual(metaOf(html, 'og:title'), LONG_ENTRY);
        assert.ok(titleOf(html).length <= 60, 'long title within 60 chars');
    });

    await check('llms-full home title matches the served title and Start here notes are searched', async () => {
        const home = publicPages().find((p) => p.path === '/');
        assert.strictEqual(home.title, 'OpenVibe.Meme: Meme Encyclopedia & Meme Maker');

        const app = express();
        app.use(createDiscoveryRoutes({ config, store: {} }));
        const server = app.listen(0, '127.0.0.1');
        await new Promise((r) => server.once('listening', r));
        try {
            const llms = await get(server, '/llms.txt');
            assert.strictEqual(llms.status, 200);
            assert.ok(llms.body.includes('- [Explore memes](https://openvibe.meme/browse.md): search origins, variations and reusable templates'), 'Start here explore note is searched');
            assert.ok(llms.body.includes('- [Meme maker](https://openvibe.meme/make.md): pick a template, write a caption, export a PNG'), 'Start here maker note is searched');
        } finally { server.close(); }
    });

    await check('the served home route, agent twin, JSON-LD and llms.txt all carry the one shared summary', async () => {
        assert.strictEqual(DESCRIPTION, 'An open encyclopedia of internet memes with origins and templates, plus a meme maker: caption a template and export a PNG.', 'one shared home summary');
        const ctx = {
            config,
            s: { now: () => new Date(), db: { many: async () => [{ entries: 0, citations: 0 }] } },
            entries: {
                list: async () => ({ entries: [] }),
                week: async () => ({ candidates: [] }),
                trendingTemplates: async () => [],
            },
        };
        const app = express();
        app.use((req, res, next) => { req.viewer = null; next(); });
        app.use(createPageRoutes(ctx));
        app.use(createDiscoveryRoutes({ config, s: ctx.s, store: {} }));
        const server = app.listen(0, '127.0.0.1');
        await new Promise((r) => server.once('listening', r));
        try {
            const home = await get(server, '/');
            assert.strictEqual(home.status, 200, 'served home answers');
            assert.strictEqual(metaOf(home.body, 'description'), DESCRIPTION, 'served meta description is the shared summary');
            assert.strictEqual(metaOf(home.body, 'og:description'), DESCRIPTION, 'served og:description is the shared summary');
            assert.strictEqual(metaOf(home.body, 'twitter:description'), DESCRIPTION, 'served twitter:description is the shared summary');
            assert.ok(!home.body.split('</head>')[0].includes('draggable text, stickers, AI caption ideas'), 'old explicit description is gone from the served head');
            assert.ok(home.body.includes(DESCRIPTION), 'served JSON-LD carries the shared summary');

            const llms = await get(server, '/llms.txt');
            assert.strictEqual(llms.status, 200);
            assert.ok(llms.body.includes(`> ${DESCRIPTION}`), 'served llms.txt summary is the shared summary');
        } finally { server.close(); }

        const rendered = await createAgentPages(ctx).renderPublicPage('/');
        assert.strictEqual(metaOf(rendered.html, 'description'), DESCRIPTION, 'agent twin meta description is the shared summary');
        assert.strictEqual(metaOf(rendered.html, 'og:description'), DESCRIPTION, 'agent twin og:description is the shared summary');
        assert.strictEqual(metaOf(rendered.html, 'twitter:description'), DESCRIPTION, 'agent twin twitter:description is the shared summary');
    });

    if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
    console.log('\nall passed');
})().catch((e) => { console.error(e); process.exit(1); });
