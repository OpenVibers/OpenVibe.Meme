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
const { createDiscoveryRoutes, publicPages } = require('../server/http/discovery');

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

    if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
    console.log('\nall passed');
})().catch((e) => { console.error(e); process.exit(1); });
