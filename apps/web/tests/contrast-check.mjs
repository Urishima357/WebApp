import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const port = Number(process.argv[2]);
const width = Number(process.argv[3] || 1440);
assert(Number.isInteger(port) && port > 0 && port <= 65535, "Pass the isolated test browser's CDP port.");
assert(Number.isInteger(width) && width >= 320, "Pass a valid viewport width.");
const url = new URL(process.argv[4] ?? "http://127.0.0.1:5180/");
assert(url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname) && !url.username && !url.password, "Use a local synthetic test deployment.");
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find((t) => t.type === "page" && t.url.startsWith(`${url.origin}/`));
assert(target, "Local isolated test tab required");
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let id = 0;
const pending = new Map();
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  const call = pending.get(message.id);
  if (!call) return;
  clearTimeout(call.timer);
  pending.delete(message.id);
  if (message.error) call.reject(new Error(message.error.message));
  else call.resolve(message.result);
};
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const call = ++id;
    const timer = setTimeout(() => { pending.delete(call); reject(new Error(`Timeout: ${method}`)); }, 10000);
    pending.set(call, { resolve, reject, timer });
    ws.send(JSON.stringify({ id: call, method, params }));
  });
}
async function js(expression) {
  const result = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  assert(!result.exceptionDetails, "Contrast evaluation failed");
  return result.result.value;
}
async function waitUntil(condition, label) {
  for (let i = 0; i < 150; i++) {
    if (await js(condition)) return;
    await delay(40);
  }
  assert.fail(`Page did not settle: ${label}`);
}

function inspectContrast() {
  // CSS gradients are bounded conservatively. For opaque color stops every
  // interpolated channel lies between the component minima and maxima. The
  // bounds must pass over the whole surface, not just at its midpoint.
  const linear = c => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
  const rgb = s => {
    if (s === "transparent") return [0, 0, 0, 0];
    const srgb = s.match(/^color\(srgb\s+(.*)\)$/i);
    const match = srgb ?? s.match(/^rgba?\((.*)\)$/i);
    if (!match) return undefined;
    const values = match[1].trim().split(/[\s,/]+/);
    if (values.length < 3 || values.length > 4) return undefined;
    const channels = values.map((v, index) => Math.min(index === 3 ? 1 : 255, Math.max(0,
      parseFloat(v) * (v.endsWith("%") ? index === 3 ? .01 : 2.55 : srgb && index < 3 ? 255 : 1))));
    return channels.every(Number.isFinite) ? channels.concat(channels.length === 3 ? [1] : []) : undefined;
  };
  const blend = (foreground, background) => [0, 1, 2].map(i => foreground[i] * foreground[3] + background[i] * (1 - foreground[3])).concat(1);
  const lum = color => .2126 * linear(color[0]) + .7152 * linear(color[1]) + .0722 * linear(color[2]);
  const colorBounds = colors => [0, 1, 2].reduce((bounds, i) => {
    bounds.min.push(Math.min(...colors.map(color => color[i])));
    bounds.max.push(Math.max(...colors.map(color => color[i])));
    return bounds;
  }, { min: [], max: [] });
  function corners({ min, max }) {
    return Array.from({ length: 8 }, (_, mask) => min.map((value, i) => mask & (1 << i) ? max[i] : value).concat(1));
  }
  function splitLayers(value) {
    const result = []; let depth = 0; let start = 0;
    for (let i = 0; i < value.length; i++) {
      if (value[i] === "(") depth++;
      else if (value[i] === ")") depth--;
      else if (value[i] === "," && depth === 0) { result.push(value.slice(start, i).trim()); start = i + 1; }
    }
    result.push(value.slice(start).trim());
    return result;
  }
  function layers(style) {
    const background = rgb(style.backgroundColor);
    if (!background) return;
    const result = [[background]];
    for (const image of splitLayers(style.backgroundImage).reverse()) {
      if (image === "none") continue;
      // Only sRGB interpolation supports the channel bounds used below.
      if (!/^(?:repeating-)?(?:linear|radial|conic)-gradient\(/.test(image)) return;
      const [first, ...rest] = splitLayers(image.slice(image.indexOf("(") + 1, -1));
      const [colorSpace] = first.match(/\bin\s+[\w-]+/) ?? [];
      if (colorSpace && colorSpace !== "in srgb") return;
      const stopColor = stop => stop.match(/^(rgba?\([^)]*\)|color\(srgb\s+[^)]*\)|transparent)(?=\s|$)/i)?.[1];
      const firstColor = stopColor(first);
      const stops = (firstColor ? [firstColor, ...rest.map(stopColor)] : rest.map(stopColor));
      if (stops.length < 2 || stops.some(stop => !stop || !rgb(stop))) return;
      result.push(stops.map(rgb));
    }
    return result;
  }
  const description = el => ({ tag: el.tagName, class: typeof el.className === "string" ? el.className : "", field: el.getAttribute("name") ?? undefined });
  const failures = [], unknown = [];
  let checked = 0, gradients = 0;
  for (const el of document.querySelectorAll("body *")) {
    const formControl = el.matches("input:not([type=hidden], [type=checkbox], [type=radio], [type=range], [type=file]), select, textarea");
    const ownText = [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    if (!ownText && !formControl) continue;
    if (el.matches("script, style, noscript, option, :disabled") || el.closest("[inert], .sr-only, dialog:not([open]), [hidden]")) continue;
    const style = getComputedStyle(el), rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height || style.visibility !== "visible" || style.display === "none" ||
        el.closest("details:not([open])") && !el.closest("summary")) continue;
    if (el.matches(".skip-link:not(:focus)") || (el.closest(".operations-sidebar") && style.opacity === "0")) continue;
    if (style.clipPath.startsWith("inset(50%")) continue;
    let opacity = 1;
    for (let parent = el; parent; parent = parent.parentElement) opacity *= Number(getComputedStyle(parent).opacity);
    if (opacity === 0) continue;
    let bounds = { min: [255, 255, 255], max: [255, 255, 255] }, stack = [], backedByGradient = false;
    // Once an opaque layer is found, lower layers cannot affect its text.
    let unsupported = false;
    for (let parent = el; parent; parent = parent.parentElement) {
      const parentStyle = getComputedStyle(parent);
      const parsed = layers(parentStyle);
      if (!parsed) { unsupported = true; break; }
      for (let i = parsed.length - 1; i >= 0; i--) {
        stack.push(parsed[i]);
        backedByGradient ||= i > 0;
        if (parsed[i].every(color => color[3] === 1)) break;
      }
      if (stack.at(-1).every(color => color[3] === 1)) break;
      if (parent.matches(".login-screen") && parent.querySelector(".login-backdrop")) { unsupported = true; break; }
    }
    const placeholder = formControl && !el.value && el.getAttribute("placeholder")?.trim();
    const foregroundStyle = placeholder ? getComputedStyle(el, "::placeholder") : style;
    const foreground = rgb(foregroundStyle.color);
    if (unsupported || !foreground) { unknown.push(description(el)); continue; }
    for (const layer of stack.reverse()) {
      bounds = colorBounds(layer.flatMap(stop => corners(bounds).map(background => blend(stop, background))));
    }
    const luminance = lum(bounds.min), upper = lum(bounds.max);
    const candidates = corners(bounds);
    const ratios = candidates.map(background => {
      const levels = [lum(blend(foreground, background)), lum(background)].sort((a, b) => b - a);
      return (levels[0] + .05) / (levels[1] + .05);
    });
    // If background luminance could equal foreground luminance, contrast can be 1:1.
    const foregroundLum = lum(foreground);
    const ratio = foregroundLum >= luminance && foregroundLum <= upper ? 1 : Math.min(...ratios);
    const large = parseFloat(foregroundStyle.fontSize) >= 24 || parseFloat(foregroundStyle.fontSize) >= 18.66 && Number(foregroundStyle.fontWeight) >= 700;
    checked++;
    if (backedByGradient) gradients++;
    if (ratio < (large ? 3 : 4.5)) failures.push({ ...description(el), ratio: Math.round(ratio * 100) / 100, required: large ? 3 : 4.5, fg: foregroundStyle.color, min: bounds.min.map(Math.round), max: bounds.max.map(Math.round) });
  }
  return { checked, gradients, failures, unknown };
}

const results = [];
try {
  await cdp("Page.bringToFront");
  await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width, height: 960, deviceScaleFactor: 1, mobile: false });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await waitUntil("!!document.querySelector('.operations-shell:not([inert]), .login-form form')", "initial session ready");
  const navigation = await js(`Array.from(document.querySelectorAll('.operations-sidebar nav a'), a => a.hash)`);
  for (const hash of navigation.length ? [...navigation, "#/lainnya"] : [""]) {
    if (hash) {
      await js(`location.hash = ${JSON.stringify(hash)}`);
      const nav = hash === "#/lainnya" ? ".ops-more-menu" : `.operations-sidebar a[href="${hash}"][aria-current="page"]`;
      await waitUntil(`location.hash === ${JSON.stringify(hash)} && !!document.querySelector(${JSON.stringify(nav)}) && !document.querySelector('dialog.session-shield[open]')`, hash);
    }
    await waitUntil("!Array.from(document.querySelectorAll('.main-content [role=status]')).some(el => /Memuat|Mengambil/i.test(el.textContent))", "data settled");
    await js("document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))");
    const result = await js(`(${inspectContrast.toString()})()`);
    assert(result.checked > 0, "No visible text measured");
    results.push({ path: hash || "masuk", ...result });
  }
  if (!navigation.length) console.log("Signed out: checked login only.");
  console.log(JSON.stringify(results, null, 2));
  assert(results.every(result => !result.failures.length), "Text contrast below required limit (see selectors above)");
  assert(results.every(result => !result.unknown.length), "Unmeasured background or color; inspect the reported selectors, do not count as passing.");
} finally {
  ws.close();
}
