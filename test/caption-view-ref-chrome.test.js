'use strict';
// The real saved-caption view and site CSS, with an inert count label supplied locally.
// No application, tracker, account, database, or external requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const h = require('openvibe-shared/browser-harness');
const views = require('../server/views');
const rooms = require('openvibe-shared/rooms');
const { BUILTIN_THEMES, deriveTokens } = require('openvibe-shared/builtin-themes');
if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) {
    if (process.env.OV_REQUIRE_BROWSER === '1') throw new Error('Chrome is required');
    console.log('caption-view-ref-chrome: skipped (no Chrome)');
    process.exit(0);
}
const shared = path.dirname(require.resolve('openvibe-shared/package.json'));
const css = ['kit.css', 'room.css', 'theme-loader.css'].map(name => fs.readFileSync(path.join(shared, name), 'utf8')).join('\n')
    + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public/css/meme.css'), 'utf8');
const caption = { id: 'mcp_fixture', visibility: 'public', lines: ['A harmless caption'], created_at: '2027-01-01T00:00:00Z' };
const template = { name: 'Example template', image_url: '/example.svg', box_count: 1 };
const render = theme => {
    const t = BUILTIN_THEMES.find(item => item.id === theme);
    const tokens = Object.entries(deriveTokens(t.variables, t.mode)).map(([k,v]) => k + ':' + v).join(';');
    return `<!doctype html><html data-theme="${t.id}" data-theme-mode="${t.mode}" data-ov-motion="off" style="${tokens}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'"><link rel="stylesheet" href="/fixture.css"></head><body><main class="mm ov-room" style="${rooms.style('meme')}">${views.caption({caption, template})}</main></body></html>`;
};
const server = http.createServer((req, res) => {
    if (req.url === '/fixture.css') { res.writeHead(200, {'content-type':'text/css'}); return res.end(css); }
    if (req.url === '/example.svg') { res.writeHead(200, {'content-type':'image/svg+xml'}); return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#808080"/></svg>'); }
    const theme = req.url === '/paper' ? 'paper' : 'vibe';
    res.writeHead(200, {'content-type':'text/html'}); res.end(render(theme));
});
(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-caption-view-'));
    const browser = await h.launch({tmpDir});
    try {
        for (const width of [390, 1280]) for (const theme of ['paper', 'vibe']) {
            const p = await h.openPage(browser, await browser.newContext(), {width, height: 860});
            if (width === 390) await p.send('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:1});
            await p.goto(`http://127.0.0.1:${server.address().port}/${theme}`, {maxMs:8000});
            const blank = await p.evaluate(`(() => {
                const count = document.querySelector('.mm-kicker [data-ov-view-count]');
                return count && {ref:count.getAttribute('data-ov-view-count'), open:document.querySelector('#mm-caption').getAttribute('data-mm-open'), display:getComputedStyle(count).display};
            })()`);
            assert.deepEqual(blank, {ref:'meme:caption:mcp_fixture', open:'meme:caption:mcp_fixture', display:'none'}, width+' '+theme+' empty count is hidden');
            const shown = await p.evaluate(`(() => {
                const count = document.querySelector('.mm-kicker [data-ov-view-count]');
                count.textContent = '12 views';
                const box = count.getBoundingClientRect(), kicker = count.parentElement.getBoundingClientRect();
                return {text:count.textContent, visible:box.width > 0 && box.height > 0, inside:box.left >= kicker.left && box.right <= kicker.right, overflow:document.documentElement.scrollWidth - innerWidth, touch:matchMedia('(pointer: coarse)').matches, mode:document.documentElement.dataset.themeMode};
            })()`);
            assert.deepEqual(shown, {text:'12 views', visible:true, inside:true, overflow:0, touch:width===390, mode:theme==='paper'?'light':'dark'});
            await p.send('Input.dispatchKeyEvent', {type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
            await p.send('Input.dispatchKeyEvent', {type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
            assert.equal(await p.evaluate('document.activeElement.textContent'), 'Make another', 'count adds no tab stop');
            console.log('caption-view-ref-chrome:',width,theme,'empty hidden, count fits, no sideways scroll, Tab unchanged');
        }
    } finally {
        await browser.close(); server.close(); fs.rmSync(tmpDir, {recursive:true,force:true});
    }
})().catch(e => { console.error(e); process.exit(1); });
