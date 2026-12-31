// Runs the page with a camera clip in a browser of its own, for the measurements beside this file.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.ROOT ?? fileURLToPath(new URL('..', import.meta.url)); // ROOT=<folder> measures another copy
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Starts the page and calls `measure(run)`, where `run(expression)` is evaluated in it. The page's files are changed
 * by `changes`, {path: [[from, to], ...]}, and `before` runs before the page's own code.
 */
export async function withPage({ clip, changes = {}, before = '' }, measure) {
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname.replace(/\/$/, '/index.html');
    if (path.includes('..') || !existsSync(ROOT + path)) return response.writeHead(404).end();
    let body = readFileSync(ROOT + path);
    for (const [from, to] of changes[path] ?? []) {
      if (!String(body).includes(from)) throw new Error(`${path} no longer contains: ${from}`);
      body = String(body).replace(from, to);
    }
    response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));

  const profile = mkdtempSync(join(tmpdir(), 'air-piano-'));
  const browser = spawn(process.env.BROWSER ?? 'brave-browser', [
    ...(process.env.WINDOW ? [] : ['--headless=new']), '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--window-size=1280,860', '--enable-gpu', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${fileURLToPath(new URL(clip, import.meta.url))}`, 'about:blank',
  ], { stdio: 'ignore', detached: true });
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 80 && !existsSync(portFile); i++) await sleep(250);
    const port = readFileSync(portFile, 'utf8').split('\n')[0];
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(({ type }) => type === 'page');
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve) => { socket.onopen = resolve; });
    const waiting = new Map();
    socket.onmessage = ({ data }) => { const { id, result } = JSON.parse(data); waiting.get(id)?.(result); };
    let id = 0;
    const send = (method, params) => new Promise((resolve) => { waiting.set(++id, resolve); socket.send(JSON.stringify({ id, method, params })); });
    const run = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, userGesture: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception.description);
      return result.value;
    };

    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await send('Page.enable', {});
    await send('Page.addScriptToEvaluateOnNewDocument', { source: before });
    await send('Page.navigate', { url: `http://localhost:${server.address().port}/` });
    await sleep(1500);
    await run(`document.getElementById('start').click()`);
    for (let i = 0; i < 160 && !(await run(`document.getElementById('panel').hidden`)); i++) await sleep(250);
    await sleep(6000);
    await measure(run);
  } finally {
    process.kill(-browser.pid);
    server.close();
    await sleep(1000);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
