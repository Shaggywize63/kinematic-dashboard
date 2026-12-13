/** @type {import('next').NextConfig} */

// Security headers. Conservative CSP that doesn't break Next.js (it
// still needs 'unsafe-inline' for hydration markers and 'unsafe-eval'
// for the dev runtime) but tightens the highest-impact directives:
//
//   object-src 'none'        — kills Flash/Java/applets, common XSS sinks
//   base-uri 'self'          — stops <base href> takeover
//   frame-ancestors 'none'   — clickjacking guard
//   connect-src allowlist    — limits where an injected script can
//                              exfiltrate data (defaults assume
//                              Supabase + the backend API origin)
//
// To tighten further once we've verified nothing trips:
//   1. flip 'unsafe-eval' off in production (Next 14+ supports nonces)
//   2. add `report-uri` + monitor for legitimate sources we missed
//   3. switch back to 'self' on `default-src` after auditing img/font.
const SUPABASE_HOST = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
// Second Supabase project (multi-project routing) — its realtime websocket +
// REST must be reachable, so allowlist it in connect-src too. Blank when unset.
const KINEMATIC_SUPABASE_HOST = (process.env.NEXT_PUBLIC_KINEMATIC_SUPABASE_URL || '').replace(/\/+$/, '');
const API_HOST      = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/+$/, '');

// Supabase Realtime uses a WebSocket to the same project host. Allowlist the
// exact wss:// origins instead of a blanket `wss:` scheme-wildcard (which,
// together with a trailing `https:`, let an injected script exfiltrate to ANY
// host — defeating the whole point of connect-src). SECURITY_AUDIT_2026-07.md W-3.
const toWss = (h) => (h ? h.replace(/^https:\/\//, 'wss://') : '');
const SUPABASE_WSS = toWss(SUPABASE_HOST);
const KINEMATIC_SUPABASE_WSS = toWss(KINEMATIC_SUPABASE_HOST);

// Google Maps JS (address autocomplete on the lead form) loads its script from
// maps.googleapis.com, pulls map/marker assets from maps.gstatic.com, and makes
// Places XHRs to maps.googleapis.com — all three must be allowlisted or the CSP
// blocks the <script> with a net::ERR_BLOCKED_BY_CSP ("Could not load Google
// Maps").
const GOOGLE_MAPS = 'https://maps.googleapis.com https://maps.gstatic.com';
// Google Fonts: the stylesheet is fetched from fonts.googleapis.com (style-src)
// and the font files from fonts.gstatic.com (font-src). Without these the CSP
// refuses the <link> and the app falls back to system fonts.
const GOOGLE_FONTS_CSS = 'https://fonts.googleapis.com';
const GOOGLE_FONTS_FILES = 'https://fonts.gstatic.com';

const csp = [
  `default-src 'self'`,
  `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${GOOGLE_MAPS}`,
  `style-src 'self' 'unsafe-inline' ${GOOGLE_FONTS_CSS}`,
  `img-src 'self' data: blob: https:`,
  `font-src 'self' data: ${GOOGLE_FONTS_FILES}`,
  `connect-src 'self' ${SUPABASE_HOST} ${KINEMATIC_SUPABASE_HOST} ${API_HOST} https://api.anthropic.com ${GOOGLE_MAPS} ${SUPABASE_WSS} ${KINEMATIC_SUPABASE_WSS}`.replace(/\s+/g, ' ').trim(),
  `frame-ancestors 'none'`,
  `frame-src 'self'`,
  `object-src 'none'`,
  `base-uri 'self'`,
  `form-action 'self'`,
].join('; ');

const securityHeaders = [
  // Strict-Transport-Security — force HTTPS for a year and include
  // subdomains. Safe to set unconditionally; behind any proxy that
  // terminates TLS the header still applies to the user agent.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  // X-Frame-Options is redundant with frame-ancestors 'none' but
  // doesn't hurt for old browsers.
  { key: 'X-Frame-Options', value: 'DENY' },
  // X-Content-Type-Options stops MIME-sniffing-based XSS on uploaded
  // files served back through our domain.
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Referrer-Policy — same-origin keeps the referrer for our own
  // analytics but strips it on outbound clicks.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Permissions-Policy — deny the most dangerous browser APIs by
  // default; surface a per-app override later if a feature needs them.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self), payment=()' },
  { key: 'Content-Security-Policy', value: csp },
  // X-DNS-Prefetch-Control — keep prefetch off, prevents DNS leak.
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
];

const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Source maps off in the production browser bundle so attackers
  // can't trivially reverse-engineer the auth + rendering logic.
  productionBrowserSourceMaps: false,
  // The app never uses next/image, so turn the built-in image optimizer
  // (/_next/image) off. It is unauthenticated, and recent Next.js advisories
  // (SVG/AVIF RCE, DoS, disk-cache growth) all live in it. No page changes.
  images: { unoptimized: true },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
    ];
  },
  async rewrites() {
    // Outbound emails embed their open-pixel, click-redirect and one-click
    // unsubscribe beacons as dashboard-host URLs (nicer / more trusted to
    // recipients than the raw API host). The handlers themselves live on the
    // backend API, and this app calls the API cross-origin via NEXT_PUBLIC_API_URL
    // — it does NOT proxy /api/v1 — so those beacons would 404 on the dashboard
    // and opens/clicks/unsubscribes would never record (analytics stuck at 0).
    // Proxy ONLY those three public, unauthenticated paths through to the API so
    // tracking works while the pretty dashboard URL stays in the email. No-op if
    // the API host isn't configured at build time.
    if (!API_HOST) return [];
    return [
      { source: '/api/v1/crm/emails/track/:path*', destination: `${API_HOST}/api/v1/crm/emails/track/:path*` },
      { source: '/api/v1/crm/unsubscribe',          destination: `${API_HOST}/api/v1/crm/unsubscribe` },
    ];
  },
};

export default nextConfig;
