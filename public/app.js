/**
 * Telegram Mini Browser - Frontend Application (Redesigned v2)
 * Modern UI/UX with RTL support, dark/light themes, bookmarks, history
 * Shared core for Web + Telegram Mini App
 */

// Configuration
const CONFIG = {
  proxyUrl: 'https://telegram-mini-browser.pages.dev/proxy',
  sessionId: null,
};

// State
let currentUrl = '';
let history = [];
let forwardStack = [];
let bookmarks = [];
let tabs = [{ id: 1, url: null, title: 'صفحه اصلی' }];
let activeTabId = 1;
let theme = 'light';
let sessionId = null;

// DOM Elements
const urlInput = document.getElementById('url-input');
const goBtn = document.getElementById('go-btn');
const securityIndicator = document.getElementById('security-indicator');
const securityText = document.getElementById('security-text');
const webView = document.getElementById('web-view');
const startScreen = document.getElementById('start-screen');
const loadingOverlay = document.getElementById('loading-overlay');
const errorPanel = document.getElementById('error-panel');
const errorTitle = document.getElementById('error-title');
const errorDesc = document.getElementById('error-desc');
const retryBtn = document.getElementById('retry-btn');

const backBtn = document.getElementById('back-btn');
const forwardBtn = document.getElementById('forward-btn');
const reloadBtn = document.getElementById('reload-btn');
const bookmarkBtn = document.getElementById('bookmark-btn');
const tabsBtn = document.getElementById('tabs-btn');
const themeBtn = document.getElementById('theme-btn');
const menuBtn = document.getElementById('menu-btn');

// Panels
const sidePanelOverlay = document.getElementById('side-panel-overlay');
const sidePanel = document.getElementById('side-panel');
const closePanel = document.getElementById('close-panel');
const bookmarkOverlay = document.getElementById('bookmark-overlay');
const bookmarkPanel = document.getElementById('bookmark-panel');
const closeBookmarkPanel = document.getElementById('close-bookmark-panel');
const historyOverlay = document.getElementById('history-overlay');
const historyPanel = document.getElementById('history-panel');
const closeHistoryPanel = document.getElementById('close-history-panel');

// Panel items
const panelNewTab = document.getElementById('panel-new-tab');
const panelHistory = document.getElementById('panel-history');
const panelBookmarks = document.getElementById('panel-bookmarks');
const panelTheme = document.getElementById('panel-theme');
const panelAbout = document.getElementById('panel-about');
const themeLabel = document.getElementById('theme-label');

// Lists
const bookmarkList = document.getElementById('bookmark-list');
const historyList = document.getElementById('history-list');
const bookmarkEmpty = document.getElementById('bookmark-empty');
const historyEmpty = document.getElementById('history-empty');
const quickLinks = document.getElementById('quick-links');

// Telegram WebApp
const tg = window.Telegram;
const webApp = tg && tg.WebApp;

// ==================== Initialization ====================
function init() {
  if (webApp) {
    webApp.ready();
    webApp.expand();
    webApp.setHeaderColor('#24c35f');
    webApp.setBackgroundColor('#f5f7fa');
    webApp.setStatusBarColor('#ffffff');
    webApp.setConnectMenuEnabled(false);

    const initData = webApp.initData;
    if (initData) {
      const params = new URLSearchParams(initData);
      const user = params.get('user');
      if (user) {
        try {
          const userData = JSON.parse(decodeURIComponent(user));
          sessionId = `tg_${userData.id}`;
        } catch {}
      }
    }
  }

  loadState();
  applyTheme(theme);
  renderQuickLinks();
  renderBookmarks();
  renderHistory();
  updateNavigation();
  updateBookmarkBtn();
  setupEventListeners();

  // Set default URL placeholder hint
  urlInput.focus();
}

function loadState() {
  try {
    const saved = localStorage.getItem('tb-state');
    if (saved) {
      const state = JSON.parse(saved);
      history = state.history || [];
      forwardStack = state.forwardStack || [];
      bookmarks = state.bookmarks || [];
      theme = state.theme || 'light';
      sessionId = state.sessionId || sessionId;
    }
    if (history.length > 100) history = history.slice(-100);
    if (bookmarks.length > 200) bookmarks = bookmarks.slice(-200);
  } catch (e) {
    console.error('Failed to load state:', e);
  }
}

function saveState() {
  try {
    localStorage.setItem('tb-state', JSON.stringify({
      history,
      forwardStack,
      bookmarks,
      theme,
      sessionId,
    }));
  } catch (e) {
    console.error('Failed to save state:', e);
  }
}

function applyTheme(t) {
  theme = t;
  document.documentElement.setAttribute('data-theme', t);
  themeLabel.textContent = t === 'dark' ? 'پوسته روشن' : 'پوسته تار';
  if (webApp) {
    if (t === 'dark') {
      webApp.setBackgroundColor('#0f172a');
      webApp.setHeaderColor('#28c840');
    } else {
      webApp.setBackgroundColor('#f5f7fa');
      webApp.setHeaderColor('#24c35f');
    }
  }
  saveState();
}

function toggleTheme() {
  applyTheme(theme === 'light' ? 'dark' : 'light');
}

// ==================== URL Helpers ====================
function normalizeUrl(input) {
  let u = input.trim();
  if (!u) return null;
  if (!u.startsWith('http://') && !u.startsWith('https://')) {
    u = 'https://' + u;
  }
  return u;
}

function isValidUrl(urlString) {
  try {
    const url = new URL(urlString);
    return url.protocol === 'https:';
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

function getDomain(urlString) {
  try { return new URL(urlString).hostname; } catch { return ''; }
}

function getFavicon(domain) {
  return `https://www.google.com/s2/favicons?domain=${domain}&sz=32`;
}

// ==================== Proxy Fetch ====================
async function fetchViaProxy(url) {
  const encodedUrl = encodeURIComponent(url);
  const fullProxyUrl = `${CONFIG.proxyUrl}?url=${encodedUrl}`;
  const headers = {
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Cache-Control': 'no-cache',
  };
  if (sessionId) headers['X-Session-ID'] = sessionId;

  showLoading(true);
  try {
    const response = await fetch(fullProxyUrl, { method: 'GET', headers, redirect: 'follow' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      const html = await response.text();
      return { success: true, html, contentType };
    }
    throw new Error('نوع محتوای پشتیبانی نمی‌شود');
  } catch (err) {
    return { success: false, error: err.message };
  } finally {
    showLoading(false);
  }
}

// ==================== Navigation ====================
async function loadUrl(urlString) {
  const normalized = normalizeUrl(urlString);
  if (!normalized) return;
  if (!isValidUrl(normalized)) {
    showError('آدرس نامعتبر است', 'فقط آدرس‌های با https:// مجاز هستند.');
    return;
  }
  const hostname = getDomain(normalized);
  if (isPrivateIp(hostname)) {
    showError('دسترسی محدود است', 'آدرس‌های داخلی و آیپی‌های شخصی مسدود شده‌اند.');
    return;
  }

  // Add current to forward stack when navigating to new URL
  if (currentUrl && currentUrl !== normalized) {
    forwardStack = [];
  }

  currentUrl = normalized;
  urlInput.value = normalized;
  updateSecurityIndicator(hostname);

  // History
  if (!history.includes(normalized)) {
    history.unshift(normalized);
    if (history.length > 100) history.pop();
  }
  renderHistory();
  saveState();

  updateNavigation();

  const result = await fetchViaProxy(normalized);
  if (result.success) {
    renderHtml(result.html, normalized);
  } else {
    showError('خطا در بارگذاری', result.error || 'صفحه بارگذاری نشد.');
  }
}

function renderHtml(html, baseUrl) {
  try {
    const fixed = fixRelativeUrls(html, baseUrl);
    const secured = addSecurityMeta(fixed);
    webView.srcdoc = secured;
    webView.style.display = 'block';

    startScreen.style.display = 'none';
    errorPanel.classList.remove('visible');

    const titleMatch = secured.match(/<title>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : 'صفحه وب';
    document.title = title;
    if (webApp) webApp.setMainButtonText(title);

    updateBookmarkBtn();
    saveState();
  } catch (err) {
    showError('خطا در نمایش', err.message);
  }
}

function fixRelativeUrls(html, baseUrl) {
  try {
    const parsedBase = new URL(baseUrl);
    const temp = document.createElement('div');
    temp.innerHTML = html;
    temp.querySelectorAll('img[src], script[src], link[href], a[href]').forEach(el => {
      const attr = el.tagName === 'A' ? 'href' : el.tagName === 'LINK' ? 'href' : 'src';
      const val = el.getAttribute(attr);
      if (!val) return;
      try {
        if (!val.startsWith('http') && !val.startsWith('data:')) {
          el.setAttribute(attr, new URL(val, parsedBase).href);
        }
      } catch {}
    });
    return temp.innerHTML;
  } catch {
    return html;
  }
}

function addSecurityMeta(html) {
  const meta = `
    <meta http-equiv="Content-Security-Policy" content="default-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; script-src 'self' https: 'unsafe-inline' 'unsafe-eval'; object-src 'none'; base-uri 'self'; frame-ancestors 'self';">
    <meta name="referrer" content="no-referrer">
    <meta http-equiv="X-Frame-Options" content="SAMEORIGIN">
    <meta http-equiv="X-Content-Type-Options" content="nosniff">
  `;
  if (html.includes('</head>')) {
    return html.replace('</head>', meta + '</head>');
  }
  return meta + html;
}

function goBack() {
  if (history.length < 2) return;
  const current = history.shift();
  if (current) forwardStack.unshift(current);
  const prev = history[0];
  if (prev) loadUrl(prev);
}

function goForward() {
  const next = forwardStack.shift();
  if (next) {
    history.unshift(next);
    currentUrl = next;
    urlInput.value = next;
    updateNavigation();
    loadUrl(next);
  }
}

function reload() {
  if (currentUrl) loadUrl(currentUrl);
}

function goHome() {
  currentUrl = '';
  urlInput.value = '';
  webView.srcdoc = 'about:blank';
  webView.style.display = 'none';
  startScreen.style.display = 'flex';
  errorPanel.classList.remove('visible');
  forwardStack = [];
  updateNavigation();
  updateBookmarkBtn();
}

// ==================== Bookmarks ====================
function toggleBookmark() {
  if (!currentUrl) return;
  const idx = bookmarks.indexOf(currentUrl);
  if (idx >= 0) {
    bookmarks.splice(idx, 1);
  } else {
    bookmarks.push(currentUrl);
    if (bookmarks.length > 200) bookmarks.shift();
  }
  saveState();
  renderBookmarks();
  updateBookmarkBtn();
}

function updateBookmarkBtn() {
  const isMarked = bookmarks.includes(currentUrl);
  bookmarkBtn.classList.toggle('active', isMarked);
  const svg = bookmarkBtn.querySelector('svg');
  if (isMarked) svg.setAttribute('stroke', '#24c35f');
  else svg.setAttribute('stroke', 'currentColor');
}

function renderBookmarks() {
  bookmarkList.innerHTML = '';
  if (bookmarks.length === 0) {
    bookmarkEmpty.style.display = 'flex';
    return;
  }
  bookmarkEmpty.style.display = 'none';
  bookmarks.slice().reverse().forEach(url => {
    const div = document.createElement('div');
    div.className = 'bookmark-item';
    const domain = getDomain(url);
    div.innerHTML = `
      <div class="item-favicon"><img src="${getFavicon(domain)}" onerror="this.style.display='none';this.parentElement.textContent='🌐'" style="width:16px;height:16px;border-radius:6px;"></div>
      <div class="item-info">
        <div class="item-title">${escapeHtml(getTitleFromUrl(url))}</div>
        <div class="item-url">${escapeHtml(url)}</div>
      </div>
      <button class="item-remove" aria-label="حذف">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    `;
    div.querySelector('.item-remove').addEventListener('click', (e) => {
      e.stopPropagation();
      removeBookmark(url);
    });
    div.addEventListener('click', () => {
      loadUrl(url);
      closePanelEl(bookmarkPanel, bookmarkOverlay);
    });
    bookmarkList.appendChild(div);
  });
}

function removeBookmark(url) {
  bookmarks = bookmarks.filter(b => b !== url);
  saveState();
  renderBookmarks();
  updateBookmarkBtn();
}

function getTitleFromUrl(url) {
  try {
    const d = new URL(url).hostname;
    return d.replace('www.', '');
  } catch {
    return url;
  }
}

// ==================== History ====================
function renderHistory() {
  historyList.innerHTML = '';
  if (history.length === 0) {
    historyEmpty.style.display = 'flex';
    return;
  }
  historyEmpty.style.display = 'none';
  history.forEach(url => {
    const div = document.createElement('div');
    div.className = 'history-item';
    const domain = getDomain(url);
    const isCurrent = url === currentUrl;
    if (isCurrent) div.classList.add('active');
    div.innerHTML = `
      <div class="item-favicon"><img src="${getFavicon(domain)}" onerror="this.style.display='none';this.parentElement.textContent='🌐'" style="width:16px;height:16px;border-radius:6px;"></div>
      <div class="item-info">
        <div class="item-title">${escapeHtml(getTitleFromUrl(url))}</div>
        <div class="item-url">${escapeHtml(url)}</div>
      </div>
    `;
    div.addEventListener('click', () => {
      loadUrl(url);
      closePanelEl(historyPanel, historyOverlay);
    });
    historyList.appendChild(div);
  });
}

function clearHistory() {
  history = [];
  forwardStack = [];
  saveState();
  renderHistory();
  updateNavigation();
}

// ==================== Quick Links ====================
const DEFAULT_QUICK_LINKS = [
  { title: 'گوگل', url: 'https://www.google.com', icon: '🔍' },
  { title: 'ویکی‌پدیا فارسی', url: 'https://fa.wikipedia.org', icon: '📚' },
  { title: 'بی‌بی‌سی فارسی', url: 'https://www.bbc.com/persian', icon: '📰' },
  { title: 'گیت‌هاب', url: 'https://github.com', icon: '🐙' },
];

function renderQuickLinks() {
  quickLinks.innerHTML = '';
  DEFAULT_QUICK_LINKS.forEach(link => {
    const div = document.createElement('div');
    div.className = 'quick-link';
    div.innerHTML = `
      <div class="item-favicon" style="background:var(--accent-color);color:white;">${link.icon}</div>
      <div style="font-size:12px;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(link.title)}</div>
    `;
    div.addEventListener('click', () => loadUrl(link.url));
    quickLinks.appendChild(div);
  });
}

// ==================== UI Helpers ====================
function showLoading(show) {
  if (show) {
    loadingOverlay.classList.add('visible');
    errorPanel.classList.remove('visible');
    goBtn.disabled = true;
  } else {
    loadingOverlay.classList.remove('visible');
    goBtn.disabled = false;
  }
}

function showError(title, desc) {
  showLoading(false);
  errorTitle.textContent = title;
  errorDesc.textContent = desc;
  errorPanel.classList.add('visible');
  webView.style.display = 'none';
  startScreen.style.display = 'none';
}

function updateNavigation() {
  backBtn.disabled = history.length <= 1;
  forwardBtn.disabled = forwardStack.length === 0;
  backBtn.classList.toggle('active', !backBtn.disabled);
  forwardBtn.classList.toggle('active', !forwardBtn.disabled);
}

function updateSecurityIndicator(hostname) {
  securityText.textContent = hostname || 'ایمن';
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function openPanelEl(panel, overlay) {
  panel.classList.add('open');
  overlay.classList.add('visible');
}

function closePanelEl(panel, overlay) {
  panel.classList.remove('open');
  overlay.classList.remove('visible');
}

// ==================== Event Listeners ====================
function setupEventListeners() {
  goBtn.addEventListener('click', () => loadUrl(urlInput.value));
  urlInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') loadUrl(urlInput.value); });
  retryBtn.addEventListener('click', () => { const u = currentUrl || urlInput.value.trim(); if (u) loadUrl(u); });
  backBtn.addEventListener('click', goBack);
  forwardBtn.addEventListener('click', goForward);
  reloadBtn.addEventListener('click', reload);
  // homeBtn removed in new design; home handled by clearing
  bookmarkBtn.addEventListener('click', toggleBookmark);
  themeBtn.addEventListener('click', toggleTheme);
  menuBtn.addEventListener('click', () => openPanelEl(sidePanel, sidePanelOverlay));

  closePanel.addEventListener('click', () => closePanelEl(sidePanel, sidePanelOverlay));
  sidePanelOverlay.addEventListener('click', () => closePanelEl(sidePanel, sidePanelOverlay));

  closeBookmarkPanel.addEventListener('click', () => closePanelEl(bookmarkPanel, bookmarkOverlay));
  bookmarkOverlay.addEventListener('click', () => closePanelEl(bookmarkPanel, bookmarkOverlay));

  closeHistoryPanel.addEventListener('click', () => closePanelEl(historyPanel, historyOverlay));
  historyOverlay.addEventListener('click', () => closePanelEl(historyPanel, historyOverlay));

  panelNewTab.addEventListener('click', goHome);
  panelHistory.addEventListener('click', () => {
    closePanelEl(sidePanel, sidePanelOverlay);
    openPanelEl(historyPanel, historyOverlay);
  });
  panelBookmarks.addEventListener('click', () => {
    closePanelEl(sidePanel, sidePanelOverlay);
    openPanelEl(bookmarkPanel, bookmarkOverlay);
  });
  panelTheme.addEventListener('click', () => {
    closePanelEl(sidePanel, sidePanelOverlay);
    toggleTheme();
  });
  panelAbout.addEventListener('click', () => {
    closePanelEl(sidePanel, sidePanelOverlay);
    showError('درباره برنامه', 'مینی براوزر تلگرام — نسخه ۲.۰\nرایگان، بدون Railway، تنها Cloudflare Pages + GitHub.');
  });

  // Clicking start screen area loads from input
  urlInput.addEventListener('focus', () => {
    urlInput.select();
  });
}

// ==================== Start ====================
init();

// Export for testing
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { isValidUrl, isPrivateIp, fixRelativeUrls, normalizeUrl };
}
