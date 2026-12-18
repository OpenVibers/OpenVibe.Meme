'use strict';
// The browser check (11-15) found two pages that scrolled sideways at 768 px: /browse, whose five filter columns need
// about 900 px, and the home hero, whose last sticker was placed at left 82% of a narrow stage. Real Chrome with real
// scrollbars and the real meme.css: neither scrolls sideways at 768 or 900 px, and the sticker stays on its stage.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const h = require('openvibe-shared/browser-harness');
if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) { console.log('overflow-768-chrome: skipped (no Chrome)'); process.exit(0); }

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'meme.css'), 'utf8');
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>t</title>
<link rel="stylesheet" href="/meme.css"><style>body{margin:0;font:16px system-ui}.box{max-width:1120px;margin:0 auto;padding:0 16px}</style></head><body><div class="box">
<div class="mm-tree" style="width:300px;margin:0"><span class="mm-node mm-node-root"><b>A meme's origin</b></span>
<span class="mm-sticker mm-s1">origin</span><span class="mm-sticker mm-s2">remix</span><span class="mm-sticker mm-s3">history</span></div>
<form class="mm-browse-filters mm-card"><label class="mm-field"><span>Search</span><input type="search" placeholder="Try a meme name or phrase"></label>
<label class="mm-field"><span>Collection</span><select><option>All</option></select></label>
<label class="mm-field"><span>Type</span><select><option>Internet memes</option></select></label>
<label class="mm-field"><span>Order</span><select><option>Newest</option></select></label><button class="mm-btn" type="submit">Find memes</button></form>
<div style="height:2000px"></div></div></body></html>`;
const server = http.createServer((req, res) => {
    if (req.url === '/meme.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(css); }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(page);
});
(async () => {
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meme-768-'));
    const browser = await h.launch({ tmpDir });
    try {
        for (const width of [390, 480, 481, 768, 900, 1280]) {
            const p = await h.openPage(browser, await browser.newContext(), { width, height: 800 });
            await p.goto(`http://127.0.0.1:${server.address().port}/`, { maxMs: 8000 });
            const r = await p.evaluate(`(() => {
                const x0 = window.scrollX; window.scrollTo(100000, window.scrollY); const sx = window.scrollX; window.scrollTo(x0, window.scrollY);
                const stage = document.querySelector('.mm-tree').getBoundingClientRect(), s3 = document.querySelector('.mm-s3').getBoundingClientRect();
                const fields = [...document.querySelectorAll('.mm-browse-filters .mm-field')].map((x) => { const r = x.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; });
                const button = document.querySelector('.mm-browse-filters .mm-btn').getBoundingClientRect();
                const grid = getComputedStyle(document.querySelector('.mm-browse-filters')).gridTemplateColumns.split(' ').filter(Boolean).length;
                return { sx, grid, stageRight: stage.right, s3Right: s3.right, fields, button: { left: button.left, right: button.right, top: button.top, bottom: button.bottom, w: button.width, h: button.height }, client: document.documentElement.clientWidth };
            })()`);
            assert.strictEqual(r.sx, 0, `${width} px: no sideways scroll (button right ${r.button.right}, client ${r.client})`);
            assert.ok(r.s3Right <= r.stageRight + 6, `${width} px: the last sticker stays on its stage (${r.s3Right} > ${r.stageRight})`);
            assert.ok(r.fields.length === 4, `${width} px: all four filters rendered`);
            const columns = { 390: 1, 480: 1, 481: 2, 768: 3, 900: 3, 1280: 5 }[width];
            assert.strictEqual(r.grid, columns, `${width} px: the browse filters use ${columns} columns (${r.grid})`);
            for (const f of r.fields) assert.ok(f.left >= 0 && f.right <= r.client + 0.5 && f.w > 0 && f.h > 0, `${width} px: filter fits (${f.left}..${f.right} of ${r.client})`);
            assert.ok(r.button.left >= 0 && r.button.right <= r.client + 0.5 && r.button.w > 0 && r.button.h >= 44, `${width} px: Find memes stays a usable control inside the viewport (${r.button.left}..${r.button.right}, ${r.button.h}px tall)`);
        }
        console.log('overflow-768-chrome: /browse and the hero do not scroll sideways at 768, 900 or 1280 px');
    } finally { await browser.close(); server.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
