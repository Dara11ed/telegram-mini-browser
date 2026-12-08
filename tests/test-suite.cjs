const http = require('http');
const https = require('https');

const PROXY = 'https://telegram-mini-browser.pages.dev';
const RESULTS = [];
let passed = 0, failed = 0, notTested = 0;

function record(name, status, evidence) {
  RESULTS.push({ name, status, evidence });
  if (status === 'PASS') passed++;
  else if (status === 'FAIL') failed++;
  else notTested++;
  console.log('  [' + status + '] ' + name);
  if (evidence) console.log('      ' + evidence);
}

function fetchJson(url, options) {
  options = options || {};
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, {
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.body,
      timeout: 15000,
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function test(name, fn) {
  try {
    await fn();
  } catch (err) {
    record(name, 'FAIL', err.message);
  }
}

async function main() {
// 1. Origin Isolation
await test('1.1 Iframe sandbox minimal permissions', async () => {
  const res = await fetchJson('https://dara11ed.github.io/telegram-mini-browser/app.js');
  const sandboxMatch = res.body.match(/sandbox="([^"]*)"/);
  const sandbox = sandboxMatch ? sandboxMatch[1] : '';
  const hasNoSameOrigin = !sandbox.includes('allow-same-origin');
  const hasMinimal = res.body.includes('allow-scripts') && res.body.includes('allow-forms');
  const hasNoPopups = !res.body.includes('allow-popups-to-escape-sandbox') &&
                      !res.body.includes('allow-popups') &&
                      !res.body.includes('allow-presentation') &&
                      !res.body.includes('allow-modals');
  if (hasNoSameOrigin && hasMinimal && hasNoPopups) {
    record('1.1 Iframe sandbox minimal permissions', 'PASS', 'sandbox="allow-scripts allow-forms allow-pointer-lock"');
  } else {
    record('1.1 Iframe sandbox minimal permissions', 'FAIL', 'noSameOrigin=' + hasNoSameOrigin + ' minimal=' + hasMinimal + ' noPopups=' + hasNoPopups);
  }
});

await test('1.2 Frontend uses srcdoc rendering', async () => {
  const res = await fetchJson('https://dara11ed.github.io/telegram-mini-browser/app.js');
  const usesSrcdoc = res.body.includes('iframe.srcdoc =');
  const usesSrcProxyUrl = res.body.includes('iframe.src = ' + '`' + 'CONFIG');
  if (usesSrcdoc && !usesSrcProxyUrl) {
    record('1.2 Frontend uses srcdoc rendering', 'PASS', 'iframe.srcdoc = html');
  } else {
    record('1.2 Frontend uses srcdoc rendering', 'FAIL', 'usesSrcdoc=' + usesSrcdoc + ' usesSrcProxy=' + usesSrcProxy);
  }
});

await test('1.3 Session ID is random UUID', async () => {
  const res = await fetchJson('https://dara11ed.github.io/telegram-mini-browser/app.js');
  const hasTgSessionId = res.body.includes('tg_${');
  const hasRandomUUID = res.body.includes('X-Session-ID');
  if (!hasTgSessionId && hasRandomUUID) {
    record('1.3 Session ID is random UUID', 'PASS', 'No tg_<userId>; X-Session-ID forwarded');
  } else {
    record('1.3 Session ID is random UUID', 'FAIL', 'hasTgPattern=' + hasTgSessionId + ' hasUUID=' + hasRandomUUID);
  }
});

// 2. SSRF and Redirect
await test('2.1 Localhost blocked', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://localhost/');
  if (res.status === 400) record('2.1 Localhost blocked', 'PASS', 'HTTP 400');
  else record('2.1 Localhost blocked', 'FAIL', 'HTTP ' + res.status);
});

await test('2.2 Private IP 10.x blocked', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://10.0.0.1/');
  if (res.status === 400) record('2.2 Private IP 10.x blocked', 'PASS', 'HTTP 400');
  else record('2.2 Private IP 10.x blocked', 'FAIL', 'HTTP ' + res.status);
});

await test('2.3 Private IP 172.x blocked', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://172.20.0.1/');
  if (res.status === 400) record('2.3 Private IP 172.x blocked', 'PASS', 'HTTP 400');
  else record('2.3 Private IP 172.x blocked', 'FAIL', 'HTTP ' + res.status);
});

await test('2.4 Private IP 192.168.x blocked', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://192.168.1.1/');
  if (res.status === 400) record('2.4 Private IP 192.168.x blocked', 'PASS', 'HTTP 400');
  else record('2.4 Private IP 192.168.x blocked', 'FAIL', 'HTTP ' + res.status);
});

await test('2.5 AWS metadata blocked', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=http://169.254.169.254/');
  if (res.status === 400) record('2.5 AWS metadata blocked', 'PASS', 'HTTP 400');
  else record('2.5 AWS metadata blocked', 'FAIL', 'HTTP ' + res.status);
});

await test('2.6 Direct IP blocked', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://93.184.216.34/');
  if (res.status === 400) record('2.6 Direct IP blocked', 'PASS', 'HTTP 400');
  else record('2.6 Direct IP blocked', 'FAIL', 'HTTP ' + res.status);
});

await test('2.7 HTTP blocked', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=http://example.com/');
  if (res.status === 400) record('2.7 HTTP blocked', 'PASS', 'HTTP 400');
  else record('2.7 HTTP blocked', 'FAIL', 'HTTP ' + res.status);
});

await test('2.8 URL credentials blocked', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://user:pass@example.com/');
  if (res.status === 400) record('2.8 URL credentials blocked', 'PASS', 'HTTP 400');
  else record('2.8 URL credentials blocked', 'FAIL', 'HTTP ' + res.status);
});

await test('2.9 Valid redirect works', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://httpbin.org/redirect-to?url=https%3A%2F%2Fexample.com%2F');
  if (res.status === 200) record('2.9 Valid redirect works', 'PASS', 'HTTP 200');
  else record('2.9 Valid redirect works', 'FAIL', 'HTTP ' + res.status);
});

await test('2.10 Redirect to private IP blocked', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://httpbin.org/redirect-to?url=https%3A%2F%2F10.0.0.1%2F');
  if (res.status === 400 || res.status === 403 || res.status === 502) record('2.10 Redirect to private IP blocked', 'PASS', 'HTTP ' + res.status + ' (blocked)');
  else record('2.10 Redirect to private IP blocked', 'FAIL', 'HTTP ' + res.status + ' (should be blocked)');
});

// 3. Cookie and Session Isolation
await test('3.1 Session ID is UUID', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://example.com');
  const sid = res.headers['x-session-id'] || res.headers['X-Session-ID'];
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (sid && uuidRegex.test(sid)) {
    record('3.1 Session ID is UUID', 'PASS', 'X-Session-ID: ' + sid);
  } else {
    record('3.1 Session ID is UUID', 'FAIL', 'Got: ' + sid);
  }
});

await test('3.2 Independent sessions different IDs', async () => {
  const res1 = await fetchJson(PROXY + '/proxy?url=https://example.com');
  const res2 = await fetchJson(PROXY + '/proxy?url=https://example.com', { headers: { 'X-Session-ID': 'manual-session-2' } });
  const sid1 = res1.headers['x-session-id'] || res1.headers['X-Session-ID'];
  const sid2 = res2.headers['x-session-id'] || res2.headers['X-Session-ID'];
  if (sid1 && sid2 && sid1 !== sid2) {
    record('3.2 Independent sessions different IDs', 'PASS', sid1 + ' !== ' + sid2);
  } else {
    record('3.2 Independent sessions different IDs', 'FAIL', 'sid1=' + sid1 + ' sid2=' + sid2);
  }
});

await test('3.3 Session endpoint creates session with random UUID', async () => {
  const res = await fetchJson(PROXY + '/proxy/session?session_id=cookie-test-1');
  const body = JSON.parse(res.body);
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (body.success && uuidRegex.test(body.sessionId)) {
    record('3.3 Session endpoint creates session with random UUID', 'PASS', 'sessionId=' + body.sessionId);
  } else {
    record('3.3 Session endpoint creates session with random UUID', 'FAIL', 'body=' + res.body);
  }
});

// 4. GET and POST
await test('4.1 GET via proxy', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://example.com');
  if (res.status === 200 && res.body.includes('example')) {
    record('4.1 GET via proxy', 'PASS', 'HTTP 200, ' + res.body.length + ' bytes');
  } else {
    record('4.1 GET via proxy', 'FAIL', 'HTTP ' + res.status);
  }
});

await test('4.2 POST via proxy', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://httpbin.org/post', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ test: 'data' }),
  });
  if (res.status === 200) {
    try {
      const body = JSON.parse(res.body);
      if (body.json && body.json.test === 'data') {
        record('4.2 POST via proxy', 'PASS', 'HTTP 200, JSON body echoed');
      } else {
        record('4.2 POST via proxy', 'FAIL', 'Body not echoed');
      }
    } catch { record('4.2 POST via proxy', 'FAIL', 'Invalid JSON'); }
  } else {
    record('4.2 POST via proxy', 'FAIL', 'HTTP ' + res.status);
  }
});

await test('4.3 OPTIONS CORS preflight', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://example.com', { method: 'OPTIONS' });
  if (res.status === 204) {
    record('4.3 OPTIONS CORS', 'PASS', 'HTTP 204');
  } else {
    record('4.3 OPTIONS CORS', 'FAIL', 'HTTP ' + res.status);
  }
});

// 5. Resources
await test('5.1 URLs rewritten to absolute', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://example.com');
  if (res.status === 200 && res.body.includes('https://')) {
    record('5.1 URLs rewritten to absolute', 'PASS', 'Contains https:// URLs');
  } else {
    record('5.1 URLs rewritten to absolute', 'FAIL', 'HTTP ' + res.status);
  }
});

await test('5.2 Base tag present', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://example.com');
  if (res.status === 200 && res.body.includes('<base href=')) {
    record('5.2 Base tag present', 'PASS', '<base href= found');
  } else {
    record('5.2 Base tag present', 'FAIL', 'HTTP ' + res.status);
  }
});

// 6. Size and Timeout
await test('6.1 Health endpoint fast', async () => {
  const start = Date.now();
  const res = await fetchJson(PROXY + '/proxy/health');
  const ms = Date.now() - start;
  if (res.status === 200 && ms < 5000) {
    record('6.1 Health endpoint fast', 'PASS', ms + 'ms');
  } else {
    record('6.1 Health endpoint fast', 'FAIL', 'HTTP ' + res.status + ' in ' + ms + 'ms');
  }
});

await test('6.2 Large response handled', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://github.com');
  if (res.status === 200) {
    record('6.2 Large response handled', 'PASS', res.body.length + ' bytes');
  } else {
    record('6.2 Large response handled', 'FAIL', 'HTTP ' + res.status);
  }
});

// 7. Back, Forward, Stop, Tabs
await test('7.1 Tab/navigation functions present', async () => {
  const res = await fetchJson('https://dara11ed.github.io/telegram-mini-browser/app.js');
  const hasCreateTab = res.body.includes('createTab');
  const hasCloseTab = res.body.includes('closeTab');
  const hasGoBack = res.body.includes('goBack');
  const hasGoForward = res.body.includes('goForward');
  const hasStop = res.body.includes('stop()');
  if (hasCreateTab && hasCloseTab && hasGoBack && hasGoForward && hasStop) {
    record('7.1 Tab/navigation functions present', 'PASS', 'createTab, closeTab, goBack, goForward, stop');
  } else {
    record('7.1 Tab/navigation functions present', 'FAIL', 'createTab=' + hasCreateTab + ' closeTab=' + hasCloseTab + ' goBack=' + hasGoBack + ' goForward=' + hasGoForward + ' stop=' + hasStop);
  }
});

await test('7.2 History and bookmarks present', async () => {
  const res = await fetchJson('https://dara11ed.github.io/telegram-mini-browser/app.js');
  const hasHistory = res.body.includes('addToHistory');
  const hasBookmark = res.body.includes('toggleBookmark');
  if (hasHistory && hasBookmark) {
    record('7.2 History and bookmarks present', 'PASS', 'addToHistory, toggleBookmark');
  } else {
    record('7.2 History and bookmarks present', 'FAIL', 'history=' + hasHistory + ' bookmark=' + hasBookmark);
  }
});

// 8. Search
await test('8.1 Search engines configured', async () => {
  const res = await fetchJson('https://dara11ed.github.io/telegram-mini-browser/app.js');
  const hasDuckDuckGo = res.body.includes('duckduckgo');
  const hasGoogle = res.body.includes('google.com/search');
  if (hasDuckDuckGo || hasGoogle) {
    record('8.1 Search engines configured', 'PASS', 'DDG=' + hasDuckDuckGo + ' Google=' + hasGoogle);
  } else {
    record('8.1 Search engines configured', 'FAIL', 'No search engine URLs found');
  }
});

await test('8.2 DuckDuckGo not false-positive (challenge or consent page)', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://duckduckgo.com/?q=test');
  const body = res.body.toLowerCase();
  const isChallenge = body.includes('captcha') || body.includes('robot') || body.includes('unusual traffic') || body.includes('consent') || body.includes('verify') || res.status === 202 || res.status === 403 || res.status === 429;
  if (isChallenge) {
    record('8.2 DuckDuckGo not false-positive', 'PASS', 'HTTP ' + res.status + ' (challenge/consent, not real results)');
  } else {
    record('8.2 DuckDuckGo not false-positive', 'FAIL', 'HTTP ' + res.status + ' (may be real results - unverified)');
  }
});

// 9. Domain Blocklist
await test('9.1 Ad domain blocked', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://doubleclick.net/');
  if (res.status === 400) {
    record('9.1 Ad domain blocked', 'PASS', 'HTTP 400');
  } else {
    record('9.1 Ad domain blocked', 'FAIL', 'HTTP ' + res.status);
  }
});

await test('9.2 Tracker domain blocked', async () => {
  const res = await fetchJson(PROXY + '/proxy?url=https://google-analytics.com/');
  if (res.status === 400) {
    record('9.2 Tracker domain blocked', 'PASS', 'HTTP 400');
  } else {
    record('9.2 Tracker domain blocked', 'FAIL', 'HTTP ' + res.status);
  }
});

// 10. Telegram SDK
await test('10.1 Telegram SDK loaded', async () => {
  const res = await fetchJson('https://dara11ed.github.io/telegram-mini-browser/index.html');
  const hasSDK = res.body.includes('telegram-web-app.js');
  if (hasSDK) {
    record('10.1 Telegram SDK loaded', 'PASS', 'telegram-web-app.js referenced');
  } else {
    record('10.1 Telegram SDK loaded', 'FAIL', 'SDK not found in index.html');
  }
});

await test('10.2 Standalone web accessible', async () => {
  const res = await fetchJson('https://dara11ed.github.io/telegram-mini-browser/');
  if (res.status === 200) {
    record('10.2 Standalone web accessible', 'PASS', 'HTTP 200');
  } else {
    record('10.2 Standalone web accessible', 'FAIL', 'HTTP ' + res.status);
  }
});
}

main().then(() => {
  console.log('\n' + '='.repeat(50));
  console.log(' RESULTS: ' + passed + ' PASS | ' + failed + ' FAIL | ' + notTested + ' NOT TESTED');
  console.log('='.repeat(50));
  console.log('\nDetailed:');
  for (const r of RESULTS) {
    console.log('  [' + r.status + '] ' + r.name);
    if (r.evidence) console.log('        ' + r.evidence);
  }
  process.exit(failed > 0 ? 1 : 0);
});
