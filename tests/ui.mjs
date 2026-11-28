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

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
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
  await p.eval(`document.getElementById('sel-example').value = '04-contador'; document.getElementById('btn-example').click()`);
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

  console.log('• aba Ondas (visualizador de formas de onda)');
  await p.eval(`DE0App.signals.add('div'); DE0App.signals.add('CLOCK_50'); DE0App.showTab('ondas')`);
  await p.waitFor(`(s => s.trace && s.trace.vars === 2 && s.trace.end - s.trace.start > 20000)(DE0App.waves.state)`, 20000).catch(() => {});
  const ws = await p.eval(`DE0App.waves.state`);
  ok(ws.live && ws.trace && ws.trace.vars === 2 && ws.rows.join() === 'div,CLOCK_50' && ws.view, `gravação ligada sozinha e desenhada (${ws.trace && ws.trace.end - ws.trace.start} ns gravados)`);
  // cursor no meio da gravação e pulo para a próxima transição do div (muda a cada ciclo)
  const jumped = await p.eval(`(async () => {
    document.getElementById('btn-run').click(); await new Promise(r => setTimeout(r, 600)); // pausa: a gravação para de mudar
    const w = DE0App.waves, s = w.state, mid = Math.round((s.trace.start + s.trace.end) / 2 / 20) * 20;
    w.setCursor(mid);
    const v0 = parseInt(w.valueText(0), 16);
    const c = document.getElementById('wv-canvas'); c.focus();
    c.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const v1 = parseInt(w.valueText(0), 16);
    return { v0, v1, c0: mid, c1: w.state.cursor, clk: w.valueText(1), info: document.getElementById('wv-info').textContent };
  })()`);
  ok(jumped.c1 > jumped.c0 && jumped.v1 === jumped.v0 + 1 && /Cursor: ciclo/.test(jumped.info), `→ leva à próxima transição do div (${jumped.v0.toString(16)} -> ${jumped.v1.toString(16)}, ${jumped.info.split(' · ').slice(1).join(' · ')})`);
  ok(jumped.clk === '1' || jumped.clk === '0', `CLOCK_50 com valor no cursor (${jumped.clk})`);
  const vcdTxt = `$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 8 " q [7:0] $end\n$var wire 4 # bus [3:0] $end\n$upscope $end\n$enddefinitions $end\n#0\n$dumpvars\n0!\nbx "\nbz #\n$end\n#5\n1!\nb101010 "\n#10\n0!\nb1111 #\n#20\n`;
  const fv = await p.eval(`(() => { const w = DE0App.waves; w.openText('tb.vcd', ${JSON.stringify(vcdTxt)}); w.setCursor(7); const a = [0, 1, 2].map(i => w.valueText(i)); w.setCursor(2); const b = [0, 1, 2].map(i => w.valueText(i)); return { a, b, rows: w.state.rows, src: document.getElementById('wv-src').selectedOptions[0].textContent }; })()`);
  ok(fv.src === 'tb.vcd' && fv.rows.join() === 'tb.clk,tb.q,tb.bus' && fv.a.join() === '1,2A,Z' && fv.b.join() === '0,XX,Z', `arquivo .vcd aberto: valores no cursor ${fv.b.join(' ')} → ${fv.a.join(' ')}`);
  await p.eval(`(() => { const s = document.getElementById('wv-src'); s.value = 'live'; s.dispatchEvent(new Event('change')); })()`);
  ok(await p.eval(`DE0App.waves.state.live && DE0App.waves.state.rows.length === 2`), 'volta para a gravação da simulação');
  await p.eval(`DE0App.signals.setRecording(false); DE0App.signals.remove('div'); DE0App.signals.remove('CLOCK_50'); DE0App.showTab('placa'); document.getElementById('btn-run').click()`);
  await p.waitFor(RUNNING, 10000);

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
  ok(await p.eval(`[...document.querySelectorAll('.tree-file')].some(b => /tb_top\\.sv/.test(b.textContent) && /testbench/.test(b.textContent))`), 'tb_top.sv marcado como testbench ignorado');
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

  console.log('• editor e arquivos gravando na pasta');
  const typeIn = (find, repl) => p.eval(`(() => { const ta = document.querySelector('.ed-ta'); const i = ta.value.indexOf(${JSON.stringify(find)}); if (i < 0) return false; ta.focus(); ta.setSelectionRange(i, i + ${find.length}); document.execCommand('insertText', false, ${JSON.stringify(repl)}); return true; })()`);
  const readDisk = path => p.eval(`(async () => { try { let d = window.__dir; const parts = ${JSON.stringify(path)}.split('/'); for (const x of parts.slice(0, -1)) d = await d.getDirectoryHandle(x); return await (await (await d.getFileHandle(parts.pop())).getFile()).text(); } catch (e) { return null; } })()`);
  const dialog = async value => {
    await p.waitFor(`document.querySelector('dialog.dlg').open`, 5000);
    const info = await p.eval(`(() => { const d = document.querySelector('dialog.dlg'); const log = []; d.addEventListener('close', () => log.push('rv=' + d.returnValue), { once: true }); ${value !== undefined ? `d.querySelector('input').value = ${JSON.stringify(value)};` : ''} d.querySelector('[value=ok]').click(); window.__dlglog = log; return d.querySelector('.dlg-title').textContent; })()`);
    await sleep(500);
    const after = await p.eval(`JSON.stringify({ log: window.__dlglog, err: document.querySelector('.dlg-err').textContent, open: document.querySelector('dialog.dlg').open })`);
    if (process.env.DEBUG_DLG) console.log('    [diálogo]', info, after);
  };
  await p.eval(`document.querySelector('.msg-goto').click()`);
  await sleep(400);
  const at = await p.eval(`({ tab: DE0App.st.tab, file: DE0App.files.current, line: DE0App.files.editor.cursor().line, marks: [...document.querySelectorAll('.ed-gutter .g-error')].map(g => g.textContent) })`);
  ok(at.tab === 'codigo' && at.file === 'top.sv' && at.line === 3 && at.marks.includes('3'), `clicar no erro abre top.sv na linha 3, marcada no editor (${JSON.stringify(at)})`);
  ok(await typeIn("10'd1\n", "10'd5;\n"), 'edita o arquivo no editor');
  ok(await p.eval(`/●/.test(document.querySelector('.code-tab').textContent)`), 'aba mostra ● (não salvo)');
  await p.eval(`document.querySelector('.ed-ta').dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
  await p.waitFor(`${LEDS} === '0000000101'`, 30000).catch(() => {});
  ok((await p.eval(LEDS)) === '0000000101', `Ctrl+S ressintetizou: LEDs = ${await p.eval(LEDS)}`);
  ok(/10'd5;/.test(await readDisk('top.sv') || ''), 'o arquivo foi gravado na pasta (disco)');
  ok(await p.eval(`document.querySelectorAll('.ed-gutter .g-error').length === 0 && !/●/.test(document.querySelector('.code-tab').textContent)`), 'marca de erro e ● somem depois de salvar');
  const waitDisk = async (path, want) => { for (let i = 0; i < 50; i++) { const t = await readDisk(path); if (want ? t !== null : t === null) return t; await sleep(200); } return readDisk(path); };
  await p.eval(`document.querySelector('[data-act=new]').click()`);
  await dialog('rtl/extra.sv');
  await waitDisk('rtl/extra.sv', true);
  ok(/module extra/.test(await readDisk('rtl/extra.sv') || '') && await p.eval(`DE0App.files.current === 'rtl/extra.sv'`), `novo arquivo rtl/extra.sv criado na pasta (com modelo de módulo) e aberto`);
  await p.eval(`document.querySelector('[data-act=rename]').click()`);
  await dialog('rtl/soma.sv');
  await waitDisk('rtl/extra.sv', false);
  ok((await readDisk('rtl/extra.sv')) === null && /module extra/.test(await readDisk('rtl/soma.sv') || ''), 'renomear: rtl/extra.sv virou rtl/soma.sv no disco');
  await p.eval(`document.querySelector('[data-act=delete]').click()`);
  await dialog();
  await waitDisk('rtl/soma.sv', false);
  ok((await readDisk('rtl/soma.sv')) === null && !(await p.eval(`DE0App.st.project.files.has('rtl/soma.sv')`)), 'excluir apaga do disco e do projeto');
  await p.eval(`DE0App.showTab('placa')`);

  console.log('• novo projeto e projeto guardado no navegador');
  await p.goto(base + 'index.html');
  await p.eval(`localStorage.clear(); location.reload()`);
  await sleep(800);
  await p.waitFor(`document.readyState === 'complete' && window.DE0App`, 15000);
  await p.eval(`document.getElementById('btn-new').click()`);
  await p.waitFor(`document.getElementById('speed').textContent.includes('MHz') || /Pronto/.test(document.getElementById('messages').innerText)`, 60000);
  ok(await p.eval(`DE0App.st.tab === 'codigo' && DE0App.files.current === 'top.sv'`), '"Novo projeto" abre top.sv no editor');
  await p.eval(`DE0App.board.toggleSw(2)`);
  await p.waitFor(`${LEDS} === '0000000100'`, 8000).catch(() => {});
  ok((await p.eval(LEDS)) === '0000000100', `modelo funciona: SW2 acende LEDR2 (${await p.eval(LEDS)})`);
  await typeIn('assign LEDR = SW;', 'assign LEDR = ~SW;');
  await p.eval(`document.querySelector('[data-act=save]').click()`);
  await p.waitFor(`${LEDS} === '1111111011'`, 30000).catch(() => {});
  ok((await p.eval(LEDS)) === '1111111011', `editado e salvo no navegador: LEDs = ${await p.eval(LEDS)}`);
  await p.eval(`location.reload()`);
  await sleep(800);
  await p.waitFor(`document.readyState === 'complete' && window.DE0App && !document.getElementById('btn-restore').hidden`, 15000).catch(() => {});
  ok(await p.eval(`/novo-projeto/.test(document.getElementById('btn-restore').textContent)`), 'depois de recarregar, aparece "Continuar novo-projeto"');
  await p.eval(`document.getElementById('btn-restore').click()`);
  await p.waitFor(`${LEDS} === '1111111111'`, 60000).catch(() => {});
  ok((await p.eval(`DE0App.st.project.files.get('top.sv').text.includes('~SW')`)) && (await p.eval(LEDS)) === '1111111111', 'projeto restaurado com a edição (LEDR = ~SW)');

  console.log('• monitor VGA');
  await p.goto(base + 'index.html');
  await p.eval(`document.getElementById('sel-example').value = '06-vga'; document.getElementById('btn-example').click()`);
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

  console.log('• console do $display');
  await p.eval(`DE0App.st.wantRun = false; DE0App.loadFiles({ 'top.sv': "module top(input CLOCK_50, output [7:0] LEDR);\\n  reg [7:0] c = 0;\\n  always @(posedge CLOCK_50) begin\\n    c <= c + 1'b1;\\n    if (c[3:0] == 4'd9) $display(\\"c = %0d (0x%h)\\", c, c);\\n  end\\n  assign LEDR = c;\\nendmodule\\n" }, 'console')`);
  await p.waitFor(`!document.getElementById('console').hidden && !document.getElementById('btn-step-k').disabled`, 60000).catch(() => {});
  await p.eval(`document.getElementById('sel-step').value = '10'; for (let i = 0; i < 3; i++) document.getElementById('btn-step-k').click()`);
  await p.waitFor(`/c = 25/.test(document.getElementById('console-out').textContent)`, 15000).catch(() => {});
  const conOut = await p.eval(`document.getElementById('console-out').innerText`);
  const conDbg = conOut ? '' : await p.eval(`JSON.stringify({ hidden: document.getElementById('console').hidden, speed: document.getElementById('speed').textContent, msgs: document.getElementById('messages').innerText.slice(0, 200), proj: DE0App.st.project && DE0App.st.project.name })`);
  ok(conOut === '[ciclo 10] c = 9 (0x09)\n[ciclo 26] c = 25 (0x19)', `console mostra as linhas com o ciclo (${JSON.stringify(conOut)}) ${conDbg}`);
  await p.eval(`DE0App.st.wantRun = true`);

  console.log('• painel de sinais e forma de onda');
  await p.goto(base + 'index.html');
  await p.eval(`localStorage.clear(); document.getElementById('sel-example').value = '04-contador'; document.getElementById('btn-example').click()`);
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
  const vcd = await p.eval(`DE0App.signals.toVcd()`);
  ok(/\$timescale 1ns \$end/.test(vcd) && /\$var wire 24 ! div \$end/.test(vcd) && /#20\n\$dumpvars\nb1 !/.test(vcd) && /#200\nb1010 !/.test(vcd), 'VCD exportado com os valores e tempos certos (20 ns por ciclo)');
  await p.eval(`document.getElementById('wave-on').click()`);

  console.log('• compartilhar projeto por link');
  const shareLink = await p.eval(`(async () => { DE0App.showTab('codigo'); document.querySelector('[data-act=share]').click(); await new Promise(r => setTimeout(r, 600)); const v = document.querySelector('#share-dlg .share-link').value; document.getElementById('share-dlg').close(); DE0App.showTab('placa'); return v; })()`);
  ok(/#p=z[A-Za-z0-9_-]+$/.test(shareLink), `link gerado (${shareLink.length} caracteres)`);
  await p.eval(`localStorage.removeItem('de0cv.workspace')`);
  await p.goto(shareLink.replace(/^https?:\/\/[^/]+\//, base.replace(/index\.html$/, '')));
  await p.waitFor(`window.DE0App && DE0App.st.project && /Pronto/.test(document.getElementById('messages').innerText)`, 60000).catch(() => {});
  const sh = await p.eval(`({ name: DE0App.st.project && DE0App.st.project.name, has: DE0App.st.project && DE0App.st.project.files.has('top.sv'), hash: location.hash, ws: JSON.parse(localStorage.getItem('de0cv.workspace') || '{}').name })`);
  ok(sh.has && sh.hash === '' && sh.ws === sh.name, `link aberto: projeto "${sh.name}" carregado, guardado no navegador e endereço limpo`);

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
    await p.eval(`(() => { const d = document.getElementById('cpu-panel'); d.open = true; d.dispatchEvent(new Event('toggle')); })()`);
    await p.waitFor(`document.querySelector('.dis-cur')`, 10000).catch(() => {});
    const cpuP = await p.eval(`({ hidden: document.getElementById('cpu-panel').hidden, cur: (document.querySelector('.dis-cur .dis-t') || {}).textContent, t3: [...document.querySelectorAll('.reg')].map(r => r.textContent).find(t => /^x28/.test(t)), first: (document.querySelector('.cpu-dis li .dis-t') || {}).textContent })`);
    ok(!cpuP.hidden && cpuP.cur === 'j 0x24' && /t3ffffffff$/.test(cpuP.t3 || '') && cpuP.first === 'li a0, 0x200', `painel do RISC-V: PC em "${cpuP.cur}", ${cpuP.t3}, primeira instrução "${cpuP.first}"`);
    const mhz = await p.eval(`parseFloat(document.getElementById('speed').textContent.replace(',', '.'))`);
    ok(mhz >= 4, `lab 10 roda a ${mhz} MHz no navegador (com monitor VGA)`);
    await p.eval(`document.getElementById('sel-prog').value = 'examples/snake.asm'; document.getElementById('sel-prog').dispatchEvent(new Event('change'))`);
    await p.waitFor(`/snake\\.asm montado/.test(document.getElementById('messages').innerText) && document.getElementById('speed').textContent.includes('MHz')`, 120000).catch(() => {});
    await sleep(1500);
    const h1 = await p.eval(HEX);
    await p.waitFor(`${HEX} !== ${JSON.stringify(h1)}`, 8000).catch(() => {});
    const h2 = await p.eval(HEX);
    ok(h1 !== h2 && h1 !== '000000', `snake.asm montado no navegador: displays mudando (${h1} -> ${h2})`);
    console.log('• circuito do lab 10');
    await p.eval(`DE0App.showTab('circuito')`);
    await p.waitFor(`document.querySelector('.sch-canvas svg') && !document.querySelector('.sch-msg').textContent`, 60000).catch(() => {});
    ok(await p.eval(`/cpu \\(riscvmulti\\)/.test(document.querySelector('.sch-insts').textContent)`), 'top desenhado, com os submódulos para entrar (cpu, gpu, ram…)');
    await p.eval(`[...document.querySelectorAll('.sch-insts button')].find(b => b.textContent.startsWith('cpu')).click()`);
    await p.waitFor(`/riscvmulti/.test(document.querySelector('.sch-crumbs').textContent) && document.querySelector('.sch-canvas svg') && !document.querySelector('.sch-msg').textContent`, 60000).catch(() => {});
    await sleep(800);
    const cpu = await p.eval(`(() => { const n = DE0App.schematic.nets; const f = name => { const x = n.find(y => y.label === name); return x ? String(x.val) : 'ausente'; }; return { total: n.length, comValor: n.filter(x => x.val !== null && x.val !== undefined).length, state: f('cpu.state'), pc: f('cpu.PCNext') }; })()`);
    ok(cpu.total > 100 && cpu.comValor > 50 && cpu.state !== 'ausente', `dentro do cpu (riscvmulti): ${cpu.comValor} de ${cpu.total} fios com valor ao vivo (state = ${cpu.state}, PCNext = ${cpu.pc})`);
    await p.eval(`document.querySelector('.crumb').click()`);
    await p.waitFor(`/^top$/.test(document.querySelector('.sch-crumbs').textContent.trim())`, 10000).catch(() => {});
    ok(await p.eval(`document.querySelector('.sch-crumbs').textContent.trim() === 'top'`), 'a trilha volta para o top');
    await p.eval(`DE0App.showTab('placa')`);
  }

  console.log('• circuito com valores ao vivo (exemplo VGA)');
  await p.goto(base + 'index.html');
  await p.eval(`document.getElementById('sel-example').value = '06-vga'; document.getElementById('btn-example').click()`);
  await p.waitFor(RUNNING, 60000);
  await p.eval(`DE0App.showTab('circuito')`);
  await p.waitFor(`document.querySelector('.sch-canvas svg') && !document.querySelector('.sch-msg').textContent`, 60000).catch(() => {});
  await sleep(1200);
  const sch = await p.eval(`(() => { const n = DE0App.schematic.nets; return { total: n.length, comValor: n.filter(x => x.val !== null && x.val !== undefined).length, cores: document.querySelectorAll('.sch-canvas .sv-1, .sch-canvas .sv-0, .sch-canvas .sv-bus').length, h: (n.find(x => x.label === 'h') || {}).val }; })()`);
  ok(sch.total > 20 && sch.comValor > 20 && sch.cores > 50, `esquemático com ${sch.comValor} sinais coloridos pelo valor (${sch.cores} traços)`);
  const h1 = await p.eval(`String((DE0App.schematic.nets.find(x => x.label === 'h') || {}).val)`);
  await sleep(700);
  const h2 = await p.eval(`String((DE0App.schematic.nets.find(x => x.label === 'h') || {}).val)`);
  ok(h1 !== h2, `valores ao vivo mudam com a simulação rodando (h: ${h1} -> ${h2})`);
  const tipText = await p.eval(`(() => { const n = DE0App.schematic.nets.find(x => x.label === 'h'); const el = n.els.find(e => e.tagName === 'line'); const r = el.getBoundingClientRect(); el.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true })); return document.querySelector('.sch-tip').hidden ? '' : document.querySelector('.sch-tip').textContent; })()`);
  ok(/^h = 0x[0-9A-F]+ \(\d+\)$/.test(tipText), `passar o mouse no fio mostra o valor ("${tipText}")`);
  await p.eval(`DE0App.showTab('placa')`);

  console.log('• layout de celular (375x812)');
  await p.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await p.goto(base + 'index.html');
  await p.eval(`document.getElementById('sel-example').value = '04-contador'; document.getElementById('btn-example').click()`);
  await p.waitFor(RUNNING, 60000);
  const ov = await p.eval(`({ sw: document.documentElement.scrollWidth, w: innerWidth })`);
  ok(ov.sw <= ov.w + 1, `sem rolagem horizontal (conteúdo ${ov.sw}px, tela ${ov.w}px)`);
  const keyRect = await p.eval(`(() => { const r = document.querySelector('.key').getBoundingClientRect(); return { w: r.width, h: r.height }; })()`);
  ok(keyRect.w >= 44 && keyRect.h >= 44, `botões KEY com área de toque >= 44px (${keyRect.w}x${keyRect.h})`);
  await p.send('Emulation.clearDeviceMetricsOverride');

  console.log('• modo offline (service worker)');
  ok(await p.waitFor('DE0App.st.offlineReady === true', 180000).catch(() => false), 'service worker guardou o site e as bibliotecas');
  const libs = await p.eval(`caches.open('de0cv-libs-v1').then(c => c.keys()).then(k => k.map(r => r.url.split('/').pop()))`);
  ok(['yosys.core.wasm', 'bundle.js', 'elk.bundled.js', 'netlistsvg.bundle.js'].every(f => libs.includes(f)), `Yosys e bibliotecas do circuito no cache (${libs.length} arquivos)`);
  server.closeAllConnections(); await new Promise(r => server.close(r));
  const po = await b.newPage(base + 'index.html');
  ok(await po.eval(`!!document.getElementById('sel-example')`), 'página abre com o servidor desligado (cópia do service worker)');
  await exampleFlow(po, 'offline');

  console.log('• file://');
  const pf = await b.newPage(pathToFileURL(join(ROOT, 'index.html')).href);
  await exampleFlow(pf, 'file');
  const errs = [...p.logs, ...pf.logs].filter(l => /^(error|exception)/.test(l));
  ok(errs.length === 0, 'sem erros no console' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
} finally {
  await b.close();
  if (server.listening) server.close();
}
console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nInterface OK.');
process.exit(falhas ? 1 : 0);
