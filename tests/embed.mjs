// Testes do modo embutido (?embed=1): o simulador num <iframe> dentro de uma página-mãe de teste,
// controlado por postMessage (protocolo em docs/EMBED.md).
// Uso: node tests/embed.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { launch, findBrowser } from './lib/browser.mjs';
import { ROOT } from './lib/load.mjs';

if (!findBrowser()) { console.log('Chrome/Edge não encontrado: testes do modo embutido pulados.'); process.exit(0); }

// página-mãe de teste: embute o simulador e expõe cmd() e a lista de eventos
const PAI = `<!doctype html><meta charset="utf-8"><title>pai</title>
<iframe id="sim" style="width:900px;height:700px"></iframe>
<script>
  window.eventos = []; window.respostas = {};
  let seq = 0; const esperando = new Map();
  window.addEventListener('message', ev => {
    const m = ev.data;
    if (!m || m.de0 !== 1) return;
    if (m.id !== undefined) { window.respostas[m.id] = m; const f = esperando.get(m.id); if (f) { esperando.delete(m.id); f(m); } }
    else window.eventos.push(m);
  });
  window.cmd = (type, args) => new Promise(res => {
    const id = 'c' + (++seq);
    esperando.set(id, res);
    document.getElementById('sim').contentWindow.postMessage(Object.assign({ de0: 1, id, type }, args || {}), '*');
  });
  document.getElementById('sim').src = new URLSearchParams(location.search).get('alvo');
</script>`;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[\\/]+/, '');
  if (p === '__pai.html') { res.writeHead(200, { 'content-type': TYPES['.html'] }); res.end(PAI); return; }
  try {
    const body = await readFile(join(ROOT, p || 'index.html'));
    res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}/`;
const alvo = base + 'index.html?embed=1&paineis=placa,codigo,ondas';

let falhas = 0;
const ok = (cond, msg) => { console.log(`  ${cond ? '✓' : '✗'} ${msg}`); if (!cond) falhas++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ex = nome => ({ 'top.sv': readFileSync(join(ROOT, 'exemplos', nome, 'top.sv'), 'utf8') });

// "proibido.test" aponta para este servidor, mas é uma origem fora da lista
const b = await launch({ args: ['--host-resolver-rules=MAP proibido.test 127.0.0.1'] });
try {
  const p = await b.newPage(base + '__pai.html?alvo=' + encodeURIComponent(alvo));
  const cmd = (type, args) => p.eval(`cmd(${JSON.stringify(type)}, ${JSON.stringify(args || {})})`);
  const F = `document.getElementById('sim').contentWindow`;

  console.log('• ativação e armazenamento isolado');
  await p.waitFor(`eventos.some(e => e.type === 'ready')`, 30000);
  const ready = await p.eval(`eventos.find(e => e.type === 'ready')`);
  ok(ready.versao === 1 && ready.capacidades.includes('rodarVetores'), `evento ready (versão ${ready.versao}, ${ready.capacidades.length} comandos)`);
  const ui = await p.eval(`(() => { const d = ${F}.document, vis = id => { const e = d.getElementById(id); return !!e && e.getClientRects().length > 0; };
    return { embed: d.documentElement.classList.contains('embed'), abrir: vis('btn-open-dir'), exemplo: vis('sel-example'), guia: vis('btn-tour'),
      abas: [...d.querySelectorAll('[role=tab]')].filter(t => !t.hidden).map(t => t.id), tour: !!d.querySelector('.tour-ring:not([hidden])') }; })()`);
  ok(ui.embed && !ui.abrir && !ui.exemplo && !ui.guia, 'cabeçalho compacto, sem "Abrir pasta do lab", exemplos e guia');
  ok(ui.abas.join() === 'tab-placa,tab-codigo,tab-ondas', `só os painéis pedidos (${ui.abas.join(', ')})`);
  ok(!ui.tour, 'o guia da primeira visita não abre');
  await p.eval(`localStorage.setItem('de0cv.workspace', 'do uso normal')`);
  await p.eval(`${F}.localStorage.setItem('de0cv.workspace', 'do modo embutido')`);
  const st = await p.eval(`({ normal: localStorage.getItem('de0cv.workspace'), prefixada: localStorage.getItem('de0cv.embutido:de0cv.workspace'), dentro: ${F}.localStorage.getItem('de0cv.workspace') })`);
  ok(st.normal === 'do uso normal' && st.prefixada === 'do modo embutido' && st.dentro === 'do modo embutido', 'localStorage do modo embutido separado do uso normal');

  console.log('• comandos e erros de validação');
  let r = await cmd('lerSaidas');
  ok(r.ok === false && /Nenhum circuito/.test(r.erro), `lerSaidas sem circuito responde erro ("${r.erro}")`);
  r = await cmd('naoExiste');
  ok(r.ok === false && /desconhecido/.test(r.erro), 'comando desconhecido responde erro');
  r = await p.eval(`new Promise(res => { const id = 'v2'; const f = ev => { if (ev.data && ev.data.id === id) { removeEventListener('message', f); res(ev.data); } }; addEventListener('message', f); ${F}.postMessage({ de0: 2, id, type: 'ping' }, '*'); })`);
  ok(r.ok === false && /Versão de protocolo/.test(r.erro), 'versão de protocolo diferente é recusada');
  r = await cmd('carregarProjeto', { arquivos: { '../fora.sv': 'module x; endmodule' } });
  ok(r.ok === false && /Caminho inválido/.test(r.erro), 'caminho com ".." é recusado');

  console.log('• 04-contador');
  await p.eval(`eventos.length = 0`);
  r = await cmd('carregarProjeto', { arquivos: ex('04-contador'), executar: false });
  ok(r.ok && r.sintetizado && r.top === 'top' && r.erros.length === 0, `carregarProjeto respondeu depois da síntese (top = ${r.top})`);
  const sint = await p.eval(`eventos.filter(e => e.type === 'sintese').map(e => e.estado).join()`);
  ok(sint === 'iniciada,concluida', `eventos de síntese: ${sint}`);
  r = await cmd('avancar', { ciclos: 1234 });
  ok(r.ok && r.ciclos === 1234, `avancar 1234 ciclos (ciclos = ${r.ciclos})`);
  r = await cmd('lerSaidas');
  ok(r.ok && r.LEDR === 0 && r.HEX.slice(0, 4).every(h => h.digito === '0' && h.bruto === 0x40) && r.HEX[4] === null, `lerSaidas: LEDR = ${r.LEDR}, HEX = ${r.HEX.map(h => h && h.digito).join('|')}`);
  // vetores: liga SW0 e conta (divisor de 50.000 ciclos com SIM)
  r = await cmd('rodarVetores', { reiniciar: true, vetores: [
    { entradas: { SW: 1 }, ciclos: 150000, esperado: { LEDR: 3, HEX: '0003', sinais: { cnt: 3 } } },
    { ciclos: 10 * 50000, esperado: { LEDR: '0b00_0000_1101', HEX: '000D' } },
    { entradas: { KEY: 0b1110 }, ciclos: 2, esperado: { LEDR: 0, HEX: '0000' } },
    { entradas: { KEY: 0b1111, SW: 0b11 }, ciclos: 50000, esperado: { LEDR: 10, HEX: [ 'A', '0' ], sinais: { div: 0 } } },
  ] });
  ok(r.ok && r.passou && r.aprovados === 4 && r.total === 4, `4 vetores que devem passar: ${r.aprovados}/${r.total}${r.ok ? '' : ' ' + r.erro}`);
  if (r.ok && !r.passou) console.log('    ', JSON.stringify(r.resultados.filter(x => !x.passou).map(x => x.falhas)));
  ok(r.ok && r.resultados[0].obtido.ciclos === 150000 && r.resultados[3].obtido.ciclos === 700002, `ciclos contados exatamente (${r.ok && r.resultados.map(x => x.obtido.ciclos).join(', ')})`);
  r = await cmd('rodarVetores', { vetores: [
    { entradas: { SW: 1, KEY: 15 }, ciclos: 50000, esperado: { LEDR: 1 } },
    { ciclos: 50000, esperado: { LEDR: 5, HEX: '0005' } },
    { ciclos: 0, esperado: { LEDR: '0b?????????0', sinais: { cnt: 2, naoExiste: 1 } } },
  ] });
  const res = r.ok ? r.resultados : [];
  ok(r.ok && !r.passou && r.aprovados === 1 && res[0].passou && !res[1].passou && res[2].passou === false, `vetores que devem falhar: ${r.aprovados}/${r.total} aprovados`);
  ok(res[1] && res[1].falhas.length === 2 && /LEDR: esperado .*obtido 0b0000000010/.test(res[1].falhas[0]) && /HEX0: esperado "5", obtido "2"/.test(res[1].falhas[1]), `falhas explicadas: ${res[1] && res[1].falhas.join(' ')}`);
  ok(res[2] && res[2].falhas.length === 1 && /naoExiste: sinal não encontrado/.test(res[2].falhas[0]), 'curinga ? no LEDR passa; sinal inexistente vira falha');
  const placa = await p.eval(`${F}.DE0App.board.inputValues()`);
  ok(placa.SW === 1 && placa.KEY === 15, `a placa mostra as entradas do último vetor (SW = ${placa.SW})`);
  r = await cmd('lerSinais', { nomes: ['cnt', 'div', 'LEDR', 'cnt[1]', 'cnt[3:0]', 'cnt[0]', 'cnt[99]', 'xyz'] });
  ok(r.ok && r.valores.cnt === 2 && r.valores.div === 0 && r.valores.LEDR === 2 && r.valores['cnt[1]'] === 1 && r.valores['cnt[3:0]'] === 2 && r.valores['cnt[0]'] === 0
    && r.naoEncontrados.join() === 'cnt[99],xyz', `lerSinais: ${JSON.stringify(r.valores)}, não encontrados: ${r.naoEncontrados}`);
  r = await cmd('definirEntradas', { KEY: 0b1110 });
  ok(r.ok && r.entradas.KEY === 14, 'definirEntradas KEY (ativo em 0)');
  r = await cmd('lerSaidas');
  ok(r.ok && r.LEDR === 0, `KEY0 apertado zera o contador (LEDR = ${r.LEDR})`);
  await cmd('definirEntradas', { KEY: 15, SW: 1 });
  r = await cmd('executar');
  await sleep(1200);
  r = await cmd('pausar');
  ok(r.ok && r.ciclos > 50000, `executar/pausar (${r.ciclos} ciclos em tempo real)`);
  r = await cmd('reiniciar');
  ok(r.ok && r.ciclos === 0, 'reiniciar zera os ciclos');
  r = await cmd('obterArquivos', { incluirNaoSalvos: true });
  ok(r.ok && Object.keys(r.arquivos).join() === 'top.sv' && /module top/.test(r.arquivos['top.sv']) && r.naoSalvos.length === 0, 'obterArquivos devolve top.sv');

  console.log('• aluno edita e salva: arquivoAlterado, ressíntese e console');
  await p.eval(`eventos.length = 0; ${F}.DE0App.showTab('codigo')`);
  await sleep(300);
  const typed = await p.eval(`(() => { const d = ${F}.document, ta = d.querySelector('.ed-ta'); const i = ta.value.indexOf("assign LEDR = cnt[9:0];"); if (i < 0) return false;
    ta.focus(); ta.setSelectionRange(i, i + 23); d.execCommand('insertText', false, 'assign LEDR = ~cnt[9:0];\\n  always_ff @(posedge CLOCK_50) if (cnt == 16\\'d2 && div == 0) $display("dois: %0d", cnt);'); return true; })()`);
  ok(typed, 'edita top.sv no editor do iframe');
  r = await cmd('obterArquivos', { incluirNaoSalvos: true });
  ok(r.ok && r.naoSalvos.join() === 'top.sv' && /~cnt/.test(r.naoSalvosTexto['top.sv']) && !/~cnt/.test(r.arquivos['top.sv']), 'obterArquivos separa o texto salvo do não salvo');
  await p.eval(`${F}.document.querySelector('.ed-ta').dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
  await p.waitFor(`eventos.some(e => e.type === 'sintese' && e.estado !== 'iniciada')`, 60000).catch(() => {});
  const ev1 = await p.eval(`eventos.map(e => e.type + (e.estado ? ':' + e.estado : '') + (e.caminho ? ':' + e.caminho : '')).join()`);
  ok(ev1 === 'arquivoAlterado:top.sv,sintese:iniciada,sintese:concluida', `eventos: ${ev1}`);
  r = await cmd('rodarVetores', { vetores: [{ entradas: { SW: 1, KEY: 15 }, ciclos: 100001, esperado: { LEDR: 0x3FD } }] });
  ok(r.ok && r.passou, `vetores depois da edição (LEDR = ${r.ok && r.resultados[0].obtido.LEDR})`);
  await p.waitFor(`eventos.some(e => e.type === 'console')`, 5000).catch(() => {});
  const cons = await p.eval(`eventos.filter(e => e.type === 'console').flatMap(e => e.linhas)`);
  ok(cons.length >= 1 && /^dois: 2/.test(cons[0].texto) && Math.abs(cons[0].ciclo - 100001) <= 1, `evento console ($display): ${JSON.stringify(cons[0])}`);

  console.log('• erro de síntese');
  await p.eval(`eventos.length = 0`);
  r = await cmd('carregarProjeto', { arquivos: { 'top.sv': 'module top(input logic [9:0] SW, output logic [9:0] LEDR);\n  assign LEDR = SW\nendmodule\n' } });
  ok(r.ok && r.sintetizado === false && r.erros.length >= 1 && r.erros[0].arquivo === 'top.sv' && r.erros[0].linha >= 2 && r.erros[0].mensagem, `carregarProjeto devolve os erros (${r.erros && JSON.stringify(r.erros[0])})`);
  const evErr = await p.eval(`eventos.filter(e => e.type === 'sintese').map(e => e.estado + ':' + e.erros.length).join()`);
  ok(/^iniciada:0,erro:[1-9]/.test(evErr), `eventos de síntese com erro: ${evErr}`);
  r = await cmd('carregarProjeto', { arquivos: { 'leiame.md': '# só texto' } });
  ok(r.ok && r.sintetizado === false && /Nenhum módulo/.test(r.erros[0].mensagem), 'projeto sem módulo: erro sem precisar do Yosys');
  r = await cmd('carregarProjeto', { arquivos: ex('02-decodificador'), top: 'outro' });
  ok(r.ok === false && /não encontrado/.test(r.erro), 'top inexistente é recusado');

  console.log('• 02-decodificador (sem clock)');
  r = await cmd('carregarProjeto', { arquivos: ex('02-decodificador') });
  ok(r.ok && r.sintetizado, 'sintetizado');
  r = await cmd('rodarVetores', { vetores: [
    { entradas: { SW: 0x5 }, esperado: { LEDR: 5, HEX: ' 5' } },
    { entradas: { SW: 0xB }, esperado: { HEX: [0x03] } },
    { entradas: { SW: 0x3A }, esperado: { LEDR: '0x3A', HEX: '3A' } },
    { entradas: { SW: 0x7, KEY: 0 }, ciclos: 5, esperado: { HEX: '?7' } },
  ] });
  ok(r.ok && r.aprovados === 3 && !r.resultados[2].passou && /HEX1: esperado "3", obtido " "/.test(r.resultados[2].falhas[0]), `3 de 4 passam (desafio do HEX1 não feito): ${r.ok && r.resultados[2].falhas.join(' ')}`);
  ok(r.ok && r.resultados[3].avisos && r.resultados[3].avisos.length === 2, `avisos: ${r.ok && JSON.stringify(r.resultados[3].avisos)}`);

  console.log('• origem e remetente');
  // mensagem que não vem da página-mãe (o próprio iframe manda para si mesmo): ignorada
  // (eval no contexto do iframe: o remetente é o próprio iframe, não a página-mãe)
  await p.eval(`${F}.eval("window.postMessage({ de0: 1, id: 'de-si-mesmo', type: 'ping' }, '*')")`);
  r = await cmd('ping');
  ok(r.ok && r.versao === 1, 'ping');
  await sleep(300);
  ok(!(await p.eval(`'de-si-mesmo' in respostas`)), 'mensagem que não veio da página-mãe é ignorada');
  const q = await b.newPage(`http://proibido.test:${port}/__pai.html?alvo=` + encodeURIComponent(alvo));
  await sleep(4000);
  const r2 = await q.eval(`Promise.race([cmd('ping'), new Promise(r => setTimeout(() => r('sem resposta'), 3000))])`);
  ok(r2 === 'sem resposta', 'página-mãe de origem não permitida não recebe resposta');
  ok((await q.eval(`eventos.length`)) === 0, 'nem o evento ready');
  for (const l of p.logs.filter(l => /^(error|exception)/.test(l))) console.log('    [console]', l);
} catch (e) {
  console.error(e); falhas++;
} finally {
  await b.close();
  server.close();
}
console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nModo embutido: tudo certo.');
process.exit(falhas ? 1 : 0);
