// Testes de ponta a ponta da interface num Edge/Chrome headless.
// Uso: node tests/ui.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { launch, findBrowser } from './lib/browser.mjs';
import { ROOT } from './lib/load.mjs';

if (!findBrowser()) { console.log('Chrome/Edge não encontrado: testes de interface pulados.'); process.exit(0); }

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[\\/]+/, '');
  try {
    const body = await readFile(join(ROOT, p || 'index.html'));
    res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

let falhas = 0;
const ok = (cond, msg) => { console.log(`  ${cond ? '✓' : '✗'} ${msg}`); if (!cond) falhas++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const HEX = `[...document.querySelectorAll('.hex')].filter(h => !h.hidden).map(h => h.getAttribute('aria-label').split(': ')[1]).join('')`;
const RUNNING = `document.getElementById('speed').textContent.includes('MHz')`;
const LEDS = `[...document.querySelectorAll('.led')].map(l => l.getAttribute('aria-label').includes('aceso') ? 1 : 0).join('')`;

const writeFile = (name, text) => `(async () => {
  const f = await window.__dir.getFileHandle(${JSON.stringify(name)}, { create: true });
  const w = await f.createWritable(); await w.write(${JSON.stringify(text)}); await w.close();
})()`;

async function exampleFlow(p, label) {
  await p.eval(`document.getElementById('btn-example').click()`);
  await p.waitFor(RUNNING, 120000);
  ok(true, `${label}: exemplo sintetizado e rodando`);
  ok(await p.eval(`document.querySelectorAll('.hex[hidden]').length === 2`), `${label}: HEX4/HEX5 ocultos (portas inexistentes)`);
  ok(await p.eval(`${HEX} === '0000'`), `${label}: displays em 0000 com SW0 desligada`);
  await p.eval(`document.querySelector('.sw[aria-label=SW0]').click()`);
  await sleep(1500);
  const v = await p.eval(HEX);
  ok(v !== '0000', `${label}: contando depois de ligar SW0 (HEX = ${v})`);
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' }))`);
  await sleep(800);
  ok(await p.eval(`${HEX} === '0000'`), `${label}: KEY0 (tecla R) segurado zera o contador`);
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keyup', { key: 'r' }))`);
  const spd = await p.eval(`document.getElementById('speed').textContent`);
  ok(/MHz = .*% do tempo real/.test(spd), `${label}: frequência exibida (${spd})`);
}

const b = await launch();
try {
  console.log('• http://');
  const p = await b.newPage(base + 'index.html');
  await exampleFlow(p, 'http');

  await p.eval(`document.getElementById('btn-run').click()`);
  await sleep(300);
  await p.eval(`document.getElementById('btn-step').click()`);
  await sleep(300);
  const t = await p.eval(`document.getElementById('speed').textContent`);
  ok(/^pausado/.test(t), `pausa e passo de 1 ciclo (${t})`);

  console.log('• observar a pasta e ressintetizar ao salvar (pasta real via OPFS)');
  await p.eval(`(async () => {
    const root = await navigator.storage.getDirectory();
    window.__dir = await root.getDirectoryHandle('lab-teste', { create: true });
  })()`);
  await p.eval(writeFile('top.sv', "module top(input CLOCK_50, input [9:0] SW, output [9:0] LEDR);\n  assign LEDR = 10'b0000000001;\nendmodule\n"));
  await p.eval(writeFile('tb_top.sv', 'module tb_top; endmodule\n'));
  await p.eval(`DE0App.openHandle(window.__dir)`);
  await p.waitFor(`${LEDS} === '0000000001'`, 60000).catch(() => {});
  ok((await p.eval(LEDS)) === '0000000001', `pasta aberta: LEDR0 aceso (${await p.eval(LEDS)})`);
  ok(await p.eval(`/Observando a pasta/.test(document.getElementById('watch-info').textContent)`), 'mensagem "Observando a pasta"');
  ok(await p.eval(`[...document.querySelectorAll('#file-list li')].some(li => /tb_top\\.sv/.test(li.textContent) && /testbench/.test(li.textContent))`), 'tb_top.sv marcado como testbench ignorado');
  await sleep(1200);
  await p.eval(writeFile('top.sv', "module top(input CLOCK_50, input [9:0] SW, output [9:0] LEDR);\n  assign LEDR = SW ^ 10'b1000000000;\nendmodule\n"));
  await p.waitFor(`${LEDS} === '1000000001'`, 30000).catch(() => {});
  ok((await p.eval(LEDS)) === '1000000001', `arquivo salvo -> ressintetizou sozinho (LEDs = ${await p.eval(LEDS)}; SW0 ainda ligada do exemplo)`);
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '3' }))`);
  await sleep(600);
  ok((await p.eval(LEDS)) === '1000001001', `tecla 3 alterna SW3 -> LEDR3 (${await p.eval(LEDS)})`);
  await p.eval(writeFile('top.sv', "module top(input CLOCK_50, output [9:0] LEDR);\n  assign LEDR = 10'd1\nendmodule\n"));
  await p.waitFor(`/Erro em top\\.sv:3/.test(document.getElementById('messages').innerText)`, 30000).catch(() => {});
  ok(await p.eval(`/Erro em top\\.sv:3/.test(document.getElementById('messages').innerText)`), 'erro de sintaxe ao salvar aparece com arquivo e linha');

  console.log('• monitor VGA');
  await p.goto(base + 'index.html');
  await p.eval(`document.getElementById('sel-example').value = 'vga'; document.getElementById('btn-example').click()`);
  await p.waitFor(`document.querySelector('.overlay') && document.querySelector('.overlay').hidden === true`, 60000).catch(() => {});
  ok(await p.eval(`document.querySelector('.overlay').hidden`), 'exemplo VGA: monitor sincronizou (sem aviso de "sem sinal")');
  const px = (x, y) => `(() => { const d = document.querySelector('.screen canvas').getContext('2d').getImageData(${x}, ${y}, 1, 1).data; return [d[0], d[1], d[2]].join(','); })()`;
  await sleep(600);
  const bars = [];
  for (let b = 0; b < 8; b++) bars.push(await p.eval(px(b * 80 + 40, 240)));
  ok(bars.join(' ') === '0,0,0 0,0,255 0,255,0 0,255,255 255,0,0 255,0,255 255,255,0 255,255,255', `8 barras coloridas no canvas (${bars.join(' ')})`);
  ok(/640x480 · .* Hz no tempo simulado · HS negativa, VS negativa/.test(await p.eval(`document.querySelector('.monitor-info').textContent`)), 'legenda com modo, frequência e polaridade');
  await p.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '0' }))`); // SW0 -> xadrez
  await p.waitFor(`${px(16, 16)} === '0,34,68' && ${px(48, 16)} === '255,255,255'`, 20000).catch(() => {});
  ok((await p.eval(px(16, 16))) === '0,34,68' && (await p.eval(px(48, 16))) === '255,255,255', 'SW0 troca para o xadrez');
  await p.eval(`document.getElementById('btn-run').click()`);
  await sleep(300);
  const f0 = await p.eval(`DE0App.monitor.info.frames`);
  await p.eval(`document.getElementById('btn-step-frame').click()`);
  await p.waitFor(`DE0App.monitor.info.frames === ${f0} + 1`, 20000).catch(() => {});
  ok((await p.eval(`DE0App.monitor.info.frames`)) === f0 + 1, `"Passo: 1 quadro VGA" avança exatamente um quadro (${f0} -> ${await p.eval(`DE0App.monitor.info.frames`)})`);
  await p.eval(`DE0App.loadFiles({ 'top.sv': "module top(input CLOCK_50, output [3:0] VGA_R, VGA_G, VGA_B, output VGA_HS, VGA_VS);\\n  assign {VGA_R, VGA_G, VGA_B} = 12'hF00; assign VGA_HS = 1'b1; assign VGA_VS = 1'b1;\\nendmodule\\n" }, 'sem-sinal')`);
  await p.waitFor(`/Sem sinal/.test(document.querySelector('.monitor-info').textContent)`, 30000).catch(() => {});
  ok(await p.eval(`!document.querySelector('.overlay').hidden && /Sem sinal/.test(document.querySelector('.overlay').textContent)`), 'HS/VS parados -> "Sem sinal" no monitor');
  await p.eval(`DE0App.loadFiles({ 'top.sv': "module top(input CLOCK_50, input [9:0] SW, output [9:0] LEDR);\\n  assign LEDR = SW;\\nendmodule\\n" }, 'sem-vga')`);
  await p.waitFor(`document.getElementById('monitor-host').hidden === true`, 30000).catch(() => {});
  ok(await p.eval(`document.getElementById('monitor-host').hidden && document.getElementById('btn-step-frame').hidden`), 'sem portas VGA o monitor e o botão de quadro somem');

  console.log('• painel de sinais e forma de onda');
  await p.goto(base + 'index.html');
  await p.eval(`localStorage.clear(); document.getElementById('sel-example').value = 'contador'; document.getElementById('btn-example').click()`);
  await p.waitFor(RUNNING, 60000);
  await p.eval(`document.getElementById('btn-run').click()`); // pausa
  await sleep(300);
  await p.eval(`document.getElementById('sig-details').open = true; DE0App.signals.add('div'); DE0App.signals.add('cnt'); document.querySelector('.sw[aria-label=SW0]').click()`);
  await p.eval(`document.getElementById('wave-depth').value = '64'; document.getElementById('wave-depth').dispatchEvent(new Event('change')); document.getElementById('wave-on').click()`);
  await sleep(300);
  await p.eval(`document.getElementById('btn-reset').click()`);
  await sleep(300);
  for (let i = 0; i < 10; i++) { await p.eval(`document.getElementById('btn-step').click()`); await sleep(60); }
  await sleep(500);
  const snap = await p.eval(`(() => { const s = DE0App.signals.snapshot; const it = s.last.items.find(x => x.name === 'div'); const vals = []; for (let i = 0; i < s.wave.count; i++) vals.push(s.wave.data[i * s.last.stride + it.off]); return { count: s.wave.count, end: s.wave.endCycle, vals, cur: document.querySelector('.sig-val').textContent }; })()`);
  ok(snap.count === 10 && snap.end === 10 && snap.vals.join(',') === '1,2,3,4,5,6,7,8,9,10', `forma de onda: 10 passos gravados, div = ${snap.vals.join(',')} (ciclos até ${snap.end})`);
  ok(snap.cur === '0x00000A', `valor atual na tabela: div = ${snap.cur}`);
  const cursor = await p.eval(`(() => { const c = document.getElementById('wave'); const r = c.getBoundingClientRect(); c.dispatchEvent(new PointerEvent('pointermove', { clientX: r.right - 3, clientY: r.top + 30, bubbles: true })); return document.getElementById('wave-cursor').textContent; })()`);
  ok(/^Ciclo 10: div = 0x00000A · cnt = 0x0000$/.test(cursor), `cursor na forma de onda: "${cursor}"`);
  await p.eval(`document.getElementById('wave-on').click()`);

  const LAB10 = 'labs/10-riscv-multi-vga-lbsb/';
  if (existsSync(join(ROOT, LAB10 + 'riscvmulti.sv'))) {
    console.log('• lab 10 (RISC-V multiciclo com VGA, processador do aluno)');
    const files = {};
    const walk = (d, rel) => { for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) { if (e.isDirectory()) walk(d + e.name + '/', rel + e.name + '/'); else if (/\.(sv|v|hex|asm|ld)$/.test(e.name)) files[rel + e.name] = readFileSync(join(ROOT, d + e.name), 'utf8'); } };
    walk(LAB10, '');
    await p.goto(base + 'index.html');
    await p.eval(`DE0App.loadFiles(${JSON.stringify(files)}, '10-riscv-multi-vga-lbsb')`);
    await p.waitFor(`document.querySelector('.overlay') && document.querySelector('.overlay').hidden === true`, 120000).catch(() => {});
    const msgs = await p.eval(`document.getElementById('messages').innerText`);
    ok(/riscv\.hex está atualizado com o riscv\.asm/.test(msgs), 'riscv.hex da pasta reconhecido como atualizado');
    ok(/Aviso em top\.sv:35[\s\S]*WriteMask, halt ficaram desconectadas/.test(msgs), 'aviso: instância cpu com 6 de 8 portas (top.sv:35)');
    ok(/\$writememh \(riscvmulti\.sv:249\)/.test(msgs) && !/testbench\.sv/.test(msgs), '$writememh/$finish do riscvmulti ignorados (testbench fora)');
    ok(/Domínios de clock: .*clk.*VGA_CLK.*CLOCK_50/.test(msgs), 'domínios clk (counter[0]), VGA_CLK e CLOCK_50');
    await sleep(1500);
    const cell = (c, r) => `(() => { const d = document.querySelector('.screen canvas').getContext('2d').getImageData(${c} * 32 + 16, ${r} * 32 + 16, 1, 1).data; return [d[0], d[1], d[2]].join(','); })()`;
    const got = [];
    for (const [c, r] of [[0, 0], [4, 0], [0, 14], [1, 14], [2, 14], [3, 14], [10, 7]]) got.push(await p.eval(cell(c, r)));
    // word 0x80 vira 03030303 (o mem.sv do lab ignora a WriteMask: sb grava a palavra toda)
    ok(got.join(' ') === '0,0,204 204,204,0 0,0,204 0,204,0 204,0,0 204,204,204 0,0,0', `quadros de 32x32 da memória de vídeo (${got.join(' ')})`);
    await p.waitFor(`/total 801x526; o padrão/.test(document.querySelector('.monitor-info').textContent)`, 15000).catch(() => {});
    const cap = await p.eval(`document.querySelector('.monitor-info').textContent`);
    ok(/^640x480 \(total 801x526; o padrão é 800x525\)/.test(cap), `monitor aceita o 801x526 do vga.sv e informa o total (${cap.slice(0, 48)}…)`);
    await p.eval(`document.getElementById('sig-details').open = true; DE0App.signals.add('cpu.RegisterBank[28]'); DE0App.signals.add('cpu.PC')`);
    await sleep(800);
    const regs = await p.eval(`[...document.querySelectorAll('#sig-rows tr')].map(t => t.querySelector('th code').textContent + '=' + t.querySelector('.sig-val').textContent).join(' ')`);
    ok(/cpu\.RegisterBank\[28\]=0xFFFFFFFF/.test(regs) && /cpu\.PC=0x00000024/.test(regs), `registradores do RISC-V no painel (${regs})`);
    const mhz = await p.eval(`parseFloat(document.getElementById('speed').textContent.replace(',', '.'))`);
    ok(mhz >= 4, `lab 10 roda a ${mhz} MHz no navegador (com monitor VGA)`);
    await p.eval(`document.getElementById('sel-prog').value = 'examples/snake.asm'; document.getElementById('sel-prog').dispatchEvent(new Event('change'))`);
    await p.waitFor(`/snake\\.asm montado/.test(document.getElementById('messages').innerText) && document.getElementById('speed').textContent.includes('MHz')`, 120000).catch(() => {});
    await sleep(1500);
    const h1 = await p.eval(HEX); await sleep(1500); const h2 = await p.eval(HEX);
    ok(h1 !== h2 && h1 !== '000000', `snake.asm montado no navegador: displays mudando (${h1} -> ${h2})`);
  }

  console.log('• layout de celular (375x812)');
  await p.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await p.goto(base + 'index.html');
  await p.eval(`document.getElementById('btn-example').click()`);
  await p.waitFor(RUNNING, 60000);
  const ov = await p.eval(`({ sw: document.documentElement.scrollWidth, w: innerWidth })`);
  ok(ov.sw <= ov.w + 1, `sem rolagem horizontal (conteúdo ${ov.sw}px, tela ${ov.w}px)`);
  const keyRect = await p.eval(`(() => { const r = document.querySelector('.key').getBoundingClientRect(); return { w: r.width, h: r.height }; })()`);
  ok(keyRect.w >= 44 && keyRect.h >= 44, `botões KEY com área de toque >= 44px (${keyRect.w}x${keyRect.h})`);
  await p.send('Emulation.clearDeviceMetricsOverride');

  console.log('• file://');
  const pf = await b.newPage(pathToFileURL(join(ROOT, 'index.html')).href);
  await exampleFlow(pf, 'file');
  const errs = [...p.logs, ...pf.logs].filter(l => /^(error|exception)/.test(l));
  ok(errs.length === 0, 'sem erros no console' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
} finally {
  await b.close();
  server.close();
}
console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nInterface OK.');
process.exit(falhas ? 1 : 0);
