'use strict';
// A summary that only repeats the title says nothing (12-16, Codex's UI note #1487: CSI: Miami's summary was "CSI:
// Miami"). The judge drops such a summary, and the entry page does not show one it already has.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { sameWords, cleanFields } = require('../server/ai/judge');
assert.strictEqual(sameWords('CSI: Miami', 'CSI: Miami'), true);
assert.strictEqual(sameWords('CSI Miami!', 'csi: miami'), true, 'punctuation and case aside');
assert.strictEqual(sameWords('Horatio puts on his sunglasses before a one-liner', 'CSI: Miami'), false);
assert.strictEqual(sameWords('', ''), false, 'nothing is not the same words');
assert.strictEqual(cleanFields({ title: 'CSI: Miami', summary: 'CSI: Miami', origin: '', spread: '', examples: [] }).summary, '');
assert.ok(cleanFields({ title: 'CSI: Miami', summary: 'Horatio puts on his sunglasses before a one-liner.', origin: '', spread: '', examples: [] }).summary.startsWith('Horatio'));
const views = fs.readFileSync(path.join(__dirname, '..', 'server', 'views', 'index.js'), 'utf8');
assert.ok(views.includes("${e.summary && !sameTitle(e.summary, e.title) ? `<p class=\"mm-summary\">"), 'the page hides one already stored');
console.log('summary-not-title: a summary that only repeats the title is dropped and not shown');
