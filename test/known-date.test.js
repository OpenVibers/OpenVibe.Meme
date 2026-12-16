'use strict';
// A date is shown at the precision it is known (12-16, Codex's UI note #1316: Among Us read "First seen 2018-01-01" and
// Angry Birds "2009-01-01" where the records only knew the year). A year alone is stored as 1 January at midnight UTC and
// a month as its 1st (classics/seed.js), so those show as the year and the month; a real moment shows its day.
const assert = require('assert');
const { knownDate } = require('../server/views');
assert.strictEqual(knownDate('2018-01-01T00:00:00.000Z'), '2018', 'a year');
assert.strictEqual(knownDate('2009-12-01T00:00:00.000Z'), '2009-12', 'a month');
assert.strictEqual(knownDate('2018-06-15T00:00:00.000Z'), '2018-06-15', 'a day');
assert.strictEqual(knownDate('2026-12-15T21:04:11.120Z'), '2026-12-15', 'a moment');
assert.strictEqual(knownDate(null), '', 'nothing');
console.log('known-date: a year shows as a year, a month as a month, a day as a day');
