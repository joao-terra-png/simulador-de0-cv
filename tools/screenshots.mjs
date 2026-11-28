// Gera as capturas de tela do README (docs/img/*.png) usando só os exemplos públicos.
// Uso: node tools/screenshots.mjs   (precisa de Chrome ou Edge)
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../tests/lib/browser.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const server = createServer(async (req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[\\/]+/, '');
  if (p.startsWith('labs')) { res.writeHead(404); res.end(); return; } // nunca publica os labs
  try { const body = await readFile(join(ROOT, p || 'index.html')); res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/index.html`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
await mkdir(join(ROOT, 'docs/img'), { recursive: true });

const b = await launch();
try {
  const p = await b.newPage();
  const shot = async (name, w, h) => {
    await p.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(600);
    await writeFile(join(ROOT, 'docs/img', name), await p.screenshot());
    console.log('docs/img/' + name);
  };
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await p.goto(base);
  await p.eval(`localStorage.clear(); localStorage.setItem('de0cv.guia', 'visto')`);

  // 1) placa com o monitor VGA
  await p.eval(`document.getElementById('sel-example').value = '06-vga'; document.getElementById('btn-example').click()`);
  await p.waitFor(`document.getElementById('speed').textContent.includes('MHz')`, 120000);
  await p.eval(`DE0App.board.toggleSw(0); DE0App.board.toggleSw(1)`); // quadrado que quica
  await sleep(2500);
  await shot('placa.png', 1440, 1000);

  // 2) editor de código
  await p.eval(`DE0App.showTab('codigo'); DE0App.files.open('top.sv', 46, false)`);
  await sleep(500);
  await shot('codigo.png', 1440, 900);

  // 3) circuito do exemplo contador, com valores ao vivo
  await p.eval(`document.getElementById('sel-example').value = '04-contador'; document.getElementById('btn-example').click()`);
  await p.waitFor(`document.getElementById('speed').textContent.includes('MHz')`, 60000);
  await p.eval(`DE0App.board.toggleSw(0); DE0App.showTab('circuito')`);
  await p.waitFor(`document.querySelector('.sch-canvas svg') && !document.querySelector('.sch-msg').textContent`, 60000);
  await sleep(1500);
  await shot('circuito.png', 1440, 900);

  // 4) painel de sinais com forma de onda
  await p.eval(`DE0App.showTab('placa'); document.getElementById('sig-details').open = true; DE0App.signals.add('div'); DE0App.signals.add('cnt'); DE0App.signals.add('KEY');
    document.getElementById('wave-depth').value = '64'; document.getElementById('wave-depth').dispatchEvent(new Event('change')); document.getElementById('wave-on').click()`);
  await sleep(1500);
  await p.eval(`document.getElementById('btn-run').click()`);
  await sleep(600);
  await p.eval(`document.getElementById('sig-details').scrollIntoView({ block: 'start' })`);
  await sleep(400);
  await shot('sinais.png', 1440, 900);

  // 5) aba Ondas: o contador visto ciclo a ciclo
  await p.eval(`document.getElementById('wave-on').click(); document.getElementById('btn-run').click()`);
  await sleep(500);
  await p.eval(`for (const s of DE0App.signals.watched.map(w => w.name)) DE0App.signals.remove(s);
    for (const s of ['CLOCK_50', 'KEY', 'div', 'cnt', 'LEDR']) DE0App.signals.add(s);
    DE0App.signals.setFmt('div', 'dec'); DE0App.signals.setRecording(true, 1024); DE0App.showTab('ondas');
    if (document.querySelector('.sw[aria-label=SW0]').getAttribute('aria-checked') !== 'true') DE0App.board.toggleSw(0);`);
  await sleep(2500);
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' }))`); // KEY0 apertado por um instante
  await sleep(30);
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keyup', { key: 'r' }))`);
  await sleep(150);
  await p.eval(`document.getElementById('btn-run').click()`);
  await sleep(800);
  await p.eval(`(() => {
    const w = DE0App.waves; document.getElementById('wv-follow').click();
    const span = 12 * 20, s = w.state, W = document.getElementById('wv-canvas').clientWidth;
    w.fit(); w.zoom(span / W / w.state.view.tpp, W);
    const v = w.state.view, at = f => Math.round((v.t0 + f * W * v.tpp) / 20) * 20 + 3;
    w.setMarker(at(0.3)); w.setCursor(at(0.62));
    document.getElementById('view-ondas').scrollIntoView({ block: 'start' });
  })()`);
  await sleep(500);
  await shot('ondas.png', 1440, 900);
} finally {
  await b.close();
  server.close();
}
