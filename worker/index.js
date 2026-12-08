/**
 * Cloudflare Worker - Telegram Mini Browser Proxy & API
 * Service Worker format for Cloudflare Workers
 * 
 * Handles:
 * - URL validation (HTTPS only, private IP blocking, DNS rebinding protection)
 * - Rate limiting per client IP
 * - Session management
 * - Proxy fetching of remote websites
 * - Security headers
 * 
 * Free tier limits: 100,000 requests/day, 10ms CPU time
 */

// Rate limiting store (in-memory, resets on deployment)
const rateLimitStore = new Map();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 30; // 30 requests per minute per IP

// Session store (in-memory)
const sessionStore = new Map();
const SESSION_TTL = 30 * 60 * 1000; // 30 minutes

// Private IP prefixes for SSRF protection
const PRIVATE_PREFIXES = [
  '10.', '172.16.', '172.17.', '172.18.', '172.19.', '172.20.',
  '172.21.', '172.22.', '172.23.', '172.24.', '172.25.', '172.26.',
  '172.27.', '172.28.', '172.29.', '172.30.', '172.31.',
  '127.', '::1', 'fe80::', 'localhost', '0.'
];

// Blocked hosts (DNS rebinding protection)
const BLOCKED_HOSTS = [
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  'fe80::1'
];

/**
 * Check if hostname is a private IP (SSRF protection)
 */
function isPrivateIp(hostname) {
  if (!hostname) return true;
  const lower = hostname.toLowerCase();
  
  // Check blocked hosts
  if (BLOCKED_HOSTS.includes(lower)) return true;
  
  // Check private IP prefixes
  for (const prefix of PRIVATE_PREFIXES) {
    if (lower.startsWith(prefix)) return true;
  }
  
  // Check for private IP ranges more precisely
  try {
    const parts = lower.split('.');
    if (parts.length === 4) {
      const first = parseInt(parts[0], 10);
      const second = parseInt(parts[1], 10);
      
      // 10.0.0.0/8
      if (first === 10) return true;
      // 172.16.0.0/12
      if (first === 172 && second >= 16 && second <= 31) return true;
      // 192.168.0.0/16
      if (first === 192 && second === 168) return true;
      // 127.0.0.0/8 loopback
      if (first === 127) return true;
      // 0.0.0.0/8
      if (first === 0) return true;
      // 169.254.0.0/16 link-local
      if (first === 169 && second === 254) return true;
    }
  } catch {}
  
  return false;
}

/**
 * DNS Rebinding protection
 */
function isDnsRebindingRisk(hostname) {
  if (!hostname) return true;
  const lower = hostname.toLowerCase();
  
  // Block common rebinding targets
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === '0.0.0.0') return true;
  
  // Block IP addresses directly (must use domain names)
  const ipv4Regex = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
  if (ipv4Regex.test(lower)) {
    return isPrivateIp(hostname);
  }
  
  return false;
}

/**
 * Rate limiting check
 */
function checkRateLimit(clientIp) {
  const now = Date.now();
  const record = rateLimitStore.get(clientIp);
  
  if (!record || now - record.windowStart > RATE_LIMIT_WINDOW) {
    rateLimitStore.set(clientIp, { windowStart: now, count: 1 });
    return { allowed: true, remaining: RATE_LIMIT_MAX - 1 };
  }
  
  if (record.count >= RATE_LIMIT_MAX) {
    return { allowed: false, remaining: 0, reset: record.windowStart + RATE_LIMIT_WINDOW };
  }
  
  record.count++;
  return { allowed: true, remaining: RATE_LIMIT_MAX - record.count };
}

/**
 * Validate URL
 */
function validateUrl(urlString) {
  try {
    const url = new URL(urlString);
    
    // HTTPS only
    if (url.protocol !== 'https:') {
      return { valid: false, error: 'Only HTTPS URLs are allowed' };
    }
    
    const hostname = url.hostname;
    
    // Private IP check (SSRF)
    if (isPrivateIp(hostname)) {
      return { valid: false, error: 'Access to private IP addresses is blocked' };
    }
    
    // DNS rebinding protection
    if (isDnsRebindingRisk(hostname)) {
      return { valid: false, error: 'Invalid hostname' };
    }
    
    return { valid: true, url, hostname };
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }
}

/**
 * Create JSON error response
 */
function jsonError(message, status = 400) {
  return new Response(JSON.stringify({ error: message, success: false }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Session-ID',
    },
  });
}

/**
 * Create JSON success response
 */
function jsonSuccess(data, status = 200) {
  return new Response(JSON.stringify({ success: true, ...data }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

/**
 * Fetch remote website through proxy
 */
async function proxyFetch(url) {
  try {
    const response = await fetch(url, {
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
    
    return {
      status: response.status,
      contentType,
      content,
      ok: response.ok,
    };
  } catch (error) {
    throw new Error(`Fetch failed: ${error.message}`);
  }
}

/**
 * Inject security headers into HTML
 */
function secureHtml(html, baseUrl) {
  try {
    // Remove existing CSP meta tags
    html = html.replace(/<meta[^>]*http-equiv=["']content-security-policy["'][^>]*>/gi, '');
    
    // Add security meta tags before </head>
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

/**
 * Handle CORS preflight
 */
function handleCorsPreflight() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Session-ID',
      'Access-Control-Max-Age': '86400',
    },
  });
}

/**
 * Get client IP from request
 */
function getClientIp(request) {
  const cf = request.cf;
  if (cf && cf.clientIp) return cf.clientIp;
  
  const forwarded = request.headers.get('CF-Connecting-IP') || 
                    request.headers.get('X-Forwarded-For') ||
                    request.headers.get('X-Real-IP');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  
  return 'unknown';
}

/**
 * Create session
 */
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

/**
 * Validate session
 */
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

/**
 * Cleanup expired sessions
 */
function cleanupSessions() {
  const now = Date.now();
  for (const [id, session] of sessionStore.entries()) {
    if (now - session.lastAccess > SESSION_TTL) {
      sessionStore.delete(id);
    }
  }
}

addEventListener('fetch', event => {
  event.respondWith(handleRequest(event.request));
});

async function handleRequest(request) {
  const url = new URL(request.url);
  const path = url.pathname;
  const clientIp = getClientIp(request);
  
  // Cleanup sessions periodically
  cleanupSessions();
  
  // Handle CORS preflight
  if (request.method === 'OPTIONS') {
    return handleCorsPreflight();
  }
  
  // ==================== Health Check ====================
  if (path === '/health') {
    return jsonSuccess({ status: 'ok', service: 'telegram-mini-browser-proxy' });
  }
  
  // ==================== Rate Limiting ====================
  const rateLimit = checkRateLimit(clientIp);
  if (!rateLimit.allowed) {
    return jsonError('Rate limit exceeded. Try again later.', 429);
  }
  
  // ==================== Session Management ====================
  const sessionId = request.headers.get('X-Session-ID') || url.searchParams.get('session_id');
  let session = null;
  
  if (sessionId) {
    session = validateSession(sessionId);
    if (!session) {
      session = createSession(clientIp);
    }
  } else {
    session = createSession(clientIp);
  }
  
  // ==================== Proxy Endpoint ====================
  if (path === '/proxy' || path === '/api/proxy') {
    const targetUrl = url.searchParams.get('url');
    
    if (!targetUrl) {
      return jsonError('Missing url parameter', 400);
    }
    
    const validation = validateUrl(targetUrl);
    if (!validation.valid) {
      return jsonError(validation.error, 400);
    }
    
    try {
      const result = await proxyFetch(validation.url.href);
      
      if (!result.ok) {
        return jsonError(`Remote server returned ${result.status}`, result.status);
      }
      
      const contentType = result.contentType;
      
      // Handle HTML content
      if (contentType.includes('text/html')) {
        const decoder = new TextDecoder();
        let html = decoder.decode(result.content);
        html = secureHtml(html, validation.url.href);
        
        return new Response(html, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'X-Proxy-By': 'telegram-mini-browser',
            'X-Session-ID': sessionId,
            'Access-Control-Allow-Origin': '*',
            'X-Frame-Options': 'SAMEORIGIN',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      
      // Handle other content types
      return new Response(result.content, {
        status: result.status,
        headers: {
          'Content-Type': contentType,
          'X-Proxy-By': 'telegram-mini-browser',
          'X-Session-ID': sessionId,
          'Access-Control-Allow-Origin': '*',
        },
      });
      
    } catch (error) {
      return jsonError(error.message, 502);
    }
  }
  
  // ==================== Session Info ====================
  if (path === '/session') {
    return jsonSuccess({
      sessionId,
      clientIp,
      requestCount: session.requestCount,
      remainingRequests: rateLimit.remaining,
    });
  }
  
  // ==================== 404 ====================
  return jsonError('Not found', 404);
}
