#!/usr/bin/env node
/**
 * Exact measurement — the same page, measured by a real browser.
 *
 * File-only counting cannot see CSS-driven hiding or JavaScript-rendered text.
 * This drives a local Chromium over CDP (no npm dependencies: Node's built-in
 * fetch + WebSocket) and compares `innerText` with what RankMadar computed from the
 * file, so the bias can be measured instead of assumed.
 *
 *   node cli/measure-browser.mjs --site E:/_rankmadar_site_out --base http://127.0.0.1:4757 --limit 5
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadMap } from '../lib/map.mjs';
import { findRegion } from '../lib/content-region.mjs';
import { measure, measurePage } from '../lib/render-text.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : d; };
const SITE = path.resolve(String(opt('site', '')));
const BASE = String(opt('base', '')).replace(/\/$/, '');
const LIMIT = Number(opt('limit', 5));
const PORT = Number(opt('port', 9333));
const OUT = String(opt('out', 'reports/browser-measure.json'));
if (!SITE || !fs.existsSync(SITE)) { console.error('usage: node cli/measure-browser.mjs --site <site> --base http://127.0.0.1:4757 [--limit 5]'); process.exit(2); }

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const CHROME = CANDIDATES.find((p) => { try { return fs.existsSync(p); } catch { return false; } });
if (!CHROME) { console.error('لم يُعثر على Chrome/Edge. مرّر CHROME_PATH=... لتشغيل القياس الدقيق.'); process.exit(3); }

/* ---------- collect pages ---------- */
const map = loadMap(SITE).map;
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (files.length >= LIMIT) return;
    if (e.isDirectory()) { if (!/^(assets|img|media|fonts|data|_seo|__rankmadar|rankmadar-data|downloads)$/i.test(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name)); continue; }
    if (/^index\.html?$/i.test(e.name) && /factories/i.test(dir)) { files.push(path.join(dir, e.name)); if (files.length >= LIMIT) return; }
  }
})(SITE);

const urlOf = (f) => '/' + path.relative(SITE, f).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1');

/* ---------- minimal CDP client ---------- */
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-cdp-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--disable-background-networking',
  '--user-data-dir=' + profile, '--remote-debugging-port=' + PORT, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 40; i++) {
  try {
    const r = await fetch('http://127.0.0.1:' + PORT + '/json/version');
    if (r.ok) { wsUrl = (await r.json()).webSocketDebuggerUrl; break; }
  } catch { /* not up yet */ }
  await sleep(250);
}
if (!wsUrl) { chrome.kill(); console.error('تعذّر تشغيل المتصفح على المنفذ ' + PORT); process.exit(4); }

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')); });
let seq = 0;
const waiting = new Map();
ws.onmessage = (ev) => {
  let msg; try { msg = JSON.parse(ev.data); } catch { return; }
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
};
function send(method, params = {}, sessionId) {
  const id = ++seq;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
  });
}

const t = await send('Target.createTarget', { url: 'about:blank' });
const targetId = t.result.targetId;
const att = await send('Target.attachToTarget', { targetId, flatten: true });
const sid = att.result.sessionId;
await send('Page.enable', {}, sid);
await send('Runtime.enable', {}, sid);

async function rendered(url) {
  await send('Page.navigate', { url }, sid);
  // wait for load
  for (let i = 0; i < 60; i++) {
    await sleep(150);
    const r = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sid);
    if (r.result && r.result.result && r.result.result.value === 'complete') break;
  }
  await sleep(400); // let fonts/layout settle
  const r = await send('Runtime.evaluate', {
    expression: `(()=>{const m=document.querySelector('main')||document.body;
      const w=(t)=>t.trim().split(/\\s+/).filter(Boolean).length;
      return {main:w(m.innerText),page:w(document.body.innerText)};})()`,
    returnByValue: true,
  }, sid);
  return r.result.result.value;
}

const rows = [];
for (const f of files) {
  const html = fs.readFileSync(f, 'utf8');
  const url = urlOf(f);
  const region = findRegion(html, map);
  const ours = measure(region.html);
  const oursPage = measurePage(html).pageWords;
  const real = BASE ? await rendered(BASE + url + '?norankmadar') : { main: 0, page: 0 };
  const dMain = real.main ? Math.round(((ours.words - real.main) / real.main) * 1000) / 10 : null;
  const dPage = real.page ? Math.round(((oursPage - real.page) / real.page) * 1000) / 10 : null;
  rows.push({ url, ours: ours.words, oursPage, renderedMain: real.main, renderedPage: real.page, dMain, dPage });
  console.log(url.padEnd(64), 'main', String(ours.words).padStart(4), '/', String(real.main).padStart(4), '(' + dMain + '%)',
    '· page', String(oursPage).padStart(4), '/', String(real.page).padStart(4), '(' + dPage + '%)');
}

ws.close();
chrome.kill();
await sleep(600);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome still holds a lock — harmless temp dir */ }

const avg = (k) => rows.length ? Math.round(rows.reduce((s, r) => s + (r[k] || 0), 0) / rows.length * 10) / 10 : 0;
const out = { at: new Date().toISOString(), site: SITE, base: BASE, chrome: CHROME, rows, avg: { dMain: avg('dMain'), dPage: avg('dPage') } };
fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(path.resolve(OUT), JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log('\nمتوسط الانحياز: المحتوى ' + out.avg.dMain + '% · الصفحة ' + out.avg.dPage + '%');
console.log('report:', path.resolve(OUT));
