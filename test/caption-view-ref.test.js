'use strict';
// The saved-caption view: exercise the same body renderer as GET /c/:id, with invented captions.
// No application, database, account, telemetry or live network.
const assert = require('node:assert/strict');
const views = require('../server/views');
const c = { id: 'mcp_fixture', visibility: 'public', lines: ['A harmless caption'], created_at: '2027-01-01T00:00:00Z' };
const template = { name: 'Example template', image_url: '/img/example.svg', box_count: 1 };
const body = (caption, mine = false) => views.caption({ caption, template, mine });
const ref = 'meme:caption:mcp_fixture';
for (const mine of [false, true]) {
    const page = body(c, mine);
    assert.match(page, new RegExp('id="mm-caption" data-caption="mcp_fixture" data-mm-open="' + ref + '"'));
    assert.ok(page.includes('<p class="mm-kicker">A saved caption<span class="mm-views" data-ov-view-count="' + ref + '"></span></p>'));
    assert.equal((page.match(/data-mm-open=/g) || []).length, 1);
    assert.equal((page.match(/data-ov-view-count=/g) || []).length, 1);
    assert.ok(page.includes('A harmless caption'));
}
for (const variant of [{ visibility: 'unlisted' }, { visibility: 'hidden' }, { visibility: undefined }, { id: '' }]) {
    for (const mine of [false, true]) assert.doesNotMatch(body({ ...c, ...variant }, mine), /data-mm-open|data-ov-view-count/);
}
const second = body({ ...c, id: 'mcp_second' });
assert.match(second, /data-mm-open="meme:caption:mcp_second"/);
assert.doesNotMatch(second, /meme:caption:mcp_fixture/);
console.log('caption-view-ref: 2 public variants, 8 excluded/missing variants, independent second caption');
