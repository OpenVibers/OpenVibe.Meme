'use strict';

/**
 * Dates as an entry's sources give them. One place, used by the entry page (server/views) and the entry API
 * (GET /api/v1/entries/:slug), so the website and the SDK read the same answer.
 *
 *   knownDate(iso)               a date at the precision it is known
 *   startDates(entry, citations) when the meme started, per source, and whether the sources agree
 */

/**
 * A date at the precision it is known (12-16, UI note #1316: Among Us read "First seen 2018-01-01" where the record only
 * knew 2018). A year alone is stored as 1 January at midnight UTC and a month as its 1st (classics/seed.js toIsoDate,
 * yearFrom), so those show as "2018" and "2018-06"; anything else as its day.
 */
function knownDate(iso) {
    const s = String(iso || '');
    const m = /^(\d{4})-(\d{2})-(\d{2})T00:00:00(?:\.000)?Z$/.exec(s);
    if (m && m[2] === '01' && m[3] === '01') return m[1];
    if (m && m[3] === '01') return `${m[1]}-${m[2]}`;
    return s.slice(0, 10);
}

/** Two known dates agree when one contains the other: "2018" and "2018-06-15" agree, "2018-06" and "2018-07" do not. */
const agrees = (a, b) => a.startsWith(b) || b.startsWith(a);

/**
 * When the meme started, as each of its own records says (12-23, UI note #1525: an entry's sources gave different start
 * dates and the page showed them in different places without a word). Three records can date the start: the entry's
 * First seen, the dated origin page (meme_origins.published_at) and the origin citation. Each date keeps the precision
 * it is known at. `agree` is null with fewer than two dates (nothing to compare), else whether every pair agrees.
 * Nothing is chosen or corrected here: a disagreement is shown as it is, and staff fix it through a correction.
 */
function startDates(entry, citations = []) {
    const e = entry || {};
    const dates = [];
    const add = (source, iso, extra) => {
        const date = knownDate(iso);
        if (/^\d{4}(?:-\d{2}){0,2}$/.test(date)) dates.push({ source, date, ...extra });
    };
    add('first_seen', e.first_seen_at, {});
    const page = e.web_origin || null;
    if (page && page.published_at) add('origin_page', page.published_at, { url: page.url || null, publisher: page.publisher || null });
    const cite = (Array.isArray(citations) ? citations : []).find((c) => c && c.role === 'origin') || null;
    if (cite) add('origin_citation', cite.observed_at, { url: cite.url || null, source_type: cite.source_type || null });
    const agree = dates.length < 2 ? null : dates.every((a) => dates.every((b) => agrees(a.date, b.date)));
    return { dates, agree };
}

module.exports = { knownDate, startDates };
