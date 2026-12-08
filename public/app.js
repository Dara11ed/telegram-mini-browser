/**
 * Telegram Mini Browser - Frontend Application
 * 
 * Runs in Telegram WebView (full JavaScript support)
 * Loads remote pages via Cloudflare Worker proxy
 * Shared core for Web + Telegram Mini App
 */

// Configuration - will be set from environment
const CONFIG = {
  proxyUrl: 'https://telegram-mini-browser.pages.dev/proxy',
  sessionId: null,
};

// State
let currentUrl = '';
let history = [];
let bookmarks = [];
let sessionId = null;
let theme = 'light';

// DOM Elements
const urlInput = document.getElementById('url-input');
const goBtn = document.getElementById('go-btn');
const statusBar = document.getElementById('status-bar');
const webView = document.getElementById('web-view');
const loadingOverlay = document.getElementById('loading-overlay');
const errorState = document.getElementById('error-state');
const errorMessage = document.getElementById('error-message');
const retryBtn = document.getElementById('retry-btn');
const backBtn = document.getElementById('back-btn');
const forwardBtn = document.getElementById('forward-btn');
const reloadBtn = document.getElementById('reload-btn');
const homeBtn = document.getElementById('home-btn');
const bookmarkBtn = document.getElementById('bookmark-btn');

// Telegram WebApp
const tg = window.Telegram;
const webApp = tg && tg.WebApp;

// ==================== Initialization ====================

function init() {
  // Initialize Telegram WebApp
  if (webApp) {
    webApp.ready();
    webApp.expand();
    webApp.setHeaderColor('#24c35f');
    webApp.setBackgroundColor('#f8f9fa');
    webApp.setStatusBarColor('#ffffff');
    webApp.setConnectMenuEnabled(false);
    
    // Get init data for session
    const initData = webApp.initData;
    if (initData) {
      // Parse initData to get user info
      const params = new URLSearchParams(initData);
      const user = params.get('user');
      if (user) {
        try {
          const userData = JSON.parse(decodeURIComponent(user));
          sessionId = `tg_${userData.id}`;
        } catch {}
      }
    }
    
    console.log('Telegram WebApp initialized, session:', sessionId);
  }
  
  // Load persisted state
  loadState();
  
  // Apply theme
  applyTheme(theme);
  
  // Check if running in Telegram
  updateTelegramUI();
  
  // Setup event listeners
  setupEventListeners();
  
  // Update UI
  updateNavigationButtons();
  updateBookmarkButton();
}

function loadState() {
  try {
    const savedHistory = localStorage.getItem('browser-history');
    if (savedHistory) history = JSON.parse(savedHistory);
    
    const savedBookmarks = localStorage.getItem('browser-bookmarks');
    if (savedBookmarks) bookmarks = JSON.parse(savedBookmarks);
    
    const savedTheme = localStorage.getItem('browser-theme');
    if (savedTheme) theme = savedTheme;
    
    const savedSession = localStorage.getItem('browser-session');
    if (savedSession) sessionId = savedSession;
    
    // Trim history
    if (history.length > 50) history = history.slice(-50);
    if (bookmarks.length > 100) bookmarks = bookmarks.slice(-100);
  } catch (e) {
    console.error('Failed to load state:', e);
  }
}

function saveState() {
  try {
    localStorage.setItem('browser-history', JSON.stringify(history));
    localStorage.setItem('browser-bookmarks', JSON.stringify(bookmarks));
    localStorage.setItem('browser-theme', theme);
    if (sessionId) localStorage.setItem('browser-session', sessionId);
  } catch (e) {
    console.error('Failed to save state:', e);
  }
}

function applyTheme(t) {
  theme = t;
  document.documentElement.setAttribute('data-theme', t);
  if (webApp) {
    if (t === 'dark') {
      webApp.setBackgroundColor('#121212');
      webApp.setHeaderColor('#28c840');
    } else {
      webApp.setBackgroundColor('#f8f9fa');
      webApp.setHeaderColor('#24c35f');
    }
  }
}

// ==================== URL Validation ====================

function isValidUrl(urlString) {
  try {
    const url = new URL(urlString);
    return url.protocol === 'https:'; // HTTPS only
  } catch {
    return false;
  }
}

function isPrivateIp(hostname) {
  if (!hostname) return true;
  const lower = hostname.toLowerCase();
  
  const blocked = ['localhost', '127.0.0.1', '0.0.0.0', '::1', 'fe80::1'];
  if (blocked.includes(lower)) return true;
  
  const prefixes = ['10.', '172.16.', '172.17.', '172.18.', '172.19.', '172.20.',
    '172.21.', '172.22.', '172.23.', '172.24.', '172.25.', '172.26.',
    '172.27.', '172.28.', '172.29.', '172.30.', '172.31.', '127.'];
  for (const prefix of prefixes) {
    if (lower.startsWith(prefix)) return true;
  }
  
  // Check 192.168.x.x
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
  
  // Block direct IP access (must use domain names)
  const ipv4Regex = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
  if (ipv4Regex.test(lower)) return true;
  
  return false;
}

// ==================== Proxy Fetch ====================

async function fetchViaProxy(url) {
  const proxyUrl = CONFIG.proxyUrl || getProxyUrl();
  const encodedUrl = encodeURIComponent(url);
  const fullProxyUrl = `${proxyUrl}?url=${encodedUrl}`;
  
  showLoading(true);
  
  try {
    const headers = {
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Cache-Control': 'no-cache',
    };
    
    if (sessionId) {
      headers['X-Session-ID'] = sessionId;
    }
    
    const response = await fetch(fullProxyUrl, {
      method: 'GET',
      headers,
      redirect: 'follow',
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    
    const contentType = response.headers.get('content-type') || '';
    
    if (contentType.includes('text/html')) {
      const html = await response.text();
      return { success: true, html, contentType };
    } else {
      throw new Error(`Unsupported content type: ${contentType}`);
    }
  } catch (err) {
    console.error('Proxy fetch error:', err);
    return { success: false, error: err.message };
  } finally {
    showLoading(false);
  }
}

function getProxyUrl() {
  // In production, this would be the Cloudflare Worker URL
  // For now, return empty - must be configured
  return window.location.origin + '/proxy';
}

// ==================== Page Loading ====================

async function loadUrl(urlString) {
  if (!urlString) return;
  
  // Normalize URL
  let normalizedUrl = urlString.trim();
  if (!normalizedUrl.startsWith('http://') && !normalizedUrl.startsWith('https://')) {
    normalizedUrl = 'https://' + normalizedUrl;
  }
  
  // Validate
  if (!isValidUrl(normalizedUrl)) {
    showError('آدرس con معتبر نیست (فقط https:// مجاز است)');
    return;
  }
  
  // Block private IPs
  try {
    const hostname = new URL(normalizedUrl).hostname;
    if (isPrivateIp(hostname)) {
      showError('دسترسی به آدرس‌های داخلی محدود شده است');
      return;
    }
  } catch {
    showError('آدرس نامعتبر است');
    return;
  }
  
  // Update state
  currentUrl = normalizedUrl;
  urlInput.value = normalizedUrl;
  
  // Add to history
  if (!history.includes(normalizedUrl)) {
    history.unshift(normalizedUrl);
    if (history.length > 50) history.pop();
    saveState();
  }
  
  updateNavigationButtons();
  
  // Fetch via proxy
  const result = await fetchViaProxy(normalizedUrl);
  
  if (result.success) {
    renderHtml(result.html, normalizedUrl);
  } else {
    showError(result.error || 'خطا در بارگذاری صفحه');
  }
}

function renderHtml(html, baseUrl) {
  try {
    // Fix relative URLs
    const fixedHtml = fixRelativeUrls(html, baseUrl);
    
    // Add security meta tags
    const securedHtml = addSecurityMeta(fixedHtml);
    
    // Load into iframe using srcdoc
    webView.srcdoc = securedHtml;
    webView.style.display = 'block';
    
    // Extract and set title
    const titleMatch = securedHtml.match(/<title>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : 'صفحه وب';
    document.title = title;
    if (webApp) webApp.setMainButtonText(title);
    
    // Show bookmark button
    updateBookmarkButton();
    
    // Hide error
    errorState.classList.remove('visible');
    
    // Save session
    saveState();
    
  } catch (err) {
    console.error('Render error:', err);
    showError('خطا در نمایش صفحه: ' + err.message);
  }
}

function fixRelativeUrls(html, baseUrl) {
  try {
    const parsedBase = new URL(baseUrl);
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = html;
    
    // Fix image sources
    tempDiv.querySelectorAll('img[src]').forEach(img => {
      try {
        if (!img.src.startsWith('http') && !img.src.startsWith('data:')) {
          img.src = new URL(img.src, parsedBase).href;
        }
      } catch {}
    });
    
    // Fix script sources
    tempDiv.querySelectorAll('script[src]').forEach(script => {
      try {
        if (!script.src.startsWith('http') && !script.src.startsWith('data:')) {
          script.src = new URL(script.src, parsedBase).href;
        }
      } catch {}
    });
    
    // Fix link href (stylesheets)
    tempDiv.querySelectorAll('link[rel="stylesheet"][href]').forEach(link => {
      try {
        if (!link.href.startsWith('http') && !link.href.startsWith('data:')) {
          link.href = new URL(link.href, parsedBase).href;
        }
      } catch {}
    });
    
    // Fix anchor href for same-origin links
    tempDiv.querySelectorAll('a[href]').forEach(a => {
      try {
        const href = a.href;
        if (!href.startsWith('http') && !href.startsWith('data:')) {
          a.href = new URL(href, parsedBase).href;
        }
      } catch {}
    });
    
    return tempDiv.innerHTML;
  } catch {
    return html;
  }
}

function addSecurityMeta(html) {
  const securityMeta = `
    <meta http-equiv="Content-Security-Policy" content="default-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; script-src 'self' https: 'unsafe-inline' 'unsafe-eval'; object-src 'none'; base-uri 'self'; frame-ancestors 'self';">
    <meta name="referrer" content="no-referrer">
    <meta http-equiv="X-Frame-Options" content="SAMEORIGIN">
    <meta http-equiv="X-Content-Type-Options" content="nosniff">
  `;
  
  if (html.includes('</head>')) {
    return html.replace('</head>', securityMeta + '</head>');
  }
  return securityMeta + html;
}

// ==================== UI Functions ====================

function showLoading(show) {
  if (show) {
    loadingOverlay.classList.add('visible');
    statusBar.classList.add('loading');
    goBtn.disabled = true;
    goBtn.textContent = 'بارگذاری...';
    errorState.classList.remove('visible');
  } else {
    loadingOverlay.classList.remove('visible');
    statusBar.classList.remove('loading');
    goBtn.disabled = false;
    goBtn.textContent = 'بارگذاری';
  }
}

function showError(message) {
  showLoading(false);
  errorMessage.textContent = message;
  errorState.classList.add('visible');
  webView.style.display = 'none';
}

function updateNavigationButtons() {
  backBtn.disabled = history.length <= 1;
  forwardBtn.disabled = true; // Simplified - no forward stack
}

function updateBookmarkButton() {
  const isBookmarked = bookmarks.includes(currentUrl);
  bookmarkBtn.classList.toggle('visible', !!currentUrl);
  bookmarkBtn.textContent = isBookmarked ? '★ saved' : '★';
}

function updateTelegramUI() {
  const isTelegram = !!webApp;
  document.body.classList.toggle('telegram-mode', isTelegram);
  
  if (isTelegram) {
    // Show Telegram-specific styling
    document.body.classList.add('tg-webapp');
  }
}

// ==================== Event Listeners ====================

function setupEventListeners() {
  goBtn.addEventListener('click', () => loadUrl(urlInput.value));
  
  urlInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') loadUrl(urlInput.value);
  });
  
  retryBtn.addEventListener('click', () => {
    const url = currentUrl || urlInput.value.trim();
    if (url) loadUrl(url);
  });
  
  backBtn.addEventListener('click', () => {
    if (history.length > 1) {
      history.shift(); // Remove current
      const prev = history[0];
      if (prev) loadUrl(prev);
    }
  });
  
  forwardBtn.addEventListener('click', goForward);
  reloadBtn.addEventListener('click', () => {
    if (currentUrl) loadUrl(currentUrl);
  });
  homeBtn.addEventListener('click', () => {
    currentUrl = '';
    urlInput.value = '';
    webView.srcdoc = '';
    webView.style.display = 'none';
    errorState.classList.remove('visible');
    updateBookmarkButton();
  });
  bookmarkBtn.addEventListener('click', bookmarkCurrentPage);
  
  // Theme toggle - double tap on title
  let lastTap = 0;
  document.querySelector('.title').addEventListener('click', (e) => {
    const now = Date.now();
    if (now - lastTap < 300) {
      toggleTheme();
      lastTap = 0;
    } else {
      lastTap = now;
    }
  });
}

function goForward() {
  // Placeholder for forward navigation
  urlInput.focus();
}

function bookmarkCurrentPage() {
  if (!currentUrl) return;
  
  const index = bookmarks.indexOf(currentUrl);
  if (index >= 0) {
    bookmarks.splice(index, 1);
  } else {
    bookmarks.push(currentUrl);
    if (bookmarks.length > 100) bookmarks.shift();
  }
  
  saveState();
  updateBookmarkButton();
}

function toggleTheme() {
  const newTheme = theme === 'light' ? 'dark' : 'light';
  applyTheme(newTheme);
  saveState();
}

// ==================== Start ====================

init();

// Export for testing
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { isValidUrl, isPrivateIp, fixRelativeUrls };
}