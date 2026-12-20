'use strict';

/**
 * Server request analytics (plan-analytics-1219 P1): Meme's requests counted by openvibe-sdk/analytics
 * and delivered to Network's P1 ingest (POST /api/v1/analytics/ingest, the network.analytics.ingest
 * cap), like the search relay below: env-gated and created once at boot. Unset ANALYTICS_INGEST_URL
 * (tests, drills, not yet turned on) → null and nothing is mounted. Configured but half-set (no
 * 32-byte ANALYTICS_VISITOR_KEY, or no service token) → null with one warning: a service must never
 * fail to boot over counting, and a collector that cannot send is off, never silently dropping
 * events. Drill mode (config.drill) is always off, even when the env is inherited from a shared
 * file: a restore drill must stay dark. The collector itself never throws into a request, hashes
 * visitors with the daily-rotating key (never a raw address) and names no account on its own.
 * Turning it on for real is Claude's step: the ingest grant for Meme's principal in Network's
 * deployment config, then the env here.
 */
const { collect } = require('openvibe-sdk/analytics');
const { serviceAuth } = require('openvibe-contracts');

// The full route template for the analytics label: the mount prefix the collector cannot see
// (req.route.path is mount-relative for routers mounted with app.use(path, …)) plus the matched
// pattern. Grouped aliases (an array of paths on one route) resolve to the pattern actually
// requested. Agent-layer Markdown twins register no usable route pattern, so their three served
// forms (.md path, ?format=markdown, Accept: text/markdown) label from the twin path itself.
function routeLabel(req) {
    const mount = typeof req.baseUrl === 'string' ? req.baseUrl : '';
    let p = req.route?.path;
    if (Array.isArray(p)) {
        p = p.find((x) => typeof x === 'string' && x === req.path)
            || p.find((x) => typeof x === 'string' && x !== '*' && !x.includes(':'))
            || p.find((x) => typeof x === 'string' && x !== '*')
            || '';
    }
    if (typeof p === 'string' && p !== '*') {
        if (p === '/') return mount || '/';
        return mount + p;
    }
    const path = typeof req.path === 'string' && req.path ? req.path : null;
    if (!path) return null;
    if (path.endsWith('.md')) return path;
    const twinFormat = req.query && req.query.format === 'markdown';
    const twinAccept = typeof req.accepts === 'function' && req.accepts(['html', 'text/markdown']) === 'text/markdown';
    if (twinFormat || twinAccept) return `${path}.md`;
    return null;
}

function createAnalyticsCollector({ config, fetchImpl, log = console, env = process.env } = {}) {
    const ingestUrl = env.ANALYTICS_INGEST_URL || '';
    if (!ingestUrl) return null;
    if (config.drill) {
        log.warn('[Meme] analytics collector off: drill mode (inherited config must not collect during a restore drill)');
        return null;
    }
    try {
        const tokens = config.oauth.clientSecret && config.networkInternalUrl
            ? serviceAuth.createTokenClient({
                tokenUrl: `${config.networkInternalUrl}/oauth/token`, clientId: config.oauth.clientId,
                clientSecret: config.oauth.clientSecret, audience: 'openvibe.network',
                scope: 'network.analytics.ingest', fetchImpl,
            })
            : null;
        if (!tokens) {
            log.warn('[Meme] analytics collector off: no service token (OV_OAUTH_CLIENT_SECRET / Network internal URL unset), so nothing could be sent');
            return null;
        }
        let site = 'openvibe.meme';
        try { site = new URL(config.baseUrl).hostname || site; } catch { /* keep the canonical Meme host */ }
        return collect({
            ingestUrl, site, fetch: fetchImpl,
            visitorKey: env.ANALYTICS_VISITOR_KEY,
            // The app's trusted resolved address (trust proxy is configured on the app): two
            // ordinary visitors behind one proxy must not collapse into one visitor/session.
            clientIp: (req) => req.ip || null,
            describeRequest: (req) => ({ route: routeLabel(req) }),
            getServiceToken: async () => {
                const headers = await tokens.authHeaders();
                const m = /^Bearer (.+)$/.exec(headers.Authorization || '');
                if (!m) throw new Error('analytics service token unavailable');
                return m[1];
            },
        });
    } catch (e) {
        log.warn(`[Meme] analytics collector off: ${e.message} (set ANALYTICS_INGEST_URL and a 32-byte ANALYTICS_VISITOR_KEY to turn it on)`);
        return null;
    }
}

module.exports = { createAnalyticsCollector, routeLabel };
