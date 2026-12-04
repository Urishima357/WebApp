import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Connect to an isolated Chromium test browser with the app open. This test
// does not create or modify business data. Start from a signed-out session.
const port = Number(process.argv[2]);
assert(Number.isInteger(port) && port > 0 && port <= 65535, "Pass the test browser's CDP port.");
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find((t) => t.type === "page" && /^http:\/\/(127\.0\.0\.1|localhost):5180\//.test(t.url));
assert(target, "Open the local app on port 5180 in an isolated test browser first.");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
const pending = new Map(), errors = [];
let nextId = 0;
socket.onmessage = ({ data }) => {
  const msg = JSON.parse(data);
  if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.text);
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
async function waitFor(selector) {
  for (let i = 0; i < 100; i++) {
    if (await js(`!!document.querySelector(${JSON.stringify(selector)})`)) return;
    await delay(50);
  }
  assert.fail(`Condition did not settle: ${selector}`);
}
async function viewport(width, height = 900) {
  await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await js("document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))");
  const size = await js("[innerWidth, document.documentElement.scrollWidth, document.querySelectorAll('h1').length]");
  assert.deepEqual(size, [width, width, 1]);
}
async function click(selector) {
  const point = await js(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.disabled) return null;
    el.scrollIntoView({block: 'center'});
    const r = el.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  assert(point, `Control not available: ${selector}`);
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
}
async function key(value, shift = false) {
  const input = { key: value, code: value === " " ? "Space" : value, modifiers: shift ? 8 : 0,
    windowsVirtualKeyCode: { Tab: 9, Enter: 13, " ": 32 }[value] };
  await cdp("Input.dispatchKeyEvent", { ...input, type: "keyDown" });
  await cdp("Input.dispatchKeyEvent", { ...input, type: "keyUp" });
}

const submitLogin = '.login-form button[type="submit"]';
const passwordField = '.login-form input[name="password"]';
const passwordToggle = '.login-password-toggle';
try {
  await cdp("Runtime.enable");
  await waitFor(passwordField);
  assert.equal(await js("document.querySelectorAll('.login-form form').length"), 1);
  assert.equal(await js("document.querySelectorAll('a[href*=pilot]').length"), 0);
  assert(await js("document.querySelector('.login-backdrop').decode().then(() => true)"));
  for (const [width, height] of [[320, 640], [375, 812], [768, 1024], [812, 375], [1440, 900]]) {
    await viewport(width, height);
    assert(await js(`Array.from(document.querySelectorAll('.login-form :is(input, button, summary)'), el => el.getBoundingClientRect()).every(r => r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth)`));
    assert(await js(`(() => {
      const card = document.querySelector('.login-form').getBoundingClientRect();
      const brand = document.querySelector('.login-header').getBoundingClientRect();
      return card.top >= brand.bottom && Math.abs((card.left + card.right) / 2 - innerWidth / 2) < 1;
    })()`));
  }
  console.log("PASS responsive login at 320, 375, 768, 812 landscape, and 1440 px; 44 px targets; workshop photo loaded and centered card clears the brand.");

  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  assert(await js(`!getComputedStyle(document.querySelector(${JSON.stringify(submitLogin)})).transitionProperty.includes('transform')`));
  for (const width of [375, 1440]) {
    await viewport(width);
    await click(submitLogin);
    assert.equal(await js("document.activeElement.name"), "email");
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
    assert(await js("document.querySelector('.login-help').open && document.querySelector('.login-help p').innerText.includes('Hubungi pengelola')"));
    await click('.login-help summary');
    assert(await js("!document.querySelector('.login-help').open"));
  }
  console.log("PASS empty submit focuses Email; Tab reaches password, visibility and help; Space reveals password and opens help; clicks hide password and close help; reduced motion disables spatial transition.");

  const { GARASI_TEST_EMAIL: email, GARASI_TEST_PASSWORD: password } = process.env;
  assert.equal(Boolean(email), Boolean(password), "Set both GARASI_TEST_EMAIL and GARASI_TEST_PASSWORD, or neither.");
  if (email && password) {
    await click('.login-form input[name="email"]');
    await cdp("Input.insertText", { text: email });
    await click('.login-form input[name="password"]');
    await cdp("Input.insertText", { text: password });
    await click('.login-form button[type="submit"]');
    await waitFor(".operations-shell .page-body");
    if (await js("!!document.querySelector('.operations-sidebar a[href=\"#/ringkasan\"]')")) {
      await waitFor('.workshop-summary');
      assert.equal(await js("document.querySelector('h1').textContent"), "Ringkasan");
      for (const width of [1440, 375]) {
        await viewport(width);
        await click('.workshop-summary a[href="#/bengkel"]');
        await waitFor('.page-body .ops-grid');
        await click(`${width <= 760 ? '.operations-bottom-nav' : '.operations-sidebar'} a[href="#/ringkasan"]`);
        await waitFor('.workshop-summary');
      }
      await viewport(1440);
      await click('.workshop-summary a[href="#/penerimaan"]');
      await waitFor('.page-body .ops-grid');
      await click('.operations-sidebar a[href="#/ringkasan"]');
      await waitFor('.workshop-summary');
      const summaryRequests = "performance.getEntriesByType('resource').filter(entry => entry.name.endsWith('/pilot/api/summary')).length";
      const beforeReload = await js(summaryRequests);
      await click('.page-actions button');
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await js(`${summaryRequests} > ${beforeReload} && !document.querySelector('.page-actions button')?.disabled`)) break;
        if (attempt === 99) assert.fail("Ringkasan reload did not complete");
        await delay(50);
      }
      await click('.workshop-summary a[href="#/stok"]');
      console.log("PASS Owner starts on Ringkasan; mobile/desktop dashboard links open Bengkel, Barang Masuk, and Stok.");
    } else {
      await click('.operations-sidebar a[href="#/stok"]');
    }
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await js("document.querySelector('h1')?.textContent === 'Stok' && !!document.querySelector('.page-body > .panel')")) break;
      if (attempt === 99) assert.fail("The Stok view did not load");
      await delay(50);
    }
    await viewport(375);
    await click('.operations-bottom-nav a[href="#/lainnya"]');
    await waitFor(".more-menu");
    await click(".more-menu .button");
    await waitFor('input[autocomplete="current-password"]');
    console.log("PASS Laravel login, stock data, mobile menu, and logout.");
  } else {
    console.log("SKIP authenticated UI flow (no test account supplied).");
  }
  assert.deepEqual(errors, []);
} finally {
  socket.close();
}
