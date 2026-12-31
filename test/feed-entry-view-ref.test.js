'use strict';
// Run just the public display-metadata projection from the feed route (no service or view collection).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { normaliseItem } = require('openvibe-shared/feed-source');
const views = require('../server/views');

const app = fs.readFileSync(path.join(__dirname, '../server/app.js'), 'utf8');
const projection = app.match(/return (page\.entries\.map\(\(e\) => \(\{[\s\S]*?\}\)\));/);
assert.ok(projection, 'public feed uses the entry projection');
const a = { id: 'mem_00000000000000000000000001', slug: 'fixture-first', title: 'Fixture first', kind: 'meme', status: 'classic', visibility: 'public', first_seen_at: '2026-12-31T00:00:00Z' };
const b = { ...a, id: 'mem_00000000000000000000000002', slug: 'fixture-second', title: 'Fixture second' };
const raw = vm.runInNewContext(projection[1], { page: { entries: [a, b, { ...a, id: undefined, slug: 'fixture-legacy' }] } });
const items = Array.from(raw, x => normaliseItem(x, { origin: 'https://openvibe.meme' }));
assert.deepEqual(items.map(x => x.view_ref), [`meme:entry:${a.id}`, `meme:entry:${b.id}`, undefined]);
assert.deepEqual(items.map(x => x.id), [a.slug, b.slug, 'fixture-legacy'], 'the established feed slug remains unchanged');
assert.equal(items[0].url, 'https://openvibe.meme/m/fixture-first');
assert.equal(items[0].title, a.title);
for (const [e, item] of [[a, items[0]], [b, items[1]]]) {
    const html = views.browse({ entries: [e] });
    assert.ok(html.includes(`data-ov-view="${item.view_ref}"`), 'feed and public card agree on the immutable id');
    assert.ok(html.includes('data-ov-view-count'));
}
console.log('feed-entry-view-ref: canonical public metadata matches the existing card ref, missing id preserves item');
