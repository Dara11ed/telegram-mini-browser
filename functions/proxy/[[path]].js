/**
 * Cloudflare Pages Function - Proxy endpoint
 * Handles /proxy?url=<target> requests
 */

const PRIVATE_PREFIXES = [
  '10.', '172.16.', '172.17.', '172.18.', '172.19.', '172.20.',
  '172.21.', '172.22.', '172.23.', '172.24.', '172.25.', '172.26.',
  '172.27.', '172.28.', '172.29.', '172.30.', '172.31.',
  '127.', '::1', 'fe80::', 'localhost', '0.'
];

const BLOCKED_HOSTS = [
  'localhost', '127.0.0.1', '0.0.0.0', '::1', 'fe80::1'
];

const RATE_LIMIT_WINDOW = 60 * 1000;
const RATE_LIMIT_MAX = 30;
const SESSION_TTL = 30 * 60 * 1000;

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
    }
  } catch {}
  const ipv4Regex = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
  if (ipv4Regex.test(lower)) return true;
  return false;
}

function validateUrl(urlString) {
  try {
    const url = new URL(urlString);
    if (url.protocol !== 'https:') {
      return { valid: false, error: 'Only HTTPS URLs are allowed' };
    }
    const hostname = url.hostname;
    if (isPrivateIp(hostname)) {
      return { valid: false, error: 'Access to private IP addresses is blocked' };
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

function checkRateLimit(clientIp) {
  const now = Date.now();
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
  sessionStore.set(sessionId, {
    createdAt: Date.now(),
    lastAccess: Date.now(),
    clientIp,
    requestCount: 0,
  });
  return sessionId;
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
  return session;
}

function secureHtml(html, baseUrl) {
  try {
    html = html.replace(/<meta[^>]*http-equiv=["']content-security-policy["'][^>]*>/gi, '');
    const securityMeta = `
      <meta http-equiv="Content-Security-Policy" content="default-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; script-src 'self' https: 'unsafe-inline' 'unsafe-eval'; object-src 'none'; base-uri 'self'; frame-ancestors 'self';">
      <meta name="referrer" content="no-referrer">
      <meta http-equiv="X-Frame-Options" content="SAMEORIGIN">
      <meta http-equiv="X-Content-Type-Options" content="nosniff">
    `;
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
  
  if (url.pathname === '/health') {
    return new Response(JSON.stringify({ status: 'ok', service: 'telegram-mini-browser-proxy' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  const rateLimit = checkRateLimit(clientIp);
  if (!rateLimit.allowed) {
    return new Response(JSON.stringify({ error: 'Rate limit exceeded', success: false }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  const sessionId = request.headers.get('X-Session-ID') || url.searchParams.get('session_id');
  let session = null;
  if (sessionId) {
    session = validateSession(sessionId);
    if (!session) session = createSession(clientIp);
  } else {
    session = createSession(clientIp);
  }
  
  const pathParts = url.pathname.replace(/^\/proxy\/?/, '').split('/').filter(Boolean);
  
  // /proxy/health
  if (pathParts[0] === 'health') {
    return new Response(JSON.stringify({ status: 'ok', service: 'telegram-mini-browser-proxy' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  // /proxy/session
  if (pathParts[0] === 'session') {
    return new Response(JSON.stringify({
      success: true,
      sessionId,
      clientIp,
      requestCount: session?.requestCount || 0,
      remainingRequests: rateLimit.remaining,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  // /proxy?url=<target> or /proxy (no sub-path)
  if (pathParts.length === 0) {
    const targetUrl = url.searchParams.get('url');
    if (!targetUrl) {
      return new Response(JSON.stringify({ error: 'Missing url parameter', success: false }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    const validation = validateUrl(targetUrl);
    if (!validation.valid) {
      return new Response(JSON.stringify({ error: validation.error, success: false }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    try {
      const response = await fetch(validation.url.href, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; Telegram-Mini-Browser/1.0)',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'fa,en-US;q=0.9,en;q=0.8',
          'Cache-Control': 'no-cache',
        },
        redirect: 'follow',
      });
      
      const contentType = response.headers.get('content-type') || '';
      const content = await response.arrayBuffer();
      
      if (!response.ok) {
        return new Response(JSON.stringify({ error: `Remote server returned ${response.status}`, success: false }), {
          status: response.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      
      if (contentType.includes('text/html')) {
        const decoder = new TextDecoder();
        let html = decoder.decode(content);
        html = secureHtml(html, validation.url.href);
        
        return new Response(html, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'X-Proxy-By': 'telegram-mini-browser-pages',
            'X-Session-ID': sessionId,
            'Access-Control-Allow-Origin': '*',
            'X-Frame-Options': 'SAMEORIGIN',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      
      return new Response(content, {
        status: response.status,
        headers: {
          'Content-Type': contentType,
          'X-Proxy-By': 'telegram-mini-browser-pages',
          'X-Session-ID': sessionId,
          'Access-Control-Allow-Origin': '*',
        },
      });
      
    } catch (error) {
      return new Response(JSON.stringify({ error: error.message, success: false }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  return new Response(JSON.stringify({ error: 'Not found', success: false }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' },
  });
};
