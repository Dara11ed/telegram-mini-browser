/**
 * Telegram Mini Browser - Frontend Application v3
 * Shared core for Web + Telegram Mini App
 * Features: Tabs, Search, Ad Blocking, Sandboxed iframe, Telegram SDK
 */

const CONFIG = {
  proxyUrl: 'https://telegram-mini-browser.pages.dev/proxy',
  searchEngines: {
    google: { name: 'گوگل', url: 'https://www.google.com/search?q=%s' },
    duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
    bing: { name: 'بینگ', url: 'https://www.bing.com/search?q=%s' },
  },
  defaultSearchEngine: 'google',
};

let tabs = [];
let activeTabId = 0;
let tabCounter = 0;
let theme = 'light';
let searchEngine = CONFIG.defaultSearchEngine;
let adBlockEnabled = true;
let sessionId = null;

const tg = window.Telegram;
const webApp = tg && tg.WebApp;

// DOM Elements
const tabList = document.getElementById('tab-list');
const tabViews = document.getElementById('tab-views');
const urlInput = document.getElementById('url-input');
const goBtn = document.getElementById('go-btn');
const backBtn = document.getElementById('back-btn');
const forwardBtn = document.getElementById('forward-btn');
const stopBtn = document.getElementById('stop-btn');
const reloadBtn = document.getElementById('reload-btn');
const tabNewBtn = document.getElementById('tab-new');
const securityIndicator = document.getElementById('security-indicator');
const startScreen = document.getElementById('start-screen');
const loadingOverlay = document.getElementById('loading-overlay');
const errorPanel = document.getElementById('error-panel');
const errorTitle = document.getElementById('error-title');
const errorDesc = document.getElementById('error-desc');
const retryBtn = document.getElementById('retry-btn');
const homeBtn = document.getElementById('home-btn');

const sidePanelOverlay = document.getElementById('side-panel-overlay');
const sidePanel = document.getElementById('side-panel');
const closePanel = document.getElementById('close-panel');
const bookmarkOverlay = document.getElementById('bookmark-overlay');
const bookmarkPanel = document.getElementById('bookmark-panel');
const closeBookmarkPanel = document.getElementById('close-bookmark-panel');
const historyOverlay = document.getElementById('history-overlay');
const historyPanel = document.getElementById('history-panel');
const closeHistoryPanel = document.getElementById('close-history-panel');
const settingsOverlay = document.getElementById('settings-overlay');
const settingsPanel = document.getElementById('settings-panel');
const closeSettingsPanel = document.getElementById('close-settings-panel');

const panelNewTab = document.getElementById('panel-new-tab');
const panelHistory = document.getElementById('panel-history');
const panelBookmarks = document.getElementById('panel-bookmarks');
const panelTheme = document.getElementById('panel-theme');
const panelSettings = document.getElementById('panel-settings');
const panelAbout = document.getElementById('panel-about');

const bookmarkList = document.getElementById('bookmark-list');
const historyList = document.getElementById('history-list');
const quickLinks = document.getElementById('quick-links');

const searchEngineSelect = document.getElementById('search-engine-select');
const adblockToggle = document.getElementById('adblock-toggle');
const themeToggleCheckbox = document.getElementById('theme-toggle');

const bottomNavItems = {
  home: document.getElementById('btn-home'),
  bookmarks: document.getElementById('btn-bookmarks'),
  history: document.getElementById('btn-history'),
  tabs: document.getElementById('btn-tabs'),
  menu: document.getElementById('btn-menu'),
};

let bookmarks = [];
let history = [];
let controllers = {}; // tabId -> AbortController for stop functionality

// ==================== Initialization ====================

function init() {
  loadState();
  applyTheme(theme);
  initTelegram();
  createTab('https://www.google.com', 'صفحه اصلی', true);
  renderTabs();
  renderQuickLinks();
  renderBookmarks();
  renderHistory();
  updateAddressBar();
  updateNavButtons();
  setupEventListeners();
  urlInput.focus();
}

function initTelegram() {
  if (webApp) {
    webApp.ready();
    webApp.expand();
    webApp.setHeaderColor(theme === 'dark' ? '#0f172a' : '#f5f7fa');
    webApp.setBackgroundColor(theme === 'dark' ? '#0f172a' : '#f5f7fa');
    webApp.setStatusBarColor('#ffffff');

    // Telegram initData is read but NOT used to derive a predictable sessionId.
    // Session IDs are created randomly by the proxy and returned via X-Session-ID header.
    // This prevents session ID guessing and ensures backend-controlled session isolation.
    if (webApp.initData) {
      // initData validation should happen on backend with bot token (not yet implemented).
      // Frontend only uses Telegram SDK for UI integration, not for session derivation.
    }
  }
}

// ==================== State Management ====================

function loadState() {
  try {
    const saved = localStorage.getItem('tb-state-v3');
    if (saved) {
      const state = JSON.parse(saved);
      bookmarks = state.bookmarks || [];
      history = state.history || [];
      theme = state.theme || 'light';
      searchEngine = state.searchEngine || CONFIG.defaultSearchEngine;
      adBlockEnabled = state.adBlockEnabled !== undefined ? state.adBlockEnabled : true;
    }
    if (history.length > 100) history = history.slice(-100);
    if (bookmarks.length > 200) bookmarks = bookmarks.slice(-200);
  } catch (e) {
    console.error('Failed to load state:', e);
  }
}

function saveState() {
  try {
    localStorage.setItem('tb-state-v3', JSON.stringify({
      bookmarks, history, theme, searchEngine, adBlockEnabled,
    }));
  } catch (e) {
    console.error('Failed to save state:', e);
  }
}

function applyTheme(t) {
  theme = t;
  document.documentElement.setAttribute('data-theme', t);
  if (webApp) {
    webApp.setBackgroundColor(t === 'dark' ? '#0f172a' : '#f5f7fa');
    webApp.setHeaderColor(t === 'dark' ? '#0f172a' : '#f5f7fa');
  }
  if (themeToggleCheckbox) themeToggleCheckbox.checked = t === 'dark';
  saveState();
}

function toggleTheme() {
  applyTheme(theme === 'light' ? 'dark' : 'light');
}

// ==================== Tab Management ====================

function createTab(url, title, makeActive = false) {
  const id = ++tabCounter;
  const tab = {
    id,
    url,
    title: title || 'بارگذاری...',
    favicon: '',
    createdAt: Date.now(),
    lastAccess: Date.now(),
    history: [url],
    historyIndex: 0,
    canGoBack: false,
    canGoForward: false,
    loading: false,
    error: null,
  };
  tabs.push(tab);

  const viewEl = createTabView(id);
  tabViews.appendChild(viewEl);

  if (makeActive || tabs.length === 1) {
    setActiveTab(id);
  }

  if (url) {
    loadUrlInTab(id, url);
  }

  renderTabs();
  return id;
}

function createTabView(tabId) {
  const div = document.createElement('div');
  div.id = `tab-view-${tabId}`;
  div.className = 'tab-view';
  div.innerHTML = `
    <div class="start-screen active" id="start-${tabId}">
      <div class="start-content">
        <div class="start-logo">🌐</div>
        <h1 class="start-title">مینی براوزر تلگرام</h1>
        <p class="start-subtitle">مرورگر امن و سریع برای Telegram Mini App و وب</p>
        <div class="quick-links" id="quick-links-${tabId}"></div>
      </div>
    </div>
    <div class="web-view-container" id="container-${tabId}" style="display:none;">
      <iframe class="web-view" id="web-view-${tabId}" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-pointer-lock allow-presentation allow-modals" referrerpolicy="no-referrer" src="about:blank"></iframe>
      <div id="loading-${tabId}" class="loading-overlay">
        <div class="spinner"></div>
        <div class="loading-text">بارگذاری...</div>
      </div>
      <div id="error-${tabId}" class="error-panel">
        <div class="error-content">
          <div class="error-icon">⚠</div>
          <h2 id="error-title-${tabId}">خطا</h2>
          <p id="error-desc-${tabId}"></p>
          <button class="btn-primary" onclick="retryTab(${tabId})">تلاش مجدد</button>
          <button class="btn-secondary" onclick="goHomeTab(${tabId})">صفحه اصلی</button>
        </div>
      </div>
    </div>
  `;
  return div;
}

function setActiveTab(tabId) {
  activeTabId = tabId;
  const tab = tabs.find(t => t.id === tabId);
  if (!tab) return;

  // Update views visibility
  document.querySelectorAll('.tab-view').forEach(v => v.classList.remove('active'));
  const view = document.getElementById(`tab-view-${tabId}`);
  if (view) view.classList.add('active');

  // Show/hide start screen vs web view
  const startEl = document.getElementById(`start-${tabId}`);
  const container = document.getElementById(`container-${tabId}`);
  if (tab.url && tab.url !== 'about:blank') {
    if (startEl) startEl.style.display = 'none';
    if (container) container.style.display = 'flex';
  } else {
    if (startEl) startEl.style.display = 'flex';
    if (container) container.style.display = 'none';
  }

  renderTabs();
  updateAddressBar(tab);
  updateNavButtons(tab);
  updateBookmarkBtn(tab);
}

function closeTab(tabId) {
  const index = tabs.findIndex(t => t.id === tabId);
  if (index < 0) return;

  // Stop loading if active
  if (controllers[tabId]) {
    controllers[tabId].abort();
    delete controllers[tabId];
  }

  tabs.splice(index, 1);

  // Remove view
  const view = document.getElementById(`tab-view-${tabId}`);
  if (view) view.remove();

  if (tabs.length === 0) {
    createTab('https://www.google.com', 'صفحه اصلی', true);
  } else if (activeTabId === tabId) {
    const newIndex = Math.min(index, tabs.length - 1);
    setActiveTab(tabs[newIndex].id);
  } else {
    renderTabs();
  }
}

function getTab(tabId) {
  return tabs.find(t => t.id === tabId);
}

function getActiveTab() {
  return getTab(activeTabId);
}

// ==================== URL Handling ====================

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

function isSearchQuery(input) {
  const trimmed = input.trim();
  if (!trimmed) return false;
  // If it looks like a URL (has domain structure), it's not a search
  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : 'https://' + trimmed);
    if (url.hostname.includes('.') && !url.pathname.includes(' ')) return false;
  } catch {
    return true;
  }
  return true;
}

function getSearchUrl(query, engine) {
  const eng = CONFIG.searchEngines[engine] || CONFIG.searchEngines.google;
  return eng.url.replace('%s', encodeURIComponent(query));
}

function getDomain(urlString) {
  try { return new URL(urlString).hostname; } catch { return ''; }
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

function getFavicon(domain) {
  return `https://www.google.com/s2/favicons?domain=${domain}&sz=32`;
}

// ==================== Navigation ====================

async function loadUrlInTab(tabId, urlString) {
  const tab = getTab(tabId);
  if (!tab) return;

  const normalized = normalizeUrl(urlString);
  if (!normalized) return;

  if (!isValidUrl(normalized)) {
    showTabError(tabId, 'آدرس نامعتبر است', 'فقط آدرس‌های با https:// مجاز هستند.');
    return;
  }

  const hostname = getDomain(normalized);
  if (isPrivateIp(hostname)) {
    showTabError(tabId, 'دسترسی محدود است', 'آدرس‌های داخلی و آیپی‌های شخصی مسدود شده‌اند.');
    return;
  }

  // Stop any existing load
  if (controllers[tabId]) {
    controllers[tabId].abort();
  }

  // Update tab state
  tab.url = normalized;
  tab.title = 'بارگذاری...';
  tab.loading = true;
  tab.error = null;
  tab.canGoBack = false;
  tab.canGoForward = false;

  if (!tab.history.includes(normalized)) {
    tab.history.push(normalized);
    tab.historyIndex = tab.history.length - 1;
    if (tab.history.length > 50) tab.history.shift();
  }

  // Add to global history
  addToHistory(normalized, getTitleFromUrl(normalized));

  renderTabs();
  updateAddressBar(tab);
  updateNavButtons(tab);
  showTabLoading(tabId, true);
  hideTabError(tabId);

  // Show web view, hide start
  const startEl = document.getElementById(`start-${tabId}`);
  const container = document.getElementById(`container-${tabId}`);
  if (startEl) startEl.style.display = 'none';
  if (container) container.style.display = 'flex';

  const controller = new AbortController();
  controllers[tabId] = controller;

  try {
    const result = await fetchViaProxy(normalized, tabId, controller.signal);
    if (controller.signal.aborted) return;

    tab.loading = false;
    tab.title = result.title || getDomain(normalized);
    tab.favicon = getFavicon(hostname);
    tab.lastAccess = Date.now();
    tab.canGoBack = tab.historyIndex > 0;
    tab.canGoForward = tab.historyIndex < tab.history.length - 1;

    renderTabs();
    updateAddressBar(tab);
    updateNavButtons(tab);
    showTabLoading(tabId, false);

    renderHtmlInTab(tabId, result.html, normalized);
  } catch (err) {
    if (controller.signal.aborted) return;
    tab.loading = false;
    tab.error = err.message;
    renderTabs();
    updateAddressBar(tab);
    showTabLoading(tabId, false);
    showTabError(tabId, 'خطا در بارگذاری', err.message || 'صفحه بارگذاری نشد.');
  }
}

function goHomeTab(tabId) {
  const tab = getTab(tabId);
  if (!tab) return;
  const startEl = document.getElementById(`start-${tabId}`);
  const container = document.getElementById(`container-${tabId}`);
  const iframe = document.getElementById(`web-view-${tabId}`);
  if (startEl) startEl.style.display = 'flex';
  if (container) container.style.display = 'none';
  if (iframe) iframe.src = 'about:blank';
  tab.url = '';
  tab.title = 'صفحه اصلی';
  tab.loading = false;
  tab.error = null;
  renderTabs();
  updateAddressBar(tab);
  updateNavButtons(tab);
  hideTabError(tabId);
}

function retryTab(tabId) {
  const tab = getTab(tabId);
  if (tab && tab.url) {
    loadUrlInTab(tabId, tab.url);
  }
}

async function fetchViaProxy(url, tabId, signal) {
  const encodedUrl = encodeURIComponent(url);
  const fullProxyUrl = `${CONFIG.proxyUrl}?url=${encodedUrl}`;
  const headers = {
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Cache-Control': 'no-cache',
  };
  // Session ID is managed by proxy via X-Session-ID response header.
  // Frontend does not send a client-generated session ID. 

  const response = await fetch(fullProxyUrl, { method: 'GET', headers, signal, redirect: 'follow' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    const html = await response.text();
    // Extract title
    let title = '';
    const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
    if (titleMatch) title = titleMatch[1].replace(/<[^>]+>/g, '').trim();
    return { success: true, html, title, contentType };
  }
  throw new Error('نوع محتوای پشتیبانی نمی‌شود');
}

function renderHtmlInTab(tabId, html, baseUrl) {
  try {
    const iframe = document.getElementById(`web-view-${tabId}`);
    if (!iframe) return;

    const fixed = fixRelativeUrls(html, baseUrl);
    const secured = addSecurityMeta(fixed, baseUrl);

    iframe.srcdoc = secured;
  } catch (err) {
    showTabError(tabId, 'خطا در نمایش', err.message);
  }
}

function fixRelativeUrls(html, baseUrl) {
  try {
    const parsedBase = new URL(baseUrl);
    const temp = document.createElement('div');
    temp.innerHTML = html;

    temp.querySelectorAll('img[src], script[src], link[href], a[href], [srcset], [data-src], [poster]').forEach(el => {
      const attr = el.tagName === 'A' ? 'href' : el.tagName === 'LINK' ? 'href' : 'src';
      const val = el.getAttribute(attr);
      if (!val) return;
      try {
        if (!val.startsWith('http') && !val.startsWith('data:') && !val.startsWith('blob:') && !val.startsWith('javascript:')) {
          if (val.startsWith('//')) {
            el.setAttribute(attr, 'https:' + val);
          } else {
            el.setAttribute(attr, new URL(val, parsedBase).href);
          }
        }
      } catch {}
    });

    // Rewrite url() in inline style
    temp.querySelectorAll('[style]').forEach(el => {
      const style = el.getAttribute('style');
      const newStyle = style.replace(/url\(['"]?([^'")]*)['"]?\)/gi, (match, val) => {
        if (!val || val.startsWith('data:') || val.startsWith('blob:') || val.startsWith('#')) return match;
        try {
          let resolved = val;
          if (val.startsWith('//')) resolved = 'https:' + val;
          else if (!val.startsWith('http')) resolved = new URL(val, parsedBase).href;
          return `url(${resolved})`;
        } catch { return match; }
      });
      if (newStyle !== style) el.setAttribute('style', newStyle);
    });

    return temp.innerHTML;
  } catch {
    return html;
  }
}

function addSecurityMeta(html, baseUrl) {
  const domain = baseUrl ? new URL(baseUrl).hostname : '';
  const baseTag = domain ? `<base href="${baseUrl}">` : '';
  const meta = `
    ${baseTag}
    <meta name="referrer" content="no-referrer">
    <meta http-equiv="X-Content-Type-Options" content="nosniff">
    <meta http-equiv="Content-Security-Policy" content="default-src 'self' https: data: blob: 'unsafe-inline'; script-src 'self' https: 'unsafe-inline'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';">
  `;
  if (html.includes('</head>')) {
    return html.replace('</head>', meta + '</head>');
  }
  return meta + html;
}

// ==================== Navigation Controls ====================

function goBack() {
  const tab = getActiveTab();
  if (!tab || tab.historyIndex <= 0) return;
  tab.historyIndex--;
  const url = tab.history[tab.historyIndex];
  tab.canGoBack = tab.historyIndex > 0;
  tab.canGoForward = tab.historyIndex < tab.history.length - 1;
  renderTabs();
  updateNavButtons(tab);
  loadUrlInTab(tab.id, url);
}

function goForward() {
  const tab = getActiveTab();
  if (!tab || tab.historyIndex >= tab.history.length - 1) return;
  tab.historyIndex++;
  const url = tab.history[tab.historyIndex];
  tab.canGoBack = tab.historyIndex > 0;
  tab.canGoForward = tab.historyIndex < tab.history.length - 1;
  renderTabs();
  updateNavButtons(tab);
  loadUrlInTab(tab.id, url);
}

function reload() {
  const tab = getActiveTab();
  if (tab && tab.url) {
    loadUrlInTab(tab.id, tab.url);
  }
}

function stop() {
  const tab = getActiveTab();
  if (!tab) return;
  if (controllers[tab.id]) {
    controllers[tab.id].abort();
    delete controllers[tab.id];
  }
  tab.loading = false;
  renderTabs();
  updateAddressBar(tab);
  showTabLoading(tab.id, false);
}

// ==================== Address Bar ====================

function updateAddressBar(tab) {
  const t = tab || getActiveTab();
  if (!t) return;
  urlInput.value = t.url || '';
  securityIndicator.textContent = t.url ? getDomain(t.url) : 'ایمن';
}

function handleAddressBarInput() {
  const input = urlInput.value.trim();
  if (!input) return;
  const tab = getActiveTab();
  if (!tab) return;

  if (isSearchQuery(input)) {
    const searchUrl = getSearchUrl(input, searchEngine);
    loadUrlInTab(tab.id, searchUrl);
  } else {
    loadUrlInTab(tab.id, input);
  }
}

// ==================== History & Bookmarks ====================

function addToHistory(url, title) {
  const entry = { url, title, timestamp: Date.now() };
  history = history.filter(h => h.url !== url);
  history.unshift(entry);
  if (history.length > 100) history.pop();
  saveState();
}

function toggleBookmark() {
  const tab = getActiveTab();
  if (!tab || !tab.url) return;
  const idx = bookmarks.indexOf(tab.url);
  if (idx >= 0) {
    bookmarks.splice(idx, 1);
  } else {
    bookmarks.push({
      url: tab.url,
      title: tab.title || getDomain(tab.url),
      favicon: tab.favicon || getFavicon(getDomain(tab.url)),
      addedAt: Date.now(),
    });
  }
  saveState();
  renderBookmarks();
  updateBookmarkBtn(tab);
}

function updateBookmarkBtn(tab) {
  const t = tab || getActiveTab();
  if (!t || !t.url) return;
  const isMarked = bookmarks.some(b => b.url === t.url);
  // Visual update would go here if we had a bookmark button in top bar
}

function removeBookmark(url) {
  bookmarks = bookmarks.filter(b => b.url !== url);
  saveState();
  renderBookmarks();
}

function renderBookmarks() {
  bookmarkList.innerHTML = '';
  if (bookmarks.length === 0) {
    bookmarkList.innerHTML = '<div class="empty-state">نشان‌ شهری موجود نیست</div>';
    return;
  }
  bookmarks.slice().reverse().forEach(item => {
    const div = document.createElement('div');
    div.className = 'item';
    div.innerHTML = `
      <div class="item-favicon"><img src="${item.favicon}" onerror="this.style.display='none';this.parentElement.textContent='🌐'"></div>
      <div class="item-info">
        <div class="item-title">${escapeHtml(item.title)}</div>
        <div class="item-url">${escapeHtml(item.url)}</div>
      </div>
      <button class="item-remove" onclick="removeBookmark('${escapeHtml(item.url)}')">✕</button>
    `;
    div.addEventListener('click', (e) => {
      if (e.target.classList.contains('item-remove')) return;
      loadUrlInTab(activeTabId, item.url);
      closePanelEl(bookmarkPanel, bookmarkOverlay);
    });
    bookmarkList.appendChild(div);
  });
}

function renderHistory() {
  historyList.innerHTML = '';
  if (history.length === 0) {
    historyList.innerHTML = '<div class="empty-state">تاریخچه موجود نیست</div>';
    return;
  }
  history.forEach(item => {
    const date = new Date(item.timestamp).toLocaleString('fa-IR');
    const div = document.createElement('div');
    div.className = 'item';
    div.innerHTML = `
      <div class="item-favicon"><img src="${getFavicon(getDomain(item.url))}" onerror="this.style.display='none';this.parentElement.textContent='🌐'"></div>
      <div class="item-info">
        <div class="item-title">${escapeHtml(item.title)}</div>
        <div class="item-url">${escapeHtml(item.url)}</div>
      </div>
      <div style="font-size:11px;color:var(--text-secondary);">${date}</div>
    `;
    div.addEventListener('click', () => {
      loadUrlInTab(activeTabId, item.url);
      closePanelEl(historyPanel, historyOverlay);
    });
    historyList.appendChild(div);
  });
}

function renderQuickLinks() {
  const links = [
    { title: 'گوگل', url: 'https://www.google.com', icon: '🔍' },
    { title: 'ویکی‌پدیا فارسی', url: 'https://fa.wikipedia.org', icon: '📚' },
    { title: 'بی‌بی‌سی فارسی', url: 'https://www.bbc.com/persian', icon: '📰' },
    { title: 'گیت‌هاب', url: 'https://github.com', icon: '🐙' },
  ];
  quickLinks.innerHTML = '';
  links.forEach(link => {
    const div = document.createElement('div');
    div.className = 'quick-link';
    div.innerHTML = `
      <div class="item-favicon" style="background:var(--accent-color);color:white;">${link.icon}</div>
      <div class="ql-text">${escapeHtml(link.title)}</div>
    `;
    div.addEventListener('click', () => loadUrlInTab(activeTabId, link.url));
    quickLinks.appendChild(div);
  });
  // Also render in each tab's start screen
  tabs.forEach(tab => {
    const ql = document.getElementById(`quick-links-${tab.id}`);
    if (ql) {
      ql.innerHTML = quickLinks.innerHTML;
      // Re-bind events
      ql.querySelectorAll('.quick-link').forEach((el, i) => {
        el.addEventListener('click', () => loadUrlInTab(tab.id, links[i].url));
      });
    }
  });
}

// ==================== UI Rendering ====================

function renderTabs() {
  tabList.innerHTML = '';
  tabs.forEach(tab => {
    const tabEl = document.createElement('div');
    tabEl.className = `tab ${tab.id === activeTabId ? 'active' : ''}`;
    tabEl.innerHTML = `
      <span class="tab-title">${escapeHtml(tab.title || 'بارگذاری...')}</span>
      <button class="close-tab" onclick="closeTab(${tab.id}); event.stopPropagation();" title="بستن تب">✕</button>
    `;
    tabEl.addEventListener('click', () => setActiveTab(tab.id));
    tabList.appendChild(tabEl);
  });
}

function updateNavButtons(tab) {
  const t = tab || getActiveTab();
  if (!t) return;
  backBtn.disabled = !t.canGoBack;
  forwardBtn.disabled = !t.canGoForward;
  backBtn.classList.toggle('active', t.canGoBack);
  forwardBtn.classList.toggle('active', t.canGoForward);
  stopBtn.classList.toggle('active', t.loading);
  reloadBtn.classList.toggle('active', !t.loading);
}

function showTabLoading(tabId, show) {
  const overlay = document.getElementById(`loading-${tabId}`);
  if (overlay) overlay.classList.toggle('visible', show);
}

function showTabError(tabId, title, desc) {
  const panel = document.getElementById(`error-${tabId}`);
  const titleEl = document.getElementById(`error-title-${tabId}`);
  const descEl = document.getElementById(`error-desc-${tabId}`);
  if (panel) {
    panel.classList.add('visible');
    if (titleEl) titleEl.textContent = title;
    if (descEl) descEl.textContent = desc;
  }
}

function hideTabError(tabId) {
  const panel = document.getElementById(`error-${tabId}`);
  if (panel) panel.classList.remove('visible');
}

// ==================== Panel Management ====================

function openPanelEl(panel, overlay) {
  panel.classList.add('open');
  overlay.classList.add('visible');
}

function closePanelEl(panel, overlay) {
  panel.classList.remove('open');
  overlay.classList.remove('visible');
}

// ==================== Settings ====================

function initSettings() {
  searchEngineSelect.value = searchEngine;
  adblockToggle.checked = adBlockEnabled;
  themeToggleCheckbox.checked = theme === 'dark';
}

searchEngineSelect.addEventListener('change', (e) => {
  searchEngine = e.target.value;
  saveState();
});

adblockToggle.addEventListener('change', (e) => {
  adBlockEnabled = e.target.checked;
  saveState();
});

themeToggleCheckbox.addEventListener('change', () => {
  applyTheme(themeToggleCheckbox.checked ? 'dark' : 'light');
});

// ==================== Event Listeners ====================

function setupEventListeners() {
  // Address bar
  goBtn.addEventListener('click', handleAddressBarInput);
  urlInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') handleAddressBarInput(); });
  retryBtn.addEventListener('click', () => { const t = getActiveTab(); if (t && t.url) loadUrlInTab(t.id, t.url); });
  homeBtn.addEventListener('click', () => goHomeTab(activeTabId));

  // Nav controls
  backBtn.addEventListener('click', goBack);
  forwardBtn.addEventListener('click', goForward);
  reloadBtn.addEventListener('click', reload);
  stopBtn.addEventListener('click', stop);

  // Tab new
  tabNewBtn.addEventListener('click', () => {
    createTab('https://www.google.com', 'تب جدید', true);
  });

  // Menu
  bottomNavItems.menu.addEventListener('click', () => openPanelEl(sidePanel, sidePanelOverlay));
  bottomNavItems.home.addEventListener('click', () => goHomeTab(activeTabId));
  bottomNavItems.bookmarks.addEventListener('click', () => openPanelEl(bookmarkPanel, bookmarkOverlay));
  bottomNavItems.history.addEventListener('click', () => openPanelEl(historyPanel, historyOverlay));
  bottomNavItems.tabs.addEventListener('click', () => {
    // Just show tabs - they're already visible at top
    closePanelEl(sidePanel, sidePanelOverlay);
  });

  // Side panel
  closePanel.addEventListener('click', () => closePanelEl(sidePanel, sidePanelOverlay));
  sidePanelOverlay.addEventListener('click', () => closePanelEl(sidePanel, sidePanelOverlay));

  panelNewTab.addEventListener('click', () => {
    closePanelEl(sidePanel, sidePanelOverlay);
    createTab('https://www.google.com', 'تب جدید', true);
  });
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
  panelSettings.addEventListener('click', () => {
    closePanelEl(sidePanel, sidePanelOverlay);
    initSettings();
    openPanelEl(settingsPanel, settingsOverlay);
  });
  panelAbout.addEventListener('click', () => {
    closePanelEl(sidePanel, sidePanelOverlay);
    showError('درباره برنامه', 'مینی براوزر تلگرام — نسخه ۳.۰\nرایگان، بدون Railway، تنها Cloudflare Pages + GitHub.\nایزلاسیون sandboxed iframe، مسدودسازی تبلیغات، جست‌وجو، و التب.');
  });

  // Panel closes
  closeBookmarkPanel.addEventListener('click', () => closePanelEl(bookmarkPanel, bookmarkOverlay));
  bookmarkOverlay.addEventListener('click', () => closePanelEl(bookmarkPanel, bookmarkOverlay));
  closeHistoryPanel.addEventListener('click', () => closePanelEl(historyPanel, historyOverlay));
  historyOverlay.addEventListener('click', () => closePanelEl(historyPanel, historyOverlay));
  closeSettingsPanel.addEventListener('click', () => closePanelEl(settingsPanel, settingsOverlay));
  settingsOverlay.addEventListener('click', () => closePanelEl(settingsPanel, settingsOverlay));

  // URL input focus
  urlInput.addEventListener('focus', () => urlInput.select());

  // Bookmark toggle via keyboard (Ctrl/Cmd + D)
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'd') {
      e.preventDefault();
      toggleBookmark();
    }
  });
}

// ==================== Error / Utils ====================

function showError(title, desc) {
  errorTitle.textContent = title;
  errorDesc.textContent = desc;
  errorPanel.classList.add('visible');
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function getTitleFromUrl(url) {
  try {
    const d = new URL(url).hostname;
    return d.replace('www.', '');
  } catch {
    return url;
  }
}

// ==================== Start ====================

init();

// Export for module usage
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { isValidUrl, isPrivateIp, normalizeUrl, createTab, loadUrlInTab };
}
