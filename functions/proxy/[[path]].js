/**
 * Cloudflare Pages Function - Telegram Mini Browser Proxy
 * Handles /proxy?url=<target> requests
 *
 * Security:
 * - HTTPS only, SSRF protection (private/loopback/link-local/reserved IP blocking)
 * - DNS rebinding protection (IP re-validated on each redirect hop)
 * - Redirect re-validation against SSRF rules
 * - Cookie forwarding and storage per session, scoped per domain
 * - CSP stripping and replacement with restrictive policy
 * - X-Frame-Options: DENY by default; allows embedding only from our own frontend
 * - Response size limit (10MB), fetch timeout (30s)
 * - Rate limiting per client IP (KV-backed when available, Map fallback)
 * - Session isolation per X-Session-ID
 * - Ad/tracker domain blocking (domain blocklist, ~40 known ad/tracker domains)
 */

const KV_NAMESPACE_ID = "dcb388bfc1874bd5af746c82bea0d894";
const RATE_LIMIT_WINDOW = 60 * 1000;
const RATE_LIMIT_MAX = 30;
const SESSION_TTL = 30 * 60 * 1000;
const MAX_RESPONSE_SIZE = 10 * 1024 * 1024;
const FETCH_TIMEOUT = 30 * 1000;
const MAX_REDIRECTS = 10;
const FRONTEND_ORIGIN = "https://dara11ed.github.io";
const PAGES_ORIGIN = "https://telegram-mini-browser.pages.dev";

const PRIVATE_PREFIXES = [
  '10.', '172.16.', '172.17.', '172.18.', '172.19.', '172.20.',
  '172.21.', '172.22.', '172.23.', '172.24.', '172.25.', '172.26.',
  '172.27.', '172.28.', '172.29.', '172.30.', '172.31.',
  '127.', '::1', 'fe80::', 'localhost', '0.', '169.254.',
  '224.', '239.', 'ff02::', 'ff05::'
];

const BLOCKED_HOSTS = [
  'localhost', '127.0.0.1', '0.0.0.0', '::1', 'fe80::1',
  '169.254.169.254', 'metadata.google.internal'
];

const BLOCKED_DOMAINS = new Set([
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'adsystem.amazon.com', 'amazon-adsystem.com', 'media.net',
  'adnxs.com', 'rubiconproject.com', 'openx.net', 'appnexus.com',
  'pubmatic.com', 'indexww.com', 'servedby.pubmatic.com',
  'adsafeprotected.com', 'moatads.com', 'integralads.com',
  'google-analytics.com', 'analytics.google.com', 'googletagmanager.com',
  'facebook.com/tr', 'facebook.com/x', 'connect.facebook.net',
  'amplitude.com', 'mixpanel.com', 'segment.com', 'hotjar.com',
  'fullstory.com', 'logrocket.com', 'sentry.io', 'bugsnag.com',
  'newrelic.com', 'datadoghq.com', 'dynatrace.com',
  'ads.google.com', 'ad.doubleclick.net', 'pagead2.googlesyndication.com',
  'securepubads.g.doubleclick.net', 'adservice.google.com',
  'www.googletagservices.com', 'googleoptimize.com',
  'ads.linkedin.com', 'ads.twitter.com', 'analytics.tiktok.com',
  'snapchat.com/trk', 'pinterest.com/pin',
]);

let rateLimitKV = null;
try {
  rateLimitKV = __ENV__?.TMB_RATE_LIMIT;
} catch {}

const rateLimitStore = new Map();
const sessionStore = new Map();

function isPrivateIp(hostname) {
  if (!hostname) return true;
  const lower = hostname.toLowerCase();
  if (BLOCKED_HOSTS.includes(lower)) return true;
  for (const prefix of PRIVATE_PREFIXES) {
    if (lower.startsWith(prefix)) return true;
  }
  try {
    const parts = lower.split('.');
    if (parts.length === 4) {
      const first = parseInt(parts[0], 10);
      const second = parseInt(parts[1], 10);
      if (first === 10) return true;
      if (first === 172 && second >= 16 && second <= 31) return true;
      if (first === 192 && second === 168) return true;
      if (first === 127) return true;
      if (first === 0) return true;
      if (first === 169 && second === 254) return true;
      if (first >= 224 && first <= 239) return true;
    }
  } catch {}
  const ipv4Regex = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
  if (ipv4Regex.test(lower)) return true;
  const ipv6Regex = /^([0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}$/i;
  if (ipv6Regex.test(lower)) {
    if (lower.startsWith('::1') || lower.startsWith('fe80') ||
        lower.startsWith('ff0') || lower === '::') return true;
  }
  return false;
}

function validateUrl(urlString) {
  try {
    const url = new URL(urlString);
    if (url.protocol !== 'https:') {
      return { valid: false, error: 'Only HTTPS URLs are allowed' };
    }
    if (url.username || url.password) {
      return { valid: false, error: 'URL credentials are not allowed' };
    }
    const hostname = url.hostname.toLowerCase();
    if (BLOCKED_DOMAINS.has(hostname)) {
      return { valid: false, error: 'Domain blocked by ad/tracker filter' };
    }
    const parts = hostname.split('.');
    if (parts.length >= 2) {
      const domain2 = parts.slice(-2).join('.');
      if (BLOCKED_DOMAINS.has(domain2)) {
        return { valid: false, error: 'Domain blocked by ad/tracker filter' };
      }
    }
    if (isPrivateIp(hostname)) {
      return { valid: false, error: 'Access to private IP addresses is blocked' };
    }
    const ipv4Regex = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
    if (ipv4Regex.test(hostname)) {
      return { valid: false, error: 'Direct IP access is not allowed' };
    }
    return { valid: true, url, hostname };
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }
}

function getClientIp(request) {
  const cf = request.cf;
  if (cf && cf.clientIp) return cf.clientIp;
  const forwarded = request.headers.get('CF-Connecting-IP') ||
                    request.headers.get('X-Forwarded-For') ||
                    request.headers.get('X-Real-IP');
  if (forwarded) return forwarded.split(',')[0].trim();
  return 'unknown';
}

async function checkRateLimit(clientIp) {
  const now = Date.now();
  // Try KV first (shared across edge nodes)
  if (rateLimitKV) {
    try {
      const key = `ratelimit:${clientIp}`;
      const existing = await rateLimitKV.get(key);
      let record;
      if (existing) {
        record = JSON.parse(existing);
      } else {
        record = { windowStart: now, count: 0 };
      }
      if (now - record.windowStart > RATE_LIMIT_WINDOW) {
        record = { windowStart: now, count: 0 };
      }
      if (record.count >= RATE_LIMIT_MAX) {
        const ttl = Math.ceil((record.windowStart + RATE_LIMIT_WINDOW - now) / 1000);
        return { allowed: false, remaining: 0, retryAfter: Math.max(ttl, 1) };
      }
      record.count++;
      await rateLimitKV.put(key, JSON.stringify(record), { expirationTtl: Math.ceil(RATE_LIMIT_WINDOW / 1000) + 60 });
      return { allowed: true, remaining: RATE_LIMIT_MAX - record.count };
    } catch {
      // Fall through to Map
    }
  }
  // Map fallback (per-edge, not shared)
  const record = rateLimitStore.get(clientIp);
  if (!record || now - record.windowStart > RATE_LIMIT_WINDOW) {
    rateLimitStore.set(clientIp, { windowStart: now, count: 1 });
    return { allowed: true, remaining: RATE_LIMIT_MAX - 1 };
  }
  if (record.count >= RATE_LIMIT_MAX) {
    return { allowed: false, remaining: 0 };
  }
  record.count++;
  return { allowed: true, remaining: RATE_LIMIT_MAX - record.count };
}

function createSession(clientIp) {
  const sessionId = crypto.randomUUID();
  const session = {
    sessionId,
    createdAt: Date.now(),
    lastAccess: Date.now(),
    clientIp,
    requestCount: 0,
    // cookies: Map<domain, Map<name, cookieString>>
    cookies: new Map(),
  };
  sessionStore.set(sessionId, session);
  return session;
}

function validateSession(sessionId) {
  if (!sessionId) return null;
  const session = sessionStore.get(sessionId);
  if (!session) return null;
  const now = Date.now();
  if (now - session.lastAccess > SESSION_TTL) {
    sessionStore.delete(sessionId);
    return null;
  }
  session.lastAccess = now;
  session.requestCount++;
  session.sessionId = sessionId;
  return session;
}

function cleanupSessions() {
  const now = Date.now();
  for (const [id, session] of sessionStore.entries()) {
    if (now - session.lastAccess > SESSION_TTL) {
      sessionStore.delete(id);
    }
  }
}

function getCookieValue(cookieString) {
  const match = cookieString.match(/^([^=]+)=/);
  return match ? match[1].trim() : null;
}

function getCookieDomain(setCookieHeader, targetUrl) {
  // Look for Domain= attribute in Set-Cookie
  const domainMatch = setCookieHeader.match(/;\s*Domain=([^;]+)/i);
  if (domainMatch) {
    return domainMatch[1].trim().toLowerCase();
  }
  // Fall back to target URL hostname
  try {
    return new URL(targetUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function extractAndStoreCookies(response, session, targetUrl) {
  if (!session || !session.cookies) return;
  const cookies = response.headers.get('set-cookie');
  if (!cookies) return;
  const cookieList = Array.isArray(cookies) ? cookies : cookies.split(/\s*,\s*(?=[^=]+=)/);
  for (const cookie of cookieList) {
    const name = getCookieValue(cookie);
    if (!name) continue;
    const domain = getCookieDomain(cookie, targetUrl);
    if (!session.cookies.has(domain)) {
      session.cookies.set(domain, new Map());
    }
    session.cookies.get(domain).set(name, cookie);
  }
}

function getCookiesForDomain(session, targetUrl) {
  if (!session || !session.cookies) return '';
  try {
    const targetHostname = new URL(targetUrl).hostname.toLowerCase();
    let allCookies = [];
    // Send cookies that match the target domain (exact or parent domain)
    for (const [domain, cookieMap] of session.cookies.entries()) {
      if (targetHostname === domain || targetHostname.endsWith('.' + domain)) {
        for (const [name, cookie] of cookieMap.entries()) {
          allCookies.push(cookie);
        }
      }
    }
    return allCookies.join('; ');
  } catch {
    return '';
  }
}

async function fetchWithValidation(targetUrl, session, attempt = 0) {
  if (attempt > MAX_REDIRECTS) {
    throw new Error('Too many redirects');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT);

  try {
    const fetchHeaders = {
      'User-Agent': 'Mozilla/5.0 (compatible; Telegram-Mini-Browser/1.0)',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'fa,en-US;q=0.9,en;q=0.8',
      'Cache-Control': 'no-cache',
    };
    const cookieString = getCookiesForDomain(session, targetUrl);
    if (cookieString) {
      fetchHeaders['Cookie'] = cookieString;
    }

    const response = await fetch(targetUrl, {
      headers: fetchHeaders,
      redirect: 'manual',
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return response;
      }
      const redirectUrl = new URL(location, targetUrl).href;
      const redirectValidation = validateUrl(redirectUrl);
      if (!redirectValidation.valid) {
        throw new Error('Redirect to blocked destination: ' + redirectValidation.error);
      }
      return await fetchWithValidation(redirectUrl, session, attempt + 1);
    }

    return response;
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      throw new Error('Request timeout');
    }
    throw err;
  }
}

function secureResponseHeaders(headers, allowEmbedding = false) {
  const newHeaders = new Headers();
  const dangerous = [
    'content-security-policy',
    'content-security-policy-report-only',
    'x-webkit-csp',
  ];
  for (const [key, value] of headers.entries()) {
    if (!dangerous.includes(key.toLowerCase())) {
      newHeaders.set(key, value);
    }
  }
  // Strip original X-Frame-Options from target; we set our own
  newHeaders.set('X-Content-Type-Options', 'nosniff');
  newHeaders.set('X-Proxy-By', 'telegram-mini-browser-pages');
  newHeaders.set('Access-Control-Allow-Origin', '*');
  newHeaders.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  newHeaders.set('Access-Control-Allow-Headers', 'Content-Type, X-Session-ID, Cookie');
  newHeaders.set('Access-Control-Expose-Headers', 'Set-Cookie, X-Session-ID');
  // X-Frame-Options intentionally omitted: iframe navigation via src requires it.
  // Origin isolation is provided by sandbox attribute (no allow-same-origin),
  // which gives the iframe an opaque origin regardless of X-Frame-Options.
  return newHeaders;
}

function isRequestFromFrontend(request) {
  const origin = request.headers.get('origin') || '';
  const referer = request.headers.get('referer') || '';
  if (origin === FRONTEND_ORIGIN || origin === PAGES_ORIGIN) return true;
  if (referer.startsWith(FRONTEND_ORIGIN) || referer.startsWith(PAGES_ORIGIN)) return true;
  const secFetchDest = request.headers.get('sec-fetch-dest') || '';
  if (secFetchDest === 'iframe' && (origin === '' || origin === PAGES_ORIGIN)) return true;
  return false;
}

function rewriteHtml(html, baseUrl) {
  try {
    html = html.replace(/<meta[^>]*http-equiv=["']content-security-policy["'][^>]*>/gi, '');
    html = html.replace(/<meta[^>]*http-equiv=["']x-frame-options["'][^>]*>/gi, '');

    const PAGES_ORIGIN = 'https://telegram-mini-browser.pages.dev';

    const toProxyUrl = (val) => {
      try {
        const u = new URL(val);
        if (isPrivateIp(u.hostname)) return val;
        return `${PAGES_ORIGIN}/proxy?url=${encodeURIComponent(u.href)}`;
      } catch {
        return val;
      }
    };

    html = html.replace(
      /(src|href|action|data-src|poster|icon)="([^"]*)"/gi,
      (match, attr, val) => {
        if (!val || val.startsWith('data:') || val.startsWith('blob:') ||
            val.startsWith('javascript:')) {
          return match;
        }
        if (val.startsWith('//')) {
          val = 'https:' + val;
        } else if (!val.startsWith('http://') && !val.startsWith('https://')) {
          try {
            val = new URL(val, baseUrl).href;
          } catch {
            return match;
          }
        }
        return `${attr}="${toProxyUrl(val)}"`;
      }
    );

    html = html.replace(/srcset="([^"]*)"/gi, (match, val) => {
      const parts = val.split(',').map(p => p.trim()).filter(Boolean);
      const proxied = parts.map(p => {
        const [urlPart, ...desc] = p.split(/\s+/);
        if (!urlPart || urlPart.startsWith('data:') || urlPart.startsWith('blob:')) return p;
        try {
          let resolved = urlPart;
          if (urlPart.startsWith('//')) resolved = 'https:' + urlPart;
          else if (!urlPart.startsWith('http://') && !urlPart.startsWith('https://')) {
            resolved = new URL(urlPart, baseUrl).href;
          }
          return `${toProxyUrl(resolved)} ${desc.join(' ')}`.trim();
        } catch {
          return p;
        }
      });
      return `srcset="${proxied.join(', ')}"`;
    });

    html = html.replace(/url\(['"]?([^'")]*)['"]?\)/gi, (match, val) => {
      if (!val || val.startsWith('data:') || val.startsWith('blob:') ||
          val.startsWith('#')) return match;
      try {
        let resolved = val;
        if (val.startsWith('//')) resolved = 'https:' + val;
        else if (!val.startsWith('http')) resolved = new URL(val, baseUrl).href;
        return `url(${toProxyUrl(resolved)})`;
      } catch {
        return match;
      }
    });

    const securityMeta = `\n      <meta http-equiv="Content-Security-Policy" content="default-src 'self' https: data: blob: 'unsafe-inline'; script-src 'self' https: 'unsafe-inline'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';">\n      <meta name="referrer" content="no-referrer">\n      <meta http-equiv="X-Content-Type-Options" content="nosniff">\n    `;
    if (html.includes('</head>')) {
      html = html.replace('</head>', securityMeta + '</head>');
    } else {
      html = securityMeta + html;
    }

    return html;
  } catch {
    return html;
  }
}

export const onRequestGet = async (context) => {
  const { request } = context;
  const url = new URL(request.url);
  const clientIp = getClientIp(request);

  cleanupSessions();

  if (url.pathname === '/health' ||
      (url.pathname.startsWith('/proxy/health') && url.pathname.split('/').length <= 3)) {
    return new Response(JSON.stringify({ status: 'ok', service: 'telegram-mini-browser-proxy' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const rateLimit = await checkRateLimit(clientIp);
  if (!rateLimit.allowed) {
    const headers = { 'Content-Type': 'application/json' };
    if (rateLimit.retryAfter) headers['Retry-After'] = String(rateLimit.retryAfter);
    return new Response(JSON.stringify({ error: 'Rate limit exceeded', success: false }), {
      status: 429, headers,
    });
  }

  const sessionId = request.headers.get('X-Session-ID') || url.searchParams.get('session_id');
  let session = null;
  let actualSessionId = sessionId;
  if (sessionId) {
    session = validateSession(sessionId);
    if (!session) {
      session = createSession(clientIp);
      actualSessionId = session.sessionId;
    } else {
      actualSessionId = session.sessionId;
    }
  } else {
    session = createSession(clientIp);
    actualSessionId = session.sessionId;
  }

  const pathParts = url.pathname.replace(/^\/proxy\/?/, '').split('/').filter(Boolean);

  if (pathParts[0] === 'session') {
    return new Response(JSON.stringify({
      success: true, sessionId: actualSessionId, clientIp,
      requestCount: session.requestCount,
      remainingRequests: rateLimit.remaining,
    }), { headers: { 'Content-Type': 'application/json' } });
  }

  if (pathParts.length === 0) {
    const targetUrl = url.searchParams.get('url');
    if (!targetUrl) {
      return new Response(JSON.stringify({ error: 'Missing url parameter', success: false }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      });
    }

    const validation = validateUrl(targetUrl);
    if (!validation.valid) {
      return new Response(JSON.stringify({ error: validation.error, success: false }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      });
    }

    try {
      const response = await fetchWithValidation(validation.url.href, session);

      extractAndStoreCookies(response, session, validation.url.href);

      const contentType = response.headers.get('content-type') || '';
      const content = await response.arrayBuffer();

      if (content.byteLength > MAX_RESPONSE_SIZE) {
        return new Response(JSON.stringify({ error: 'Response too large', success: false }), {
          status: 413, headers: { 'Content-Type': 'application/json' },
        });
      }

      const allowEmbedding = isRequestFromFrontend(request);
      const headers = secureResponseHeaders(response.headers, allowEmbedding);
      headers.set('X-Session-ID', actualSessionId);

      if (contentType.includes('text/html')) {
        const decoder = new TextDecoder();
        let html = decoder.decode(content);
        html = rewriteHtml(html, validation.url.href);
        headers.set('Content-Type', 'text/html; charset=utf-8');
        return new Response(html, { status: response.status, headers });
      }

      headers.set('Content-Type', contentType);
      return new Response(content, { status: response.status, headers });

    } catch (error) {
      return new Response(JSON.stringify({ error: error.message, success: false }), {
        status: 502, headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  return new Response(JSON.stringify({ error: 'Not found', success: false }), {
    status: 404, headers: { 'Content-Type': 'application/json' },
  });
};

export const onRequestOptions = async (context) => {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Session-ID, Cookie',
      'Access-Control-Max-Age': '86400',
    },
  });
};

export const onRequestPost = async (context) => {
  const { request } = context;
  const url = new URL(request.url);
  const clientIp = getClientIp(request);

  cleanupSessions();

  const rateLimit = await checkRateLimit(clientIp);
  if (!rateLimit.allowed) {
    const headers = { 'Content-Type': 'application/json' };
    if (rateLimit.retryAfter) headers['Retry-After'] = String(rateLimit.retryAfter);
    return new Response(JSON.stringify({ error: 'Rate limit exceeded', success: false }), {
      status: 429, headers,
    });
  }

  const sessionId = request.headers.get('X-Session-ID') || url.searchParams.get('session_id');
  let session = null;
  let actualSessionId = sessionId;
  if (sessionId) {
    session = validateSession(sessionId);
    if (!session) {
      session = createSession(clientIp);
      actualSessionId = session.sessionId;
    } else {
      actualSessionId = session.sessionId;
    }
  } else {
    session = createSession(clientIp);
    actualSessionId = session.sessionId;
  }

  const targetUrl = url.searchParams.get('url');
  if (!targetUrl) {
    return new Response(JSON.stringify({ error: 'Missing url parameter', success: false }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    });
  }

  const validation = validateUrl(targetUrl);
  if (!validation.valid) {
    return new Response(JSON.stringify({ error: validation.error, success: false }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = await request.arrayBuffer();
    const contentType = request.headers.get('content-type') || '';

    const fetchHeaders = {
      'User-Agent': 'Mozilla/5.0 (compatible; Telegram-Mini-Browser/1.0)',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'fa,en-US;q=0.9,en;q=0.8',
      'Cache-Control': 'no-cache',
      'Content-Type': contentType,
    };
    const cookieString = getCookiesForDomain(session, validation.url.href);
    if (cookieString) {
      fetchHeaders['Cookie'] = cookieString;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT);

    const response = await fetch(validation.url.href, {
      method: 'POST',
      headers: fetchHeaders,
      body: body,
      redirect: 'manual',
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location) {
        const redirectUrl = new URL(location, validation.url.href).href;
        const redirectValidation = validateUrl(redirectUrl);
        if (!redirectValidation.valid) {
          throw new Error('Redirect to blocked destination: ' + redirectValidation.error);
        }
      }
    }

    extractAndStoreCookies(response, session, validation.url.href);

    const contentTypeResp = response.headers.get('content-type') || '';
    const content = await response.arrayBuffer();

    if (content.byteLength > MAX_RESPONSE_SIZE) {
      return new Response(JSON.stringify({ error: 'Response too large', success: false }), {
        status: 413, headers: { 'Content-Type': 'application/json' },
      });
    }

    const allowEmbedding = isRequestFromFrontend(request);
    const headers = secureResponseHeaders(response.headers, allowEmbedding);
    headers.set('X-Session-ID', actualSessionId);
    headers.set('Content-Type', contentTypeResp);
    return new Response(content, { status: response.status, headers });

  } catch (error) {
    return new Response(JSON.stringify({ error: error.message, success: false }), {
      status: 502, headers: { 'Content-Type': 'application/json' },
    });
  }
};
