'use strict';
/**
 * Views on every meme card and the meme's page (the owner, 12-25: "add the views feature to everything else"), through
 * openvibe-shared ov-views.js: a public entry's card carries data-ov-view="meme:entry:<id>" (the same owner, type and
 * id as its Search document) and a data-ov-view-count place in its meta line; its page carries the count place and
 * asks public/js/meme.js to call OpenVibeViews.open(ref) once. An unlisted or hidden entry has neither, also for staff.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { boot, check, done } = require('./helpers/boot');

const cards = (html, cls) => [...String(html).matchAll(new RegExp(`<li class="${cls}[^"]*"[^>]*>[\\s\\S]*?</li>`, 'g'))].map((m) => m[0]);
const refOf = (e) => `meme:entry:${e.id}`;
/** A card counts its own entry and has the place for the number in a meta line. */
function counted(card, e) {
    assert.ok(card.includes(` data-ov-view="${refOf(e)}"`), `no ref on ${card}`);
    assert.match(card, /class="mm-(entry-meta|entry-when|candidate-meta)">(?:(?!<\/span>\s*<span class="mm-entry)[\s\S])*<span class="mm-views" data-ov-view-count><\/span>/, `no count place in the meta line of ${card}`);
}

(async () => {
    const t = await boot();
    const mod = t.network.addUser('mod', { role: 'global_mod' });
    const now = new Date().toISOString();
    const cite = (id) => [{ role: 'origin', source_service: 'web', source_type: 'wikipedia', source_id: id, quote_text: `An early example of ${id}.`, url: `https://en.wikipedia.org/wiki/${id}`, observed_at: now }];
    const make = (slug, title, visibility) => t.ctx.entries.createCandidate({
        slug, title, kind: 'meme', scope: 'internet', status: 'rising', summary: `${title}, a format people remix.`,
        first_seen_at: now, last_seen_at: now, visibility, citations: cite(slug),
    }).then((out) => out.entry);
    const doge = await make('doge', 'Doge', 'public');
    const cat = await make('cat-typing', 'Cat typing', 'public');
    const quiet = await make('quiet-one', 'Quiet one', 'unlisted');
    const hidden = await make('not-yet', 'Not yet', 'hidden');
    for (const [from, to] of [[doge, cat], [doge, quiet], [hidden, doge]]) {
        await t.ctx.s.db.exec('INSERT INTO meme_entry_related (entry_id, related_id) VALUES ($1, $2)', [from.id, to.id]);
    }

    try {
        await check('every card on the home page, the library and the ballot carries its ref and the count place', async () => {
            const home = (await t.get('/')).text;
            const homeCards = cards(home, 'mm-entry-card').filter((c) => c.includes('data-entry='));
            assert.ok(homeCards.length >= 2, home);
            for (const c of homeCards) counted(c, c.includes('/m/doge') ? doge : cat);
            const browse = (await t.get('/browse?scope=internet')).text;
            const browseCards = cards(browse, 'mm-entry-card');
            assert.strictEqual(browseCards.length, 2, browse);
            for (const c of browseCards) counted(c, c.includes('/m/doge') ? doge : cat);
            const week = (await t.get('/week')).text;
            const ballot = cards(week, 'mm-candidate');
            assert.strictEqual(ballot.length, 2, week);
            for (const c of ballot) counted(c, c.includes('/m/doge') ? doge : cat);
        });

        await check("the meme's page: the count place in its meta line, opened once, and a public related card counts", async () => {
            const r = await t.get('/m/doge');
            assert.strictEqual(r.status, 200);
            assert.ok(r.text.includes(`id="mm-entry" data-entry="doge" data-mm-open="${refOf(doge)}"`), 'the page does not ask to be opened');
            assert.match(r.text, new RegExp(`<p class="mm-kicker">[^\\n]*<span class="mm-views" data-ov-view-count="${refOf(doge)}"></span></p>`));
            assert.ok(r.text.indexOf('ov-views.js') > -1 && r.text.indexOf('ov-views.js') < r.text.indexOf('js/meme.'), 'ov-views.js is not loaded before meme.js');
            const related = cards(r.text, 'mm-entry-card').filter((c) => c.includes('/m/'));
            assert.strictEqual(related.length, 1, 'the unlisted related entry is listed');
            counted(related[0], cat);
        });

        await check('an unlisted or hidden entry carries no ref and no count, also for staff', async () => {
            const unlisted = await t.get('/m/quiet-one');
            assert.strictEqual(unlisted.status, 200);
            const asStaff = await t.get('/m/not-yet', { as: mod });
            assert.strictEqual(asStaff.status, 200);
            for (const html of [unlisted.text, asStaff.text]) {
                assert.ok(!html.includes('data-mm-open'), 'a private page is opened as a view');
                assert.doesNotMatch(html, /<p class="mm-kicker">[^\n]*data-ov-view-count/, 'a private page shows its count');
                assert.ok(!html.includes(`meme:entry:${quiet.id}`));
                assert.ok(!html.includes(`meme:entry:${hidden.id}`));
            }
            // The hidden page's public related card still counts, under its own ref only.
            assert.ok(asStaff.text.includes(` data-ov-view="${refOf(doge)}"`));
            for (const p of ['/', '/browse?scope=internet', '/week', '/m/doge']) {
                const html = (await t.get(p, { as: mod })).text;
                for (const e of [quiet, hidden]) assert.ok(!html.includes(`meme:entry:${e.id}`), `${p} counts ${e.slug}`);
            }
            const views = require('../server/views');
            for (const visibility of ['unlisted', 'hidden', undefined]) {
                const html = views.browse({ entries: [{ ...doge, visibility }] }) + views.entry({ e: { ...doge, visibility, related: [{ ...cat, visibility }] } });
                assert.ok(!html.includes('data-ov-view'), `${visibility} is counted`);
                assert.ok(!html.includes('data-mm-open'), `${visibility} is opened`);
            }
        });

        await check('meme.js opens a public page once, again only for a new page after a boosted move, never a private one', async () => {
            const src = fs.readFileSync(path.join(__dirname, '..', 'public/js/meme.js'), 'utf8');
            const opened = [];
            const listeners = {};
            const pageEl = (ref) => ({ dataset: {}, getAttribute: (n) => (n === 'data-mm-open' ? ref : null) });
            let current = pageEl(refOf(doge));
            const document = {
                readyState: 'complete',
                querySelector: (sel) => (sel === '[data-mm-open]' ? current : null),
                querySelectorAll: () => [],
                getElementById: () => null,
                addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
            };
            const window = { OpenVibeViews: { open: (ref) => opened.push({ ...ref }) }, addEventListener: () => {} };
            vm.runInNewContext(src, { window, document, navigator: {}, URL, setTimeout, console });
            const boost = () => (listeners['ov:boost:load'] || []).forEach((fn) => fn());
            assert.deepStrictEqual(opened, [{ service: 'meme', kind: 'entry', id: doge.id }]);
            boost();
            assert.strictEqual(opened.length, 1, 'the same page is opened twice');
            current = pageEl(refOf(cat));
            boost();
            assert.deepStrictEqual(opened[1], { service: 'meme', kind: 'entry', id: cat.id });
            current = null;
            boost();
            assert.strictEqual(opened.length, 2, 'a page without a ref is opened');
        });

        await check('boost-swap-ends-prior-reading-time: leaving a meme for another ends its reading clock (review on 5940ff19)', async () => {
            // The pinned openvibe-shared ov-views.js and public/js/meme.js run together in one tab on a test clock; the
            // boost stand-in keeps boost.js's contract: controller.stop() turns every later move into a normal load.
            const viewsSrc = fs.readFileSync(require.resolve('openvibe-shared/ov-views'), 'utf8');
            const memeSrc = fs.readFileSync(path.join(__dirname, '..', 'public/js/meme.js'), 'utf8');
            const sent = [];
            const clock = { now: 50000 };
            function tab(at, ref) {
                const timers = new Map();
                let serial = 0;
                let current = ref ? { dataset: {}, getAttribute: (n) => (n === 'data-mm-open' ? ref : null) } : null;
                const location = { pathname: at, search: '', reloads: 0, reload() { this.reloads++; } };
                const document = Object.assign(new EventTarget(), {
                    hidden: false, readyState: 'interactive',
                    querySelector: (sel) => (sel === '[data-mm-open]' ? current : null),
                    querySelectorAll: () => [],
                    getElementById: () => null,
                });
                const boost = { stopped: false, stop() { this.stopped = true; } };
                const window = Object.assign(new EventTarget(), {
                    document, location, navigator: {},
                    fetch(url, opts) { sent.push(...JSON.parse(opts.body).events); return new Promise(() => {}); },
                });
                const context = {
                    window, document, navigator: {}, URL, console, Date: { now: () => clock.now },
                    setTimeout(fn, ms) { timers.set(++serial, { fn, at: clock.now + (ms || 0) }); return serial; },
                    clearTimeout(id) { timers.delete(id); },
                };
                vm.createContext(context);
                vm.runInContext(viewsSrc, context);
                vm.runInContext(memeSrc, context);
                window.OVBoost = { controller: boost };      // boost.js runs after meme.js
                document.dispatchEvent(new Event('DOMContentLoaded'));
                const me = {
                    window, location, boost, gone: false,
                    /** Follow a link to `to`: swapped in place while boost runs, else a normal load of a new tab. */
                    follow(to, nextRef) {
                        if (!boost.stopped) {
                            location.pathname = to;
                            current = nextRef ? { dataset: {}, getAttribute: (n) => (n === 'data-mm-open' ? nextRef : null) } : null;
                            document.dispatchEvent(new Event('ov:boost:load'));
                            return me;
                        }
                        window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }));
                        me.gone = true;
                        return tab(to, nextRef);
                    },
                    tick(ms) {
                        const until = clock.now + ms;
                        for (;;) {
                            const next = me.gone ? null : [...timers].filter(([, x]) => x.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
                            if (!next) break;
                            clock.now = next[1].at;
                            timers.delete(next[0]);
                            next[1].fn();
                        }
                        clock.now = until;
                    },
                };
                return me;
            }
            const reading = (e) => sent.filter((x) => x.how === 'open' && x.ref.id === e.id).map((x) => x.seconds);

            // Open A for 1 s, follow a boosted link to B and stay on B for 60 s.
            let a = tab('/m/doge', refOf(doge));
            a.tick(1000);
            let b = a.follow('/m/cat-typing', refOf(cat));
            b.tick(60000);
            b.window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }));
            assert.deepStrictEqual(reading(doge), [0, 1], "A's clock kept counting while B was shown");
            assert.deepStrictEqual(reading(cat), [0, 5, 60, 60], "B's own reading is not counted");
            assert.ok(a.boost.stopped && a.gone, 'the move off a page whose reading clock runs was not a normal load');

            // Reached by a boosted move from a page with no clock (home), the meme's page holds boost from then on.
            sent.length = 0;
            const home = tab('/', null);
            assert.ok(!home.boost.stopped, 'a page with no reading clock stops boost');
            a = home.follow('/m/doge', refOf(doge));
            assert.strictEqual(a, home, 'the move from home was not boosted');
            a.tick(2000);
            b = a.follow('/m/cat-typing', refOf(cat));
            b.tick(60000);
            assert.deepStrictEqual(reading(doge), [0, 2], "A's clock kept counting after a boosted swap from home");
            assert.ok(home.boost.stopped, 'the swapped-in meme page left boost running');

            // Back to a page boost had pushed loads it; a step within the same page (#part) does not.
            home.location.hash = '#origin';
            home.window.dispatchEvent(new Event('popstate'));
            assert.strictEqual(home.location.reloads, 0, 'a step within the page reloads it');
            home.location.pathname = '/';
            home.window.dispatchEvent(new Event('popstate'));
            assert.strictEqual(home.location.reloads, 1, 'Back to another page leaves the meme shown');
        });
    } finally {
        await t.close();
    }
    done();
})();
