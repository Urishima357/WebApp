import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Connect only to an isolated Chromium profile and a synthetic local app.
const port = Number(process.argv[2]);
assert(Number.isInteger(port) && port > 0 && port <= 65535, "Pass the test browser's CDP port.");
const url = new URL(process.argv[3] ?? "http://127.0.0.1:5180/");
assert.equal(url.protocol, "http:");
assert(["127.0.0.1", "localhost"].includes(url.hostname) && !url.username && !url.password, "Use a local test deployment.");
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find((t) => t.type === "page" && t.url.startsWith(`${url.origin}/`));
assert(target, "Open the local app in an isolated test browser first.");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
const pending = new Map(), errors = [], prompts = [];
let acceptPrompt = false;
let observeErrors = true;
let nextId = 0;
socket.onmessage = ({ data }) => {
  const msg = JSON.parse(data);
  if (observeErrors && msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.text);
  if (observeErrors && msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") errors.push("console.error");
  if (msg.method === "Page.javascriptDialogOpening") {
    prompts.push(msg.params.type);
    void cdp("Page.handleJavaScriptDialog", { accept: acceptPrompt }).catch((error) => errors.push(error.message));
  }
  const call = pending.get(msg.id);
  if (!call) return;
  pending.delete(msg.id);
  clearTimeout(call.timeout);
  if (msg.error) call.reject(new Error(msg.error.message));
  else call.resolve(msg.result);
};
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Timeout: ${method}`)); }, 8000);
    pending.set(id, { resolve, reject, timeout });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function js(expression) {
  const result = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  assert(!result.exceptionDetails, "Evaluation failed");
  return result.result.value;
}
async function waitUntil(condition, label) {
  for (let i = 0; i < 150; i++) {
    try { if (await js(condition)) return; }
    catch (error) { if (!/context|navigat|target closed/i.test(error.message)) throw error; }
    await delay(40);
  }
  assert.fail(`Condition did not settle: ${label}`);
}
const waitFor = (selector) => waitUntil(`!!document.querySelector(${JSON.stringify(selector)})`, selector);
const route = (hash) => waitFor(`.operations-sidebar a[href="${hash}"][aria-current="page"]`);
const noShield = () => waitUntil("!document.documentElement.hasAttribute('data-session-private') && !document.querySelector('dialog.session-shield[open]')", "session verified");

async function load(hash = "") {
  await cdp("Page.navigate", { url: `${url.origin}/${hash}` });
  // Runtime may briefly retain the previous document while Chromium commits navigation.
  await delay(100);
  await waitUntil(`location.hash === ${JSON.stringify(hash)} && document.readyState !== 'loading'`, `document ${hash || '/'}`);
}

async function select(selector) {
  await js(`document.querySelector(${JSON.stringify(selector)})?.select()`);
}

async function text(selector, value) {
  await click(selector);
  await select(selector);
  await cdp("Input.insertText", { text: value });
}

async function checkAssetRecovery() {
  const args = { urls: [`${url.origin}/src/main.tsx*`, `${url.origin}/assets/*.js` ] };
  observeErrors = false;
  try {
    await cdp("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp("Network.setBlockedURLs", args);
    await cdp("Page.reload", { ignoreCache: true });
    await delay(120);
    await waitUntil("!!document.querySelector('#startup-retry:not([hidden])') || !!document.querySelector('#app-startup:not([data-watching]) #startup-link')", "startup retry control");
    assert.equal(await js("document.querySelector('#startup-status').getAttribute('role')"), "status");
    const retry = await js("document.querySelector('#startup-retry').hidden ? '#startup-link' : '#startup-retry'");
    await cdp("Network.setBlockedURLs", { urls: [] });
    await click(retry);
    await waitUntil("!document.querySelector('#app-startup') && !!document.querySelector('#root h1')", "recovery reload");
  } finally {
    await cdp("Network.setBlockedURLs", { urls: [] });
    await cdp("Network.setCacheDisabled", { cacheDisabled: false });
    observeErrors = true;
  }
  console.log("PASS blocked application bundle exposes reload control; removing the block and activating the control mounts the application.");
}
async function viewport(width, height = 900) {
  await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await js("document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))");
  const [viewportWidth, contentWidth, layoutWidth, headings] = await js("[innerWidth, document.documentElement.scrollWidth, document.documentElement.clientWidth, document.querySelectorAll('h1').length]");
  assert.equal(viewportWidth, width);
  assert.equal(headings, 1);
  // A classic vertical scrollbar reduces clientWidth without overflowing horizontally.
  assert(contentWidth <= layoutWidth, `Horizontal overflow at ${width}px: content ${contentWidth}, available ${layoutWidth}`);
}
async function click(selector) {
  const point = await js(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.disabled || !el.getClientRects().length) return null;
    el.scrollIntoView({block: 'center'});
    const r = el.getBoundingClientRect();
    const parent = el.closest('.operations-sidebar')?.getBoundingClientRect();
    return {x:r.x+Math.min(r.width, parent ? parent.right-r.left : r.width)/2,y:r.y+r.height/2};
  })()`);
  assert(point, `Control not available: ${selector}`);
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
}
async function key(value, shift = false) {
  const input = { key: value, code: value === " " ? "Space" : value, modifiers: shift ? 8 : 0,
    windowsVirtualKeyCode: { Tab: 9, Enter: 13, Escape: 27, " ": 32 }[value] };
  await cdp("Input.dispatchKeyEvent", { ...input, type: "keyDown" });
  await cdp("Input.dispatchKeyEvent", { ...input, type: "keyUp" });
}

const submitLogin = '.login-form button[type="submit"]';
const passwordField = '.login-form input[name="password"]';
const passwordToggle = '.login-password-toggle';
const themeToggle = '.workspace-tools .theme-switch';
async function expectWorkspaceTheme(theme) {
  const expectedPaper = theme === 'dark' ? '#3a2316' : '#f4efea';
  const expectedPressed = theme === 'dark' ? 'true' : 'false';
  await waitUntil(`(() => {
    const shell = document.querySelector('.operations-shell:not([inert])');
    const toggle = shell?.querySelector('${themeToggle}');
    if (!shell || !toggle) return false;
    const style = getComputedStyle(shell);
    return shell.dataset.theme === '${theme}' && style.colorScheme === '${theme}' &&
      style.getPropertyValue('--paper').trim() === '${expectedPaper}' &&
      toggle.getAttribute('aria-pressed') === '${expectedPressed}' && !document.documentElement.hasAttribute('data-theme');
  })()`, `shared ${theme} workspace palette`);
}
try {
  await cdp("Runtime.discardConsoleEntries");
  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Network.enable");
  await cdp("Page.bringToFront");
  await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  // Reset prior browser state through the real UI, without changing business records.
  await waitUntil(`!!document.querySelector(${JSON.stringify(`${passwordField}, .operations-shell:not([inert]), .login-state button`)})`, "application ready");
  if (await js("!!document.querySelector('.operations-shell:not([inert])')")) {
    await click(".operations-sidebar .sidebar-bottom button");
  } else if (await js("document.querySelector('.login-state button')?.textContent === 'Muat ulang'")) {
    await click(".login-state button");
    await waitFor(".operations-shell:not([inert])");
    await click(".operations-sidebar .sidebar-bottom button");
  }
  await waitFor(passwordField);
  await load();
  await checkAssetRecovery();
  await waitFor(passwordField);
  assert.equal(await js("document.querySelectorAll('.login-form form').length"), 1);
  assert(await js("!document.querySelector('.theme-switch') && !document.documentElement.hasAttribute('data-theme')"));
  assert.equal(await js("getComputedStyle(document.querySelector('.login-form button[type=submit]')).backgroundColor"), 'rgb(91, 59, 42)');
  assert.equal(await js("document.querySelector('meta[name=theme-color]').content"), '#1a0f0a');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.login-form input'), el => [el.name, el.type])"),
    [["username", "text"], ["password", "password"]]);
  assert(await js("document.querySelector('.login-footer').textContent.includes('Owner atau Admin Staf')"));
  assert.equal(await js("document.querySelectorAll('a[href*=pilot]').length"), 0);
  assert(await js("document.querySelector('.login-backdrop').decode().then(() => true)"));
  for (const [width, height] of [[320, 640], [375, 812], [768, 1024], [812, 375], [1440, 900]]) {
    await viewport(width, height);
    assert(await js(`Array.from(document.querySelectorAll('.login-form :is(input, button, summary)'), el => el.getBoundingClientRect()).every(r => r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth)`));
    assert(await js(`(() => {
      const card = document.querySelector('.login-form').getBoundingClientRect();
      const brand = document.querySelector('.login-header').getBoundingClientRect();
      return card.top >= brand.bottom && Math.abs((card.left + card.right) / 2 - document.documentElement.clientWidth / 2) < 1;
    })()`), `Login card overlaps the brand or is not centered at ${width}px`);
  }
  console.log("PASS responsive login at 320, 375, 768, 812 landscape, and 1440 px; 44 px targets; workshop photo loaded and centered card clears the brand.");

  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  assert(await js(`!getComputedStyle(document.querySelector(${JSON.stringify(submitLogin)})).transitionProperty.includes('transform')`));
  for (const width of [375, 1440]) {
    await viewport(width);
    await click(submitLogin);
    assert.equal(await js("document.activeElement.name"), "username");
    await key("Tab");
    assert.equal(await js("document.activeElement.name"), "password");
    await key("Tab");
    assert(await js("document.activeElement.matches('.login-password-toggle:focus-visible') && getComputedStyle(document.activeElement).outlineStyle === 'solid'"));
    await key(" ");
    assert.equal(await js(`document.querySelector(${JSON.stringify(passwordField)}).type`), "text");
    await click(passwordToggle);
    assert.equal(await js(`document.querySelector(${JSON.stringify(passwordField)}).type`), "password");
    await key("Tab", true);
    assert.equal(await js("document.activeElement.name"), "password");
    await key("Tab");
    await key("Tab");
    assert(await js("document.activeElement.matches('.login-help summary:focus-visible')"));
    await key(" ");
    assert(await js("document.querySelector('.login-help').open && document.querySelector('.login-help p').innerText.includes('Minta Owner')"));
    await click('.login-help summary');
    assert(await js("!document.querySelector('.login-help').open"));
  }
  console.log("PASS empty submit focuses Username; Tab reaches password, visibility and help; Space reveals password and opens help; clicks hide password and close help; reduced motion disables spatial transition.");

  const { GARASI_TEST_USERNAME: username, GARASI_TEST_PASSWORD: password } = process.env;
  assert.equal(Boolean(username), Boolean(password), "Set both GARASI_TEST_USERNAME and GARASI_TEST_PASSWORD, or neither.");
  if (username && password) {
    await viewport(1440);
    await text('.login-form input[name="username"]', username);
    await text(passwordField, password);
    await click(submitLogin);
    await waitFor(".operations-shell :is(.page-body, .workshop-summary)");
    await noShield();
    await waitFor(themeToggle);
    if (await js(`document.querySelector('${themeToggle}').getAttribute('aria-pressed') === 'true'`)) await click(themeToggle);
    await expectWorkspaceTheme('light');
    if (await js("!!document.querySelector('.operations-sidebar a[href=\"#/ringkasan\"]')")) {
      await waitFor('.workshop-summary');
      assert.equal(await js("document.querySelector('h1').textContent"), "Ringkasan");
      await waitFor('.board-active-number');
      assert.equal(await js("document.querySelector('.board-active h3').textContent.trim()"), 'WO aktif');
      assert(await js("!!document.querySelector('[data-testid=finance-expense]') && !!document.querySelector('.cashbook-trend')"));
      await click(themeToggle);
      await expectWorkspaceTheme('dark');
      await click('.finance-footnote a[href="#/pengeluaran"]');
      await route("#/pengeluaran");
      await expectWorkspaceTheme('dark');
      await js(`document.querySelector('${themeToggle}').focus()`);
      await key(' ');
      await expectWorkspaceTheme('light');
      assert(await js(`document.activeElement.matches('${themeToggle}:focus-visible')`));
      await cdp("Page.reload");
      await route("#/pengeluaran");
      await expectWorkspaceTheme('light');
      await click('.operations-sidebar a[href="#/ringkasan"]');
      await expectWorkspaceTheme('light');
      await waitFor('.board-freshness time');
      assert(Number.isFinite(await js("Date.parse(document.querySelector('.board-freshness time').dateTime)")));
      if (await js("!!document.querySelector('.board-status dl')")) {
        const [active, values, shares] = await js(`(() => {
          const rows = [...document.querySelectorAll('.board-status dl > div')];
          const number = node => Number(node.textContent.replace(/\\D/g, ''));
          return [number(document.querySelector('.board-active-number')), rows.map(row => number(row.querySelector('dd'))),
            rows.map(row => Number(row.style.getPropertyValue('--stage-share')))];
        })()`);
        assert.equal(values.reduce((sum, count) => sum + count, 0), active);
        assert.deepEqual(shares, values.map((count) => active ? count / active : 0));
      }
      for (const width of [1440, 1024, 768, 375, 320]) {
        await viewport(width);
        assert.equal(await js(`(() => {
          const cards = [...document.querySelectorAll('.board-queue-card')];
          const rows = [...document.querySelectorAll('.board-status dl > div')];
          return (!cards.length && Number(document.querySelector('.board-active-number').textContent) === 0) ||
            (cards.length === 3 && cards.every(card => {
              const label = card.querySelector('dt');
              const value = card.querySelector('strong');
              const row = rows.find(row => row.querySelector('dt').textContent.toLowerCase() === label.textContent.toLowerCase());
              return row?.querySelector('dd').textContent === value.textContent &&
                card.scrollWidth <= card.clientWidth && label.scrollWidth <= label.clientWidth;
            }));
        })()`), true, `Follow-up cards must fit and match the service counts at ${width}px`);
      }
      await viewport(1440);
      assert(await js(`(() => {
        const [active, completed, stock, receipts, status, queue, finance] =
          ['.board-active', '.board-completed', '.board-stock', '.board-receipts', '.board-status', '.board-queue', '.finance-overview']
          .map(selector => document.querySelector(selector).getBoundingClientRect());
        return finance.bottom < active.top && active.top === completed.top && completed.top === stock.top && stock.top === receipts.top &&
          active.right < stock.left && stock.right < receipts.left && active.bottom < status.top && status.top === queue.top && status.right < queue.left;
      })()`), "Desktop: cashbook, four operational metrics, then work status and follow-up");
      const rail = ".operations-shell .operations-sidebar";
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 600, y: 20 });
      await waitUntil(`document.querySelector('${rail}').offsetWidth === 72`, "rail collapsed before hover");
      const collapsed = await js(`document.querySelector('${rail}').offsetWidth`);
      const cardLeft = await js("document.querySelector('.board-active').getBoundingClientRect().left");
      const railPoint = await js(`(() => { const r = document.querySelector('${rail}').getBoundingClientRect(); return { x: r.left + 12, y: r.top + 20 }; })()`);
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...railPoint });
      assert(await js(`document.querySelector('${rail}').offsetWidth > ${collapsed} && document.querySelector('.board-active').getBoundingClientRect().left === ${cardLeft}`));
      for (const height of [900, 670]) {
        await viewport(1440, height);
        assert(await js(`(() => {
          const sidebar = document.querySelector('${rail}');
          const brand = sidebar.querySelector('.brand').getBoundingClientRect();
          const emblem = sidebar.querySelector('.brand-emblem').getBoundingClientRect();
          const first = sidebar.querySelector('nav a').getBoundingClientRect();
          const label = document.createRange();
          label.selectNodeContents(sidebar.querySelector('.brand > span'));
          const name = label.getBoundingClientRect();
          const clearance = ${height <= 760 ? 12 : 16};
          return sidebar.offsetWidth === 232 && emblem.left - brand.left >= 14 &&
            emblem.top - brand.top >= clearance && brand.bottom - emblem.bottom >= clearance &&
            name.left - emblem.right >= 12 && brand.right - name.right >= 14 &&
            first.top - brand.bottom >= 16 && first.height >= 44;
        })()`), `Sidebar brand and first link must have clear spacing at ${height}px height`);
      }
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      assert.equal(await js(`document.querySelector('${rail}').offsetWidth`), collapsed);
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 600, y: 20 });
      await js("document.querySelector('.skip-link').focus()");
      await key("Tab");
      assert(await js(`document.activeElement.matches('${rail} nav a:focus-visible') && document.querySelector('${rail}').offsetWidth > ${collapsed}`));
      await key("Tab", true);
      assert.equal(await js(`document.querySelector('${rail}').offsetWidth`), collapsed);
      await viewport(375);
      assert(await js(`(() => {
        const panels = ['.finance-overview', '.board-active', '.board-completed', '.board-stock', '.board-receipts', '.board-status', '.board-queue']
          .map(selector => document.querySelector(selector).getBoundingClientRect());
        return panels.every((panel, i) => i === 0 || panels[i - 1].bottom <= panel.top);
      })()`), "Mobile keeps cashbook above distinct operational details");
      for (const width of [1440, 375]) {
        await viewport(width);
        await click('.workshop-summary a[href="#/bengkel"]');
        await route("#/bengkel");
        await waitFor('.page-body');
        await click(`${width <= 760 ? '.operations-bottom-nav' : '.operations-sidebar'} a[href="#/ringkasan"]`);
        await waitFor('.workshop-summary');
      }
      await viewport(1440);
      await click('.workshop-summary a[href="#/penerimaan"]');
      await route("#/penerimaan");
      await waitFor('.page-body .panel');
      await click('.operations-sidebar a[href="#/ringkasan"]');
      await waitFor('.workshop-summary');
      await waitFor('.board-header button:not(:disabled)');
      const summaryRequests = "performance.getEntriesByType('resource').filter(entry => entry.name.endsWith('/pilot/api/summary')).length";
      const beforeReload = await js(summaryRequests);
      const previousUpdatedAt = await js("Date.parse(document.querySelector('.board-freshness time').dateTime)");
      await click('.board-header button');
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await js(`${summaryRequests} > ${beforeReload} && !document.querySelector('.board-header button')?.disabled && Date.parse(document.querySelector('.board-freshness time').dateTime) > ${previousUpdatedAt}`)) break;
        if (attempt === 99) assert.fail("Ringkasan reload did not complete");
        await delay(50);
      }
      await click('.workshop-summary a[href="#/stok"]');
      console.log("PASS Ringkasan: cashbook and metrics at 320–1440, working links and rail; theme carries to Pengeluaran and survives keyboard toggling and reload.");
    } else if (await js("!!document.querySelector('.operations-sidebar a[href=\"#/stok\"]') && location.hash !== '#/stok'")) {
      await click('.operations-sidebar a[href="#/stok"]');
    }
    const adminOnly = await js("!document.querySelector('.operations-sidebar a[href=\"#/stok\"]')");
    if (adminOnly) {
      await route("#/akun-staf");
      await click(themeToggle);
      await expectWorkspaceTheme('dark');
      await click(themeToggle);
      await expectWorkspaceTheme('light');
      await waitFor('.page-actions button:not(:disabled)');
      assert.deepEqual(await js("Array.from(document.querySelectorAll('.operations-sidebar nav a'), a => a.hash)"), ["#/akun-staf"]);
      assert.equal(await js("!!document.querySelector('.staff-list button[aria-label^=Kelola]')"), false);
      await click('.page-actions button');
      await waitFor('dialog.modal[open] select[name=role]');
      assert.deepEqual(await js("Array.from(document.querySelectorAll('dialog select[name=role] option'), o => o.value)"), ["", "bengkel", "gudang"]);
      await key('Escape');
      await waitUntil("!document.querySelector('dialog[open]')", "close staff form");
      await js("location.hash = '#/stok'");
      await waitUntil("location.hash === '#/akun-staf'", "Admin Staf cannot open stock");
      console.log('PASS Admin Staf: account-only navigation, staff-only role list and restricted routes.');
    } else {
    await route("#/stok");
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await js("document.querySelector('h1')?.textContent === 'Stok' && !!document.querySelector('.page-body .panel')")) break;
      if (attempt === 99) assert.fail("The Stok view did not load");
      await delay(50);
    }
    await viewport(1440);
    const sharedRail = ".operations-shell .operations-sidebar";
    const stockPanel = ".operations-shell .page-body .panel";
    await expectWorkspaceTheme('light');
    await click(themeToggle);
    await expectWorkspaceTheme('dark');
    const stockLeft = await js(`document.querySelector('${stockPanel}').getBoundingClientRect().left`);
    const point = await js(`(() => { const r = document.querySelector('${sharedRail}').getBoundingClientRect(); return {x:r.left+12,y:r.top+20}; })()`);
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    assert(await js(`document.querySelector('${sharedRail}').offsetWidth > 72 && document.querySelector('${stockPanel}').getBoundingClientRect().left === ${stockLeft}`));
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 600, y: 20 });
    await viewport(375);
    await click('.operations-bottom-nav a[href="#/lainnya"]');
    await waitFor(".operations-shell .more-menu");
    await expectWorkspaceTheme('dark');
    await click(themeToggle);
    await expectWorkspaceTheme('light');
    console.log("PASS Stok and Lainnya use the authenticated theme; desktop rail opens without shifting the stock panel.");
    const owner = await js("!!document.querySelector('.operations-sidebar a[href=\"#/akun-staf\"]')");
    if (owner) {
      await click('.ops-more-menu a[href="#/audit"]');
      await route("#/audit");
      await waitUntil("document.activeElement.matches('h1') && document.activeElement.textContent === 'Riwayat aktivitas'", "audit heading and focus");
      assert.equal(await js("document.querySelector('.operations-bottom-nav a[href=\"#/lainnya\"]').getAttribute('aria-current')"), "location");
      await viewport(1440);
      await click('.operations-sidebar a[href="#/akun-staf"]');
      await route("#/akun-staf");
      await waitFor(".page-actions button:not(:disabled)");
      await click(".page-actions button");
      await waitFor("dialog.modal[open] input[name='name']");
      assert(await js("!!document.activeElement.closest('dialog.modal[open]')"));
      await text("dialog input[name='name']", "Draf sintetis");
      const preserve = () => waitUntil(`location.hash === '#/akun-staf' && document.querySelector('dialog.modal[open] input[name="name"]')?.value === 'Draf sintetis'`, "draft preserved");
      const beforeEscape = prompts.length;
      await key("Escape");
      await preserve();
      assert.equal(prompts.length, beforeEscape + 1, "Escape asks once");
      const beforeBack = prompts.length;
      await js("history.back()");
      for (let turn = 0; prompts.length === beforeBack && turn < 100; turn++) await delay(40);
      await preserve();
      assert.equal(prompts.length, beforeBack + 1, "Back asks once");
      const beforeReload = prompts.length;
      await cdp("Page.reload");
      await preserve();
      assert.equal(prompts.length, beforeReload + 1, "Reload asks once");
      acceptPrompt = true;
      await key("Escape");
      acceptPrompt = false;
      await waitUntil("!document.querySelector('dialog.modal[open]') && document.activeElement.matches('.page-actions button')", "dialog focus restored");
      await click('.operations-sidebar a[href="#/audit"]');
      await route("#/audit");
      console.log("PASS Owner audit through mobile and desktop nav; dirty dialog Escape, Back, and reload each prompt once; cancellation preserves values; close returns focus.");
    } else {
      assert.equal(await js("!!document.querySelector('a[href=\"#/audit\"]')"), false);
      await js("location.hash = '#/audit'");
      await waitUntil("location.hash !== '#/audit' && !!document.querySelector('.operations-shell')", "staff audit route fallback");
      assert.equal(await js("!!document.querySelector('a[href=\"#/audit\"]')"), false);
      console.log("PASS Audit link and route unavailable to staff.");
    }

    if (await js("!!document.querySelector('.operations-sidebar a[href=\"#/bengkel\"]')")) {
      await load("#/bengkel/999999999");
      await route("#/bengkel");
      await waitFor('.page-body a[href="#/bengkel"]');
      await waitFor('.page-body [role="alert"]');
      assert.equal(await js("location.hash"), "#/bengkel/999999999");
      await js("document.querySelector('.page-body a[href=\"#/bengkel\"]').focus()");
      await key('Enter');
      await waitUntil("location.hash === '#/bengkel'", "back to work order list");
      console.log("PASS deep work-order link is retained on reload and its back link opens the list.");
    }
    }

    await viewport(375);
    await click('.operations-bottom-nav a[href="#/lainnya"]');
    await waitFor(".ops-more-menu");
    await click(".more-menu .button");
    await waitFor(passwordField);
    assert.equal(await js("!!document.querySelector('.operations-shell')"), false);
    console.log("PASS Laravel login and logout in the same tab; private workspace is unmounted after logout.");

    // A second test tab should receive the real cookie change notification.
    await text('.login-form input[name="username"]', username);
    await text(passwordField, password);
    await click(submitLogin);
    await waitFor(".operations-shell:not([inert])");
    await noShield();
    const peer = await cdp("Target.createTarget", { url: `${url.origin}/`, background: true });
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const other = targets.find((item) => item.id === peer.targetId);
      assert(other, "Second isolated test tab must be open");
      const peerSocket = new WebSocket(other.webSocketDebuggerUrl);
      try {
        await new Promise((resolve, reject) => { peerSocket.onopen = resolve; peerSocket.onerror = reject; });
        const peerWait = (condition, label) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(label)), 8000);
          peerSocket.onmessage = ({ data }) => {
            const message = JSON.parse(data);
            if (message.id !== 1) return;
            clearTimeout(timer);
            if (message.result?.result?.value === true) resolve();
            else reject(new Error(label));
          };
          peerSocket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { awaitPromise: true, returnByValue: true,
            expression: `new Promise(resolve => { const timer = setInterval(() => {
              if (${condition}) { clearInterval(timer); resolve(true); }
            }, 100); })` } }));
        });
        await peerWait("!!document.querySelector('.operations-shell')", "Second tab never mounted the workspace");
        await cdp("Page.bringToFront");
        await noShield();
        await viewport(1440);
        await click('.operations-sidebar .sidebar-bottom button');
        await waitFor(passwordField);
        await peerWait(`!document.querySelector('.operations-shell') && !!document.querySelector(${JSON.stringify(passwordField)})`,
          "Second tab retained its private workspace");
      } finally { peerSocket.close(); }
    } finally { await cdp("Target.closeTarget", { targetId: peer.targetId }); }
    console.log("PASS logout leaves both test tabs signed out, without retaining the prior workspace.");
  } else {
    console.log("SKIP authenticated UI flow (no test account supplied).");
  }
  assert.deepEqual(errors, []);
} finally {
  socket.close();
}
