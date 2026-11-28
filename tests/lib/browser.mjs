// Driver mínimo do Chrome/Edge via DevTools Protocol (sem dependências).
// Usado só nos testes de ponta a ponta da interface.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CANDIDATES = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

export function findBrowser() {
  return CANDIDATES.find(p => existsSync(p)) || null;
}

export async function launch({ args = [] } = {}) {
  const exe = findBrowser();
  if (!exe) throw new Error('Chrome/Edge não encontrado (defina BROWSER=caminho)');
  const profile = mkdtempSync(join(tmpdir(), 'de0cv-browser-'));
  // porta 0: o navegador escolhe uma porta livre e a escreve em DevToolsActivePort
  let stderr = '';
  const proc = spawn(exe, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', ...(process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : []), ...args, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  proc.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });
  let exited = null;
  proc.on('exit', code => { exited = code; });
  let info;
  const t0 = Date.now();
  while (!info && exited === null && Date.now() - t0 < 45000) {
    try {
      const port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0].trim();
      if (port) info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    } catch { /* ainda abrindo */ }
    if (!info) await new Promise(r => setTimeout(r, 150));
  }
  if (!info) { proc.kill(); throw new Error(`navegador não respondeu (${exited !== null ? 'saiu com código ' + exited : 'tempo esgotado'})${stderr ? ': ' + stderr.trim().split(/\r?\n/).slice(-3).join(' | ') : ''}`); }
  const ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      m.error ? rej(new Error(m.error.message)) : res(m.result);
    } else if (m.method) listeners.forEach(f => f(m));
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const msg = { id: ++id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    pending.set(msg.id, { res, rej });
    ws.send(JSON.stringify(msg));
  });

  async function newPage(url) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const logs = [];
    listeners.push(m => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.type + ': ' + m.params.args.map(a => a.value ?? a.description).join(' '));
      if (m.method === 'Runtime.exceptionThrown') logs.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    });
    await send('Runtime.enable', {}, sessionId);
    await send('Page.enable', {}, sessionId);
    const page = {
      logs,
      send: (m, p) => send(m, p, sessionId),
      async goto(u) {
        await send('Page.navigate', { url: u }, sessionId);
        await page.waitFor('document.readyState === "complete"', 15000);
      },
      async eval(expr) {
        const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      },
      async waitFor(expr, timeout = 60000) {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          try { if (await page.eval(expr)) return true; } catch { /* página ainda carregando */ }
          await new Promise(r => setTimeout(r, 200));
        }
        throw new Error('timeout esperando: ' + expr);
      },
      async screenshot() {
        const r = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
        return Buffer.from(r.data, 'base64');
      },
    };
    if (url) await page.goto(url);
    return page;
  }

  async function close() {
    try { await send('Browser.close'); } catch { /* já fechado */ }
    proc.kill();
    await new Promise(r => setTimeout(r, 300));
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* arquivo preso no Windows */ }
  }
  return { newPage, close, send };
}
