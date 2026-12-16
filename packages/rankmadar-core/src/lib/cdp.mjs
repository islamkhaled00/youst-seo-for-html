/**
 * Minimal CDP driver — no dependencies.
 *
 * Node ships `fetch` and a global `WebSocket`, so a headless Chromium can be
 * driven directly over the DevTools protocol. This is what makes real pixel
 * measurement (not an estimate) possible without installing Playwright.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

export function findBrowser() {
  return CANDIDATES.find((p) => { try { return fs.existsSync(p); } catch { return false; } }) || null;
}

export async function withBrowser(fn, opts = {}) {
  const bin = findBrowser();
  if (!bin) throw new Error('لا يوجد Chrome/Edge — مرّر CHROME_PATH أو ثبّت متصفحاً.');
  const port = Number(opts.port) || 0;
  const actualPort = port || (9200 + Math.floor(Math.random() * 300));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-cdp-'));
  const proc = spawn(bin, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-dev-shm-usage',
    '--user-data-dir=' + profile, '--remote-debugging-port=' + actualPort, 'about:blank',
  ], { stdio: 'ignore' });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let wsUrl = null;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + actualPort + '/json/version');
      if (r.ok) { wsUrl = (await r.json()).webSocketDebuggerUrl; break; }
    } catch { /* not yet */ }
    await sleep(200);
  }
  if (!wsUrl) { try { proc.kill(); } catch { /* ignore */ } throw new Error('تعذّر تشغيل المتصفح على المنفذ ' + actualPort); }

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('WebSocket failed')); });
  let seq = 0;
  const waiting = new Map();
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.id && waiting.has(m.id)) { const cb = waiting.get(m.id); waiting.delete(m.id); cb(m); }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve) => {
    const id = ++seq;
    waiting.set(id, resolve);
    ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
  });

  const target = await send('Target.createTarget', { url: 'about:blank' });
  const attached = await send('Target.attachToTarget', { targetId: target.result.targetId, flatten: true });
  const sid = attached.result.sessionId;

  const api = {
    send,
    /** Evaluate an expression in the page and return its value. */
    async eval(expression, { awaitPromise = true } = {}) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise }, sid);
      if (r.result && r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.text || 'evaluate failed');
      return r.result && r.result.result ? r.result.result.value : undefined;
    },
    /** Navigate and wait for `complete`. */
    async goto(url) {
      await send('Page.navigate', { url }, sid);
      for (let i = 0; i < 80; i++) {
        await sleep(120);
        const st = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sid);
        if (st.result && st.result.result && st.result.result.value === 'complete') return;
      }
      throw new Error('page did not finish loading: ' + url);
    },
  };

  try {
    return await fn(api, { bin, port: actualPort });
  } finally {
    try { ws.close(); } catch { /* ignore */ }
    try { proc.kill(); } catch { /* ignore */ }
    await sleep(400);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* locked — temp dir */ }
  }
}

/** Width of a string in pixels, measured by the browser with a real font. */
export async function measureTitleWidths(api, titles, font) {
  const expr = `(()=>{const ctx=document.createElement('canvas').getContext('2d');
    ctx.font=${JSON.stringify(font || '20px Arial, sans-serif')};
    return ${JSON.stringify(titles)}.map(t=>Math.round(ctx.measureText(t).width));})()`;
  return api.eval(expr);
}

export default { withBrowser, findBrowser, measureTitleWidths };
