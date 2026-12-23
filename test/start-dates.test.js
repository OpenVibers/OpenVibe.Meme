'use strict';
/**
 * UI note #1525: an entry's sources gave different start dates and the page showed them in different places without
 * a word. The entry page now names the disagreement in "Where it started" (visible, not in a collapsed part), lists each
 * date as its source gives it, and every date on the page reads at its known precision; the entry API gives the same
 * answer as `start_dates`. Entries whose records agree, or that have one date only, show no note.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { startDates } = require('../server/text/dates');

const cite = (slug, observed) => ({
    role: 'origin', source_service: 'web', source_type: 'wikipedia', source_id: `${slug}-lead`,
    quote_text: `The ${slug} format began on a forum.`, url: `https://en.wikipedia.org/wiki/${slug}`, observed_at: observed,
});

/** The origin section's HTML. */
function originSection(html) {
    const at = html.indexOf('id="mm-origin"');
    assert.ok(at > 0, 'no origin section');
    return html.slice(at, html.indexOf('</section>', at));
}

(async () => {
    const t = await boot();
    const now = new Date().toISOString();
    const entry = (slug, first, cites) => t.ctx.entries.createCandidate({
        slug, title: slug.replace(/-/g, ' '), kind: 'meme', scope: 'internet', summary: `A ${slug} summary that says more than the title.`,
        status: 'rising', first_seen_at: first, last_seen_at: now, visibility: 'public', citations: cites,
    });
    await entry('differs', '2018-01-01T00:00:00.000Z', [cite('differs', '2017-06-15T00:00:00.000Z')]);
    await entry('agrees', '2018-01-01T00:00:00.000Z', [cite('agrees', '2018-01-01T00:00:00.000Z')]);
    const paged = await entry('paged', '2016-01-01T00:00:00.000Z', []);
    await entry('alone', '2019-01-01T00:00:00.000Z', []);
    // A dated origin page from an earlier year than First seen (meme_origins, as a staff revision writes it).
    await t.ctx.s.db.exec(
        `INSERT INTO meme_origins (entry_id, source, url, title, publisher, published_at)
         VALUES ($1, 'web', 'https://example.org/paged', 'Paged origin', 'Example Archive', '2015-03-01T00:00:00Z')`,
        [paged.entry.id],
    );

    try {
        await check('the rule: dates agree at their shared precision, and one date has nothing to compare', () => {
            assert.strictEqual(startDates({ first_seen_at: '2018-01-01T00:00:00.000Z' }, [cite('x', '2018-06-15T09:00:00.000Z')]).agree, true);
            assert.strictEqual(startDates({ first_seen_at: '2018-06-01T00:00:00.000Z' }, [cite('x', '2018-07-02T09:00:00.000Z')]).agree, false);
            assert.strictEqual(startDates({ first_seen_at: '2018-01-01T00:00:00.000Z' }, []).agree, null);
            assert.strictEqual(startDates({}, []).agree, null, 'a row with no dates is not called agreeing');
        });

        await check('sources that differ: a visible note in "Where it started" with each date', async () => {
            const r = await t.get('/m/differs');
            assert.strictEqual(r.status, 200, r.text);
            const origin = originSection(r.text);
            assert.ok(origin.includes('id="mm-date-note"'), 'no date note in the origin section');
            assert.ok(!/<details[\s>]/.test(origin.slice(0, origin.indexOf('id="mm-date-note"'))), 'the note is inside a collapsed part');
            assert.ok(origin.includes('Sources differ on when it started.'));
            assert.match(origin, /<li data-source="first_seen">First seen: <time datetime="2018">2018<\/time><\/li>/);
            assert.match(origin, /<li data-source="origin_citation"><a href="https:\/\/en\.wikipedia\.org\/wiki\/differs"[^>]*>Origin citation \(Wikipedia\)<\/a>: <time datetime="2017-06-15">2017-06-15<\/time><\/li>/);
            assert.ok(r.text.includes('href="#mm-entry-foot"') && r.text.includes('id="mm-entry-foot"'), 'the correction link has no target');
        });

        await check('a dated origin page that differs is named and linked', async () => {
            const r = await t.get('/m/paged');
            const origin = originSection(r.text);
            assert.ok(origin.includes('id="mm-date-note"'), 'no date note');
            assert.match(origin, /<a href="https:\/\/example\.org\/paged"[^>]*>Origin page \(Example Archive\)<\/a>: <time datetime="2015-03">2015-03<\/time>/);
        });

        await check('records that agree, or one date alone, show no note; the citation reads at its known precision', async () => {
            const agrees = await t.get('/m/agrees');
            assert.ok(!agrees.text.includes('mm-date-note'), 'a note where the dates agree');
            assert.ok(!agrees.text.includes('2018-01-01</time>'), 'a year-only date read as 1 January');
            assert.match(originSection(agrees.text), /<time datetime="2018-01-01T00:00:00\.000Z">2018<\/time>/);
            const alone = await t.get('/m/alone');
            assert.ok(!alone.text.includes('mm-date-note'), 'a note with nothing to compare');
        });

        await check('the entry API gives the same answer as the page', async () => {
            const differs = (await t.get('/api/v1/memes/differs')).json();
            assert.deepStrictEqual(differs.start_dates, { agree: false, dates: [
                { source: 'first_seen', date: '2018' },
                { source: 'origin_citation', date: '2017-06-15', url: 'https://en.wikipedia.org/wiki/differs', source_type: 'wikipedia' },
            ] });
            const paged = (await t.get('/api/v1/entries/paged')).json();
            assert.strictEqual(paged.start_dates.agree, false);
            assert.deepStrictEqual(paged.start_dates.dates[1], { source: 'origin_page', date: '2015-03', url: 'https://example.org/paged', publisher: 'Example Archive' });
            assert.strictEqual((await t.get('/api/v1/memes/agrees')).json().start_dates.agree, true);
            assert.strictEqual((await t.get('/api/v1/memes/alone')).json().start_dates.agree, null);
        });
    } finally {
        await t.close();
    }
    done();
})();
