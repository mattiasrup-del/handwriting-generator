// Minimal Chrome DevTools driver: node cdp.mjs <url> <js-expression | @file.js> [screenshot.png] [width] [height]
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os'; import { join } from 'node:path';
const [url, expr0, shot, W='1800', H='2000'] = process.argv.slice(2);
const expr = expr0.startsWith('@') ? readFileSync(expr0.slice(1), 'utf8') : expr0; // @file: expression too long for argv
const port = 9300 + Math.floor(Math.random()*500);
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(process.env.TMPDIR||tmpdir(),'cdp'))}`, '--allow-file-access-from-files', `--window-size=${W},${H}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let ver; for (let i=0;i<50;i++){ try { ver = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (ver.length) break; } catch {} await sleep(200); }
const ws = new WebSocket(ver.find(t=>t.type==='page').webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); const logs = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } else if (d.method === 'Runtime.consoleAPICalled') logs.push(d.params.args.map(a=>a.value ?? a.description).join(' ')); else if (d.method==='Runtime.exceptionThrown') logs.push('EXC '+JSON.stringify(d.params.exceptionDetails.exception?.description||d.params.exceptionDetails.text)); };
const send = (method, params={}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: +W, height: +H, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url }); await sleep(1500);
globalThis.send = send;
const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 600000 });
const v = r.result?.result?.value; const ex = r.result?.exceptionDetails;
if (ex) console.log('ERROR', ex.exception?.description || ex.text);
if (process.env.OUT && v) writeFileSync(process.env.OUT, typeof v === 'string' ? v : JSON.stringify(v)); else console.log(typeof v === 'string' ? v.slice(0, 2000) : JSON.stringify(v)?.slice(0, 2000));
if (shot) { const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); writeFileSync(shot, Buffer.from(s.result.data, 'base64')); }
if (logs.length) console.log('LOGS:\n' + logs.slice(0, 30).join('\n'));
ws.close(); chrome.kill();
process.exit(0);
