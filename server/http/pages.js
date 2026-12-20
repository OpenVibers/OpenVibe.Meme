'use strict';

/**
 * Meme's server-rendered pages. They work without JavaScript: forms are plain POSTs and every link is a real link.
 * Public pages are served `public, max-age=60` with Vary: Cookie; a page drawn for a signed-in person is
 * `private, no-store`.
 *
 *   /                 trending internet memes, the week teaser, the maker
 *   /browse|/search   the public meme library and server-rendered filters
 *   /m/:slug          an entry: origin with its citation link, the use timeline, examples, the report form
 *   /week             this week's candidates and the vote form (POST /week/vote)
 *   /make             the caption generator form (POST /make) with a server-rendered preview (GET /make)
 *   /c/:id            one saved caption, text over the template image
 *   /developers       the API
 *   404               the not-found page
 */
const express = require('express');
const seo = require('openvibe-shared/seo');
const social = require('openvibe-shared/social');
const { asyncRouter } = require('./router');
const { createDiscoveryRoutes, homeJsonLd } = require('./discovery');
const { sameOrigin } = require('./principal');
const { esc, html, raw, notice } = require('../render/html');
const { send, SITE_NAME } = require('../render/layout');
const { isStaff } = require('../identity/staff');
const { currentWeek } = require('../week');
const views = require('../views');

const PUBLIC_CACHE = 'public, max-age=60';

// The glossary's kind order (plan-link-graph-1218 piece 2): sites first, then the things said
// about them; any other kind follows alphabetically so a new registry kind still renders.
const GLOSSARY_KINDS = [['site', 'Sites'], ['concept', 'Concepts'], ['product', 'Products'], ['service', 'Services'], ['feature', 'Features']];

/** /glossary: every term the network registry links to, grouped by kind, each linking to its best page. */
function glossaryPage({ terms = [], version = '' } = {}) {
    const byKind = new Map();
    for (const term of terms) {
        if (!byKind.has(term.kind)) byKind.set(term.kind, []);
        byKind.get(term.kind).push(term);
    }
    for (const list of byKind.values()) list.sort((a, b) => a.label.localeCompare(b.label));
    const ordered = [...GLOSSARY_KINDS.filter(([k]) => byKind.has(k)),
        ...[...byKind.keys()].filter((k) => !GLOSSARY_KINDS.some(([g]) => g === k)).sort().map((k) => [k, k])];
    if (!ordered.length) {
        return `<div class="mm-wrap mm-page-pad mm-narrow"><h1>Glossary</h1><p>Nothing is in the network glossary yet. When the term registry has entries, they will be listed here.</p></div>`;
    }
    const row = (t) => `<dt><a href="${esc(t.url)}">${esc(t.label)}</a></dt>`
        + (t.summary ? `<dd>${esc(t.summary)}${t.site ? ` <span class="muted">(${esc(t.site)})</span>` : ''}</dd>` : (t.site ? `<dd class="muted">${esc(t.site)}</dd>` : ''))
        + (t.aliases && t.aliases.length ? `<dd class="muted">Also called: ${esc(t.aliases.join(', '))}</dd>` : '');
    return `<div class="mm-wrap mm-page-pad mm-narrow"><h1>Glossary</h1>
<p class="muted">${terms.length} term${terms.length === 1 ? '' : 's'} OpenVibe links to, from the network registry${version ? ` (version ${esc(version)})` : ''}. Each one links to the best page for it: a site, a docs section, a tool or a wiki article.</p>
<nav aria-label="Glossary sections"><ul>${ordered.map(([k, label]) => `<li><a href="#glossary-${esc(k)}">${esc(label)} (${byKind.get(k).length})</a></li>`).join('')}</ul></nav>
${ordered.map(([k, label]) => `<section><h2 id="glossary-${esc(k)}">${esc(label)}</h2><dl>${byKind.get(k).map(row).join('')}</dl></section>`).join('\n')}</div>`;
}

function createPageRoutes(ctx) {
    const { config, s, entries } = ctx;
    const r = asyncRouter();
    r.use(express.urlencoded({ extended: false, limit: '64kb' }));
    const base = () => String(config.baseUrl).replace(/\/+$/, '');
    const page = (req, res, o, status = 200) => send(res, status, { viewer: req.viewer, config, path: req.originalUrl, ...o });
    const signedIn = (req) => req.viewer && req.viewer.kind === 'user' && req.viewer.subject;
    const staffViewer = (req) => isStaff(req.viewer);
    const signInPrompt = (what, next) => html`<div class="notice">${what} <a href="/auth/login?next=${encodeURIComponent(next)}">Sign in with OpenVibe</a>.</div>`;
    const notFromHere = (req, res) => page(req, res, { title: 'Not from this site', body: raw(html`<div class="mm-wrap mm-page-pad mm-narrow"><div class="mm-empty"><h1>That came from somewhere else</h1><p class="mm-muted">Use the form on <a href="/">OpenVibe.Meme</a>.</p></div></div>`) }, 403);

    async function counts() {
        const rows = await s.db.many("SELECT COUNT(*)::int AS entries, (SELECT COUNT(*)::int FROM meme_citations c JOIN meme_entries e ON e.id = c.entry_id WHERE e.visibility = 'public' AND e.scope = 'internet') AS citations FROM meme_entries WHERE visibility = 'public' AND scope = 'internet'");
        return rows[0] || { entries: 0, citations: 0 };
    }

    // ── Home ─────────────────────────────────────────────────
    r.get('/', async (req, res) => {
        const { week } = currentWeek(s.now());
        const [trendResult, weekOut, c, templatesToday] = await Promise.all([
            entries.list({ limit: 8, scope: 'internet', sort: 'top', window: 'week' }),
            entries.week({ week }), counts(), entries.trendingTemplates(6),
        ]);
        const trending = trendResult.entries || [];
        const feature = null;
        return page(req, res, {
            index: true, cache: PUBLIC_CACHE, agentLayer: true,
            title: null,
            description: 'Explore an open meme encyclopedia with cited origins and remixes; make a meme with draggable text, stickers, AI caption ideas, and PNG/GIF/MP4 downloads.',
            jsonLd: homeJsonLd(config),
            body: raw(views.home({ trending, week: weekOut, counts: c, feature, templatesToday })),
        });
    });

    // ── Public meme library ─────────────────────────────────
    async function browsePage(req, res) {
        const filters = {
            q: String(req.query.q || '').trim().slice(0, 120),
            scope: req.query.scope === 'internet' ? 'internet' : null,
            kind: ['classic', 'format', 'meme'].includes(req.query.kind) ? req.query.kind : null,
            sort: req.query.sort === 'top' ? 'top' : 'newest',
        };
        const result = await entries.list({ ...filters, limit: 50 });
        const invalid = result.error || null;
        const rows = invalid ? [] : result.entries;
        const label = filters.q ? `Search: ${filters.q}` : filters.scope || filters.kind || filters.sort === 'top' ? 'Explore internet memes' : 'Explore memes';
        return page(req, res, {
            index: !filters.q && !invalid,
            cache: PUBLIC_CACHE,
            agentLayer: !filters.q && !invalid,
            title: label,
            description: 'Browse an open meme encyclopedia with researched origins, spread, variations, examples, and reusable templates.',
            jsonLd: [seo.jsonLd.webPage({ name: label, url: `${base()}/browse`, description: 'Explore researched internet memes and formats.', siteUrl: base() })],
            body: raw(views.browse({ entries: rows, filters, error: invalid })),
        });
    }
    r.get(['/browse', '/search'], browsePage);
    r.get('/memes', (req, res) => res.redirect(301, '/browse?scope=internet'));

    // ── One entry ────────────────────────────────────────────
    /** A search result and share-card line: the entry's own summary or first use, cut at a word to 155 characters. */
    function metaDescription(e, citations = []) {
        const origin = citations.find((c) => c.role === 'origin') || citations[0] || null;
        const own = [e.summary, origin && origin.quote_text]
            .map((v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''))
            .find((v) => v.length >= 40);
        if (!own) return `${e.title}: where the joke started, how it spread, and every use on OpenVibe.`;
        if (own.length <= 155) return own;
        const cut = own.slice(0, 154);
        const at = cut.lastIndexOf(' ');
        return `${(at > 40 ? cut.slice(0, at) : cut).replace(/[\s,;:.!?-]+$/, '')}…`;
    }

    async function entryPage(req, res, { problem = null } = {}) {
        const slug = String(req.params.slug || '');
        const staff = staffViewer(req);
        const row = await entries.bySlug(slug);
        if (!row || (row.visibility === 'hidden' && !staff)) {
            // A merged entry's old slug (or id) answers 301 to the entry it was merged into, so an old link lands
            // on the live page instead of a 404. A hidden candidate that reused the merged slug must not mask it.
            const redirect = await entries.redirectFor(slug);
            if (redirect) {
                const target = await entries.byId(redirect.to_entry_id);
                if (target && (target.visibility === 'public' || staff)) return res.redirect(301, `/m/${encodeURIComponent(target.slug)}`);
            }
        }
        if (!row || (row.visibility === 'hidden' && !staff)) return notFound(req, res);
        // OpenVibe-only catchphrases are not encyclopedia entries; retire their old public pages.
        if (row.scope === 'openvibe') return res.redirect(301, '/');
        const detail = await entries.detail(row, { staff });
        const citations = detail.citations;
        const e = detail;
        const description = metaDescription(e, citations);
        const jsonLd = [seo.jsonLd.webPage({
            name: e.title,
            url: `${base()}/m/${e.slug}`,
            description,
            siteUrl: base(),
        }), { '@context': 'https://schema.org', '@type': 'CreativeWork', name: e.title, description,
            url: `${base()}/m/${e.slug}`, dateCreated: e.first_seen_at ? views.knownDate(e.first_seen_at) : undefined,
            keywords: Array.isArray(e.labels) ? e.labels.join(', ') : undefined }];
        return page(req, res, {
            index: e.visibility === 'public',
            agentLayer: e.visibility === 'public',
            cache: e.visibility === 'public' ? PUBLIC_CACHE : null,
            title: e.title,
            description,
            jsonLd,
            body: raw(views.entry({ e, citations, signedIn: Boolean(signedIn(req)), staff, reported: req.query.reported === '1', problem,
                share: { url: `${base()}/m/${e.slug}`, image: social.url('meme') } })),
        });
    }
    r.get('/m/:slug', (req, res) => entryPage(req, res));

    r.post('/m/:slug/report', async (req, res) => {
        if (!signedIn(req)) return res.redirect(303, `/auth/login?next=${encodeURIComponent(`/m/${req.params.slug}`)}`);
        if (!sameOrigin(req, config.baseUrl)) return notFromHere(req, res);
        const row = await entries.bySlug(String(req.params.slug || ''));
        if (!row || row.visibility !== 'public') return notFound(req, res);
        const b = req.body || {};
        const kind = b.kind === 'takedown' || b.kind === 'correction' ? b.kind : null;
        if (!kind) return entryPage(req, res, { problem: 'Choose a takedown or a correction.' });
        const reason = String(b.reason == null ? '' : b.reason).replace(/\s+/g, ' ').trim();
        if (reason.length < 3 || reason.length > 2000) return entryPage(req, res, { problem: 'The reason must be 3 to 2000 characters.' });
        const note = b.note == null || b.note === '' ? null : String(b.note).trim().slice(0, 4000);
        const out = await entries.createReport({ entryId: row.id, subject: req.viewer.subject, kind, reason, note });
        if (!out.ok) return entryPage(req, res, { problem: out.message || 'That report could not be saved.' });
        return res.redirect(303, `/m/${encodeURIComponent(row.slug)}?reported=1`);
    });

    // ── Meme of the week ────────────────────────────────────
    r.get('/week', async (req, res) => {
        const { week } = currentWeek(s.now());
        const subject = signedIn(req) ? req.viewer.subject : null;
        const out = await entries.week({ week, subject });
        return page(req, res, {
            index: true, cache: PUBLIC_CACHE, agentLayer: true,
            title: 'Meme of the week',
            description: 'This ISO week’s candidates for meme of the week and the people’s vote.',
            body: raw(views.week({ out, signedIn: Boolean(subject), voted: req.query.voted === '1', error: req.query.error === '1' })),
        });
    });

    r.post('/week/vote', async (req, res) => {
        if (!signedIn(req)) return res.redirect(303, '/auth/login?next=%2Fweek');
        if (!sameOrigin(req, config.baseUrl)) return notFromHere(req, res);
        const entryId = req.body && typeof req.body.entry_id === 'string' ? req.body.entry_id.trim() : '';
        if (!entryId) return res.redirect(303, '/week?error=1');
        const { week } = currentWeek(s.now());
        const out = await entries.castVote({ subject: req.viewer.subject, entryId, week });
        return res.redirect(303, out.ok ? '/week?voted=1' : '/week?error=1');
    });

    // ── The caption generator ───────────────────────────────
    const LINES = [1, 2, 3, 4];
    function makeValues(src = {}) {
        let editor = {};
        if (typeof src.editor_state === 'string' && src.editor_state.length <= 8192) { try { editor = JSON.parse(src.editor_state); } catch {} }
        const v = { template_id: src.template_id, visibility: src.visibility || 'public', editor_state: JSON.stringify(editor && typeof editor === 'object' && !Array.isArray(editor) ? editor : {}) };
        for (const i of LINES) v[`line${i}`] = String(src[`line${i}`] == null ? '' : src[`line${i}`]).slice(0, 120);
        return v;
    }
    async function renderMake(req, res, { values = {}, problem = null, status = 200 } = {}) {
        const templates = await entries.templates();
        const initial = templates.find((t) => t.id === 'tpl_classic') || templates.find((t) => Number(t.box_count) >= 2) || templates[0] || null;
        const chosen = templates.find((t) => t.id === values.template_id) || initial;
        const previewLines = LINES.map((i) => String(values[`line${i}`] || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
        const preview = chosen && previewLines.length ? { template: chosen, lines: previewLines } : null;
        return page(req, res, {
            index: true, cache: PUBLIC_CACHE, agentLayer: true,
            title: 'Make a meme',
            description: 'Make a meme with movable text, crop and style controls, emoji stickers, optional AI caption ideas, and PNG/GIF/MP4 export.',
            body: raw(views.make({ templates, values: { ...values, template_id: chosen ? chosen.id : '' }, preview, signedIn: Boolean(signedIn(req)), problem })),
            upload: true,
        }, status);
    }
    r.get('/make', async (req, res) => {
        if (!req.query.picture) return renderMake(req, res, { values: makeValues(req.query) });
        const slug = String(req.query.picture);
        if (!/^[2-9a-km-zA-HJ-NP-Z]{8}$/.test(slug)) return page(req, res, { title:'Not found', body:html`<h1>No such picture</h1>` },404);
        if (!signedIn(req)) return page(req,res,{title:'Make a meme',body:signInPrompt('Sign in to open your Pics picture.', `/make?picture=${slug}`)},401);
        return page(req,res,{title:'Make a meme from Pics',cache:'private, no-store',body:html`<section class="mm-wrap mm-narrow"><h1>Make a meme from your picture</h1><img src="/api/v1/pics/${slug}/preview" alt="Your selected picture" width="600" class="mm-pics-source"><form class="mm-form" method="post" action="/api/v1/pics/${slug}/render"><label>Top caption<input name="top" maxlength="120"></label><label>Bottom caption<input name="bottom" maxlength="120"></label><button class="mm-btn" type="submit">Download meme PNG</button></form><p>Your original stays unchanged. <a href="https://openvibe.pics/i/${slug}">Back to picture</a></p></section>`});
    });
    r.post('/make', async (req, res) => {
        if (!signedIn(req)) return page(req, res, { title: 'Make a caption', body: raw(views.signIn({ title: 'Make a caption', text: 'A saved caption belongs to your OpenVibe account, so you can find it later.', next: '/make' })) }, 401);
        if (!sameOrigin(req, config.baseUrl)) return notFromHere(req, res);
        const values = makeValues(req.body || {});
        const lines = LINES.map((i) => values[`line${i}`]).filter((l) => String(l).trim());
        const out = await entries.createCaption({ subject: req.viewer.subject, templateId: values.template_id, lines, visibility: values.visibility, editor: JSON.parse(values.editor_state || '{}') });
        if (!out.ok) return renderMake(req, res, { values, problem: out.message || 'That caption could not be saved.', status: out.status || 400 });
        return res.redirect(303, `/c/${encodeURIComponent(out.caption.id)}`);
    });

    // ── One saved caption ───────────────────────────────────
    r.get('/c/:id', async (req, res) => {
        const c = await entries.captionById(String(req.params.id || ''));
        if (!c) return notFound(req, res);
        const mine = Boolean(signedIn(req) && req.viewer.subject === c.subject);
        if (c.visibility === 'hidden' && !mine && !staffViewer(req)) return notFound(req, res);
        const template = await entries.templateById(c.template_id);
        return page(req, res, {
            index: c.visibility === 'public',
            agentLayer: c.visibility === 'public',
            cache: c.visibility === 'public' ? PUBLIC_CACHE : null,
            title: template ? `A caption on ${template.name}` : 'A saved caption',
            description: c.lines.join(' / ').slice(0, 160),
            body: raw(views.caption({ caption: c, template, mine, share: { url: `${base()}/c/${c.id}` } })),
        });
    });

    // /glossary (plan-link-graph-1218 piece 7): the network term registry rendered as this site's own
    // glossary page. The client caches by TTL and serves its last good entry on a failed refresh; with
    // nothing cached a registry outage answers an honest 503 instead of inventing terms.
    const termsClient = require('../clients/terms').createTermsClient({ networkUrl: config.networkUrl });
    r.get('/glossary', async (req, res) => {
        let data;
        try { data = await termsClient.list(); }
        catch { return page(req, res, { index: false, title: 'Glossary unavailable', body: raw(html`<div class="mm-wrap mm-page-pad mm-narrow"><div class="mm-empty"><h1>Glossary unavailable</h1><p>The network term registry could not be read just now. Please try again in a few minutes.</p></div></div>`) }, 503); }
        return page(req, res, {
            index: true, cache: PUBLIC_CACHE, title: 'Glossary',
            description: 'Every term OpenVibe links to, from the network term registry: sites, concepts, products, services and features.',
            jsonLd: [seo.jsonLd.itemList('OpenVibe glossary', data.terms.slice(0, 50).map((term) => ({ name: term.label, url: term.url })), { url: `${base()}/glossary` })],
            body: raw(glossaryPage(data)),
        });
    });

    // ── Developers ──────────────────────────────────────────
    r.get('/developers', (req, res) => page(req, res, {
        index: true, cache: PUBLIC_CACHE, agentLayer: true,
        title: 'The OpenVibe.Meme API',
        description: 'The JSON API, the Search document and the public sources the importer reads.',
        jsonLd: [seo.jsonLd.webPage({ name: 'The OpenVibe.Meme API', url: `${base()}/developers`, description: 'The JSON API, the Search document and the public sources the importer reads.', siteUrl: base() })],
        body: raw(views.developers()),
    }));

    // ── Discovery ───────────────────────────────────────────
    r.use(createDiscoveryRoutes(ctx));

    function notFound(req, res) {
        return page(req, res, { title: 'Not found', body: raw(views.notFound()) }, 404);
    }

    return r;
}

module.exports = { createPageRoutes, glossaryPage };
