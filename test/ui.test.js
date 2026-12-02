// Browser-level UI regression tests: tab geometry, one-line title, form affordances.
// Uses a local Chrome/Edge install over the DevTools Protocol; no extra npm deps.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../src/server.js';
import { createAuth } from '../src/auth.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const chromePath = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.waiters = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
        return;
      }
      if (message.method && this.waiters.has(message.method)) {
        const callbacks = this.waiters.get(message.method);
        this.waiters.delete(message.method);
        for (const callback of callbacks) callback(message.params);
      }
      if (message.method && this.listeners.has(message.method)) {
        for (const callback of this.listeners.get(message.method)) callback(message.params);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  once(method) {
    return new Promise((resolve) => {
      const callbacks = this.waiters.get(method) || [];
      callbacks.push(resolve);
      this.waiters.set(method, callbacks);
    });
  }

  on(method, callback) {
    const callbacks = this.listeners.get(method) || [];
    callbacks.push(callback);
    this.listeners.set(method, callbacks);
  }
}

let server;
let baseUrl;
let chrome;
let profileDir;
let cdp;
let ws;
let browserReady = false;
let backupDir;
let pageErrors = [];

async function waitForCdpPort() {
  const activePortFile = path.join(profileDir, 'DevToolsActivePort');
  for (let i = 0; i < 80; i++) {
    if (fs.existsSync(activePortFile)) {
      const [port] = fs.readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/);
      if (port) return Number(port);
    }
    await sleep(100);
  }
  throw new Error('Chrome DevTools port did not appear');
}

async function setViewport(width, height = 900) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width <= 480,
  });
}

async function navigate(pathname = '/') {
  pageErrors = [];
  const loaded = cdp.once('Page.loadEventFired');
  await cdp.send('Page.navigate', { url: baseUrl + pathname });
  await Promise.race([loaded, sleep(4000)]);
  await cdp.send('Runtime.evaluate', {
    expression: 'document.fonts ? document.fonts.ready : Promise.resolve()',
    awaitPromise: true,
  });
  await sleep(250);
}

async function evaluate(expression) {
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.text || 'Runtime evaluation failed');
  return result.value;
}

const TAB_METRICS = `(() => {
  const tablist = document.querySelector('.tablist');
  const style = getComputedStyle(tablist);
  const before = getComputedStyle(tablist, '::before');
  const rect = tablist.getBoundingClientRect();
  const border = parseFloat(style.borderLeftWidth);
  const padding = parseFloat(style.paddingLeft);
  const gap = parseFloat(style.columnGap || style.gap || 0);
  const expectedColumn = (rect.width - 2 * border - 2 * padding - gap) / 2;
  const baseLeft = rect.left + border + parseFloat(before.left);
  const translate = new DOMMatrixReadOnly(before.transform).m41;
  const indicatorWidth = parseFloat(before.width);
  const indicatorRight = baseLeft + translate + indicatorWidth;
  const tabs = [...tablist.querySelectorAll('.tab')].map((tab) => {
    const r = tab.getBoundingClientRect();
    return { width: r.width, right: r.right, fill: r.width / expectedColumn };
  });
  return {
    active: tablist.dataset.active,
    strip: { left: rect.left, right: rect.right, width: rect.width },
    expectedColumn,
    indicator: { width: indicatorWidth, right: indicatorRight, translate },
    overflowPx: Math.max(0, indicatorRight - (rect.right - border)),
    tabs,
  };
})()`;

const TITLE_METRICS = `(() => {
  const title = document.querySelector('h1');
  const style = getComputedStyle(title);
  const range = document.createRange();
  range.selectNodeContents(title);
  const tops = [...new Set([...range.getClientRects()]
    .filter((r) => r.width > 0)
    .map((r) => Math.round(r.top)) )];
  return {
    text: title.textContent.replace(/\\s+/g, ' ').trim(),
    lines: tops.length,
    height: title.getBoundingClientRect().height,
    lineHeight: parseFloat(style.lineHeight),
    scrollWidth: title.scrollWidth,
    clientWidth: title.clientWidth,
    documentOverflow: document.documentElement.scrollWidth - window.innerWidth,
  };
})()`;

before(async () => {
  const pool = {
    execute: async () => [[]],
    query: async () => [[{ c: 0 }]],
    getConnection: () => ({ release: () => {} }),
    end: async () => {},
  };
  backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zonal-admin-ui-backup-'));
  const app = createApp({
    pool,
    auth: createAuth({ user: 'admin-test', password: 'admin-test-pass' }),
    config: { backup: { dir: backupDir, keep: 30, intervalHours: 24 } },
  });
  server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  if (!chromePath) return;
  profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zonal-ui-test-'));
  chrome = spawn(chromePath, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--hide-scrollbars',
    'about:blank',
  ], { stdio: 'ignore' });

  const port = await waitForCdpPort();
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((target) => target.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  cdp = new Cdp(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  cdp.on('Runtime.exceptionThrown', (params) => {
    pageErrors.push(params?.exceptionDetails?.text || 'uncaught exception');
  });
  browserReady = true;
});

after(async () => {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome?.kill(); } catch { /* ignore */ }
  if (profileDir) {
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  if (backupDir) {
    try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('tab indicator stays inside the tab strip', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  await setViewport(1024);
  await navigate();
  const media = await evaluate(TAB_METRICS);
  assert.ok(media.overflowPx <= 0.5, `Media indicator overflows by ${media.overflowPx}px`);

  await evaluate(`document.getElementById('tab-interpreters').click()`);
  await sleep(400);
  const interpreters = await evaluate(TAB_METRICS);
  assert.ok(interpreters.overflowPx <= 0.5, `Interpreters indicator overflows by ${interpreters.overflowPx}px`);
  assert.ok(interpreters.indicator.right <= interpreters.strip.right + 0.5,
    `Indicator right ${interpreters.indicator.right} exceeds strip right ${interpreters.strip.right}`);
});

test('both tab buttons fill their grid columns', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  await setViewport(1024);
  await navigate();
  const metrics = await evaluate(TAB_METRICS);
  assert.equal(metrics.tabs.length, 2);
  for (const [index, tab] of metrics.tabs.entries()) {
    assert.ok(tab.fill >= 0.92, `Tab ${index} fills only ${Math.round(tab.fill * 100)}% of its column`);
  }
});

test('title stays on one line at every target width', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  for (const width of [320, 375, 414, 768, 1024]) {
    await setViewport(width);
    await navigate();
    const metrics = await evaluate(TITLE_METRICS);
    assert.equal(metrics.lines, 1, `Title uses ${metrics.lines} lines at ${width}px`);
    assert.ok(metrics.height <= metrics.lineHeight * 1.35,
      `Title height ${metrics.height}px exceeds one line (${metrics.lineHeight}px) at ${width}px`);
    assert.ok(metrics.scrollWidth <= metrics.clientWidth + 1,
      `Title clips horizontally at ${width}px (${metrics.scrollWidth} > ${metrics.clientWidth})`);
    assert.ok(metrics.documentOverflow <= 1, `Page overflows horizontally by ${metrics.documentOverflow}px at ${width}px`);
  }
});

test('form exposes format placeholders and Lucide icon hooks', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  await setViewport(375);
  await navigate();
  const metrics = await evaluate(`(() => {
    const fields = ['#media-name', '#media-region', '#media-city', '#media-phone', '#media-email', '#lang-input'];
    const missing = fields.filter((selector) => {
      const el = document.querySelector(selector);
      return !el || !el.getAttribute('placeholder')?.trim();
    });
    return {
      missing,
      iconHooks: document.querySelectorAll('[data-lucide], svg.lucide').length,
      hasLucideScript: [...document.scripts].some((script) => /lucide/i.test(script.src)),
      phonePlaceholder: document.querySelector('#media-phone')?.getAttribute('placeholder') || '',
      phoneInputMode: document.querySelector('#media-phone')?.getAttribute('inputmode') || '',
      phoneHelp: document.querySelector('#media-phone-help')?.textContent || '',
    };
  })()`);
  assert.deepEqual(metrics.missing, [], `Fields missing placeholders: ${metrics.missing.join(', ')}`);
  assert.ok(metrics.iconHooks >= 8, `Expected at least 8 Lucide icon hooks, found ${metrics.iconHooks}`);
  assert.equal(metrics.hasLucideScript, true, 'Lucide script is not loaded');
  assert.match(metrics.phonePlaceholder, /^\+233/, 'Phone placeholder does not show a country code');
  assert.equal(metrics.phoneInputMode, 'tel', 'Phone inputmode must be tel so mobile keyboards expose +');
  for (const code of ['+233', '+231', '+232']) {
    assert.ok(metrics.phoneHelp.includes(code), `Phone help does not list ${code}`);
  }
});

test('email field matches the name field width', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  await setViewport(1024);
  await navigate();
  const widths = await evaluate(`(() => {
    const pair = (a, b) => ({
      name: document.querySelector(a).getBoundingClientRect().width,
      email: document.querySelector(b).getBoundingClientRect().width,
    });
    return { media: pair('#media-name', '#media-email') };
  })()`);
  assert.ok(Math.abs(widths.media.name - widths.media.email) <= 0.5,
    `Media email ${widths.media.email}px does not match name ${widths.media.name}px`);

  await evaluate(`document.getElementById('tab-interpreters').click()`);
  await sleep(200);
  const intWidths = await evaluate(`(() => {
    const name = document.querySelector('#int-name').getBoundingClientRect().width;
    const email = document.querySelector('#int-email').getBoundingClientRect().width;
    return { name, email };
  })()`);
  assert.ok(Math.abs(intWidths.name - intWidths.email) <= 0.5,
    `Interpreters email ${intWidths.email}px does not match name ${intWidths.name}px`);
  assert.ok(intWidths.email > 400, `Interpreters email is only ${intWidths.email}px wide on desktop`);
});

test('client rejects a phone whose country code does not match Country', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  await setViewport(768);
  await navigate();
  const result = await evaluate(`(async () => {
    const set = (selector, value) => {
      const el = document.querySelector(selector);
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    set('#media-name', 'Ama Mensah');
    set('#media-country', 'Ghana');
    set('#media-region', 'Greater Accra');
    set('#media-city', 'Accra');
    set('#media-phone', '+231 77 123 4567');
    set('#media-email', 'ama@example.com');
    document.querySelector('input[name="skills"]').checked = true;
    document.getElementById('submit-btn').click();
    await new Promise((resolve) => setTimeout(resolve, 250));
    return {
      error: document.querySelector('#media-phone-err').textContent,
      success: !document.getElementById('success-panel').hidden,
    };
  })()`);
  assert.match(result.error, /\+233/, `Expected a +233 guidance error, got: ${result.error}`);
  assert.equal(result.success, false, 'Mismatched country code should not submit');
});

test('skills group is framed without overflowing small screens', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  for (const width of [320, 375, 414]) {
    await setViewport(width);
    await navigate();
    const metrics = await evaluate(`(() => {
      const fieldset = document.querySelector('fieldset[data-field="skills"]');
      const legend = fieldset?.querySelector('legend');
      const panel = document.querySelector('.panel').getBoundingClientRect();
      const frame = fieldset?.getBoundingClientRect();
      const style = fieldset ? getComputedStyle(fieldset) : null;
      const legendStyle = legend ? getComputedStyle(legend) : null;
      return {
        exists: Boolean(fieldset),
        borderTop: style ? parseFloat(style.borderTopWidth) : 0,
        borderStyle: style?.borderTopStyle || 'none',
        radius: style ? parseFloat(style.borderTopLeftRadius) : 0,
        frameLeft: frame?.left ?? 0,
        frameRight: frame?.right ?? 0,
        panelLeft: panel.left,
        panelRight: panel.right,
        legendBackground: legendStyle?.backgroundColor || '',
        documentOverflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    })()`);
    assert.equal(metrics.exists, true, 'Skills fieldset is missing');
    assert.ok(metrics.borderTop >= 0.5, `Skills frame has no visible border at ${width}px`);
    assert.notEqual(metrics.borderStyle, 'none', `Skills frame border is not rendered at ${width}px`);
    assert.ok(metrics.radius >= 8, `Skills frame has no rounded corners at ${width}px`);
    assert.ok(metrics.frameLeft >= metrics.panelLeft - 0.5 && metrics.frameRight <= metrics.panelRight + 0.5,
      `Skills frame escapes the form panel at ${width}px`);
    assert.ok(metrics.documentOverflow <= 1, `Page overflows horizontally by ${metrics.documentOverflow}px at ${width}px`);
  }
});

test('Ghana +233245517660 is submitted with plus and country code', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  await setViewport(375);
  await navigate('/');
  await evaluate(`(() => {
    const panel = document.querySelector('#panel-media');
    const set = (id, value) => { document.getElementById(id).value = value; };
    set('media-name', 'Kwame Mensah');
    set('media-country', 'Ghana');
    set('media-region', 'Ashanti');
    set('media-city', 'Kumasi');
    set('media-phone', '+233245517660');
    set('media-email', 'kwame@example.com');
    panel.querySelector('input[name="skills"]').checked = true;
    window.fetch = async (url, init) => {
      window.__payload = JSON.parse(init.body);
      return { ok: true, status: 201, json: async () => ({ ok: true }) };
    };
    document.querySelector('#membership').requestSubmit();
  })()`);
  await sleep(300);
  const phone = await evaluate('window.__payload && window.__payload.phone');
  assert.equal(phone, '+233245517660');
});

test('admin is in the footer, not the form, and footer names the ministry', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  for (const width of [320, 375, 414, 768]) {
    await setViewport(width);
    await navigate('/');
    const metrics = await evaluate(`(() => {
      const form = document.querySelector('#membership');
      const footer = document.querySelector('footer.site-footer');
      const footerAdmin = footer ? footer.querySelector('.admin-link') : null;
      const footerNote = footer ? footer.querySelector('.site-footer-note') : null;
      return {
        hasAdminInForm: Boolean(form && form.querySelector('.admin-entry, .admin-link')),
        hasAdminInFooter: Boolean(footerAdmin),
        footerAdminText: footerAdmin ? footerAdmin.textContent.trim() : '',
        footerAdminHref: footerAdmin ? footerAdmin.getAttribute('href') : '',
        footerNote: footerNote ? footerNote.textContent.replace(/\\s+/g, ' ').trim() : '',
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    })()`);
    assert.equal(metrics.hasAdminInForm, false, 'Admin entry is still in the form');
    assert.equal(metrics.hasAdminInFooter, true, 'Admin link is not in the footer note area');
    assert.equal(metrics.footerAdminText, 'Admin');
    assert.equal(metrics.footerAdminHref, '/admin');
    assert.equal(metrics.footerNote, 'Deeper Christian Life Ministry, Ghana Zone');
    assert.ok(metrics.overflow <= 1, `Page overflows by ${metrics.overflow}px at ${width}px`);
  }
});

test('admin login page fits small screens and exposes credentials', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  for (const width of [320, 375, 414]) {
    await setViewport(width);
    await navigate('/admin/login');
    const metrics = await evaluate(`(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      hasUser: Boolean(document.querySelector('#admin-user')),
      hasPassword: Boolean(document.querySelector('#admin-password')),
      hasSubmit: Boolean(document.querySelector('#admin-login-btn')),
    }))()`);
    assert.ok(metrics.overflow <= 1, `Admin login overflows by ${metrics.overflow}px at ${width}px`);
    assert.equal(metrics.hasUser, true);
    assert.equal(metrics.hasPassword, true);
    assert.equal(metrics.hasSubmit, true);
  }
});

test('admin login uses one premium card and no blue UI accents', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  await setViewport(375);
  await navigate('/admin/login');
  const metrics = await evaluate(`(() => {
    const css = (el, prop) => el ? getComputedStyle(el).getPropertyValue(prop).trim() : '';
    const card = document.querySelector('.login-card');
    const submit = document.querySelector('#admin-login-btn');
    const kicker = document.querySelector('.login-kicker');
    const foot = document.querySelector('.login-foot a');
    return {
      cardCount: document.querySelectorAll('.login-card').length,
      hasBrandPanel: Boolean(document.querySelector('.login-brand')),
      bodyBackgroundImage: css(document.body, 'background-image'),
      submitBackground: css(submit, 'background-color'),
      kickerColor: css(kicker, 'color'),
      footColor: css(foot, 'color'),
      cardBorderColor: css(card, 'border-top-color'),
    };
  })()`);
  assert.equal(metrics.cardCount, 1);
  assert.equal(metrics.hasBrandPanel, false);
  assert.equal(metrics.bodyBackgroundImage, 'none');
  assert.notEqual(metrics.submitBackground, 'rgb(42, 59, 87)', 'submit still uses navy accent');
  assert.notEqual(metrics.kickerColor, 'rgb(71, 85, 124)', 'kicker still uses slate accent');
  assert.notEqual(metrics.footColor, 'rgb(71, 85, 124)', 'footer link still uses slate accent');
  assert.notEqual(metrics.cardBorderColor, 'rgb(42, 59, 87)', 'card still uses navy border');
});

test('admin login is compact, logo-free, untitled, and right-positioned', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  await setViewport(768);
  await navigate('/admin/login');
  const metrics = await evaluate(`(() => {
    const card = document.querySelector('.login-card');
    const shell = document.querySelector('.admin-auth');
    return {
      hasLogo: Boolean(document.querySelector('.login-seal, .login-brand img, .login-card img')),
      hasAdminAccessHeading: [...document.querySelectorAll('h1, h2')].some((el) => el.textContent.trim() === 'Admin Access'),
      hasAccessibleName: Boolean(card && (card.getAttribute('aria-label') === 'Zonal Hub Admin' || card.getAttribute('aria-labelledby'))),
      justifyItems: shell ? getComputedStyle(shell).justifyItems : '',
      alignItems: shell ? getComputedStyle(shell).alignItems : '',
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  })()`);
  assert.equal(metrics.hasLogo, false);
  assert.equal(metrics.hasAdminAccessHeading, false);
  assert.equal(metrics.hasAccessibleName, true);
  assert.equal(metrics.justifyItems, 'end');
  assert.equal(metrics.alignItems, 'center');
  assert.ok(metrics.overflow <= 1, `Admin login overflows by ${metrics.overflow}px`);
});

test('admin login reaches a dashboard with four tabs', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  await setViewport(768);
  await navigate('/admin/login');
  await evaluate(`(() => {
    document.querySelector('#admin-user').value = 'admin-test';
    document.querySelector('#admin-password').value = 'admin-test-pass';
    document.querySelector('#admin-login-btn').click();
  })()`);
  let pathname = '';
  for (let i = 0; i < 40; i += 1) {
    await sleep(150);
    try {
      pathname = await evaluate('location.pathname');
    } catch { /* navigation in flight */ }
    if (pathname.endsWith('/admin')) break;
  }
  assert.equal(pathname, '/admin');
  const tabs = await evaluate(`[...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent.trim())`);
  assert.deepEqual(tabs, ['Overview', 'Media', 'Interpreters', 'Backups']);
});

test('admin dashboard stays inside the viewport at every width', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  for (const width of [320, 375, 414, 768, 1024]) {
    await setViewport(width);
    await navigate('/admin');
    const metrics = await evaluate(`(() => {
      const tablist = document.querySelector('[role="tablist"]');
      const rect = tablist ? tablist.getBoundingClientRect() : null;
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        tablist: rect ? { left: rect.left, right: rect.right } : null,
        tabs: document.querySelectorAll('[role="tab"]').length,
      };
    })()`);
    assert.ok(metrics.overflow <= 1, `Admin dashboard overflows by ${metrics.overflow}px at ${width}px`);
    assert.equal(metrics.tabs, 4);
    assert.ok(metrics.tablist && metrics.tablist.left >= -0.5 && metrics.tablist.right <= width + 0.5,
      `Admin tab strip escapes the viewport at ${width}px`);
  }
});

test('admin dashboard survives failed analytics calls without uncaught errors', async (t) => {
  if (!browserReady) return t.skip('Chrome/Edge not found');
  await setViewport(375);
  await navigate('/admin');
  await sleep(600);
  assert.deepEqual(pageErrors, [], 'Dashboard threw during initial render');

  await evaluate(`(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = String(input);
      if (url.includes('/admin/api/breakdown/') || url.includes('/admin/api/submissions/')) {
        return Promise.reject(new Error('simulated offline'));
      }
      return originalFetch(input, init);
    };
    document.querySelector('#tab-media').click();
  })()`);
  await sleep(600);

  assert.deepEqual(pageErrors, [], 'Dashboard threw after analytics failed');
  const metrics = await evaluate(`(() => ({
    errorState: Boolean(document.querySelector('#media-chart .empty-state')),
    visiblePanels: [...document.querySelectorAll('[role="tabpanel"]')].filter((panel) => !panel.hidden).length,
  }))()`);
  assert.equal(metrics.errorState, true);
  assert.equal(metrics.visiblePanels, 1);
});
