// Testes automáticos: compara o simulador com o Icarus Verilog.
// Uso: node tests/run.mjs [filtro]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { compareWithIverilog, findIverilog } from './lib/compare.mjs';
import { ROOT } from './lib/load.mjs';

const tools = findIverilog();
if (!tools) {
  console.error('iverilog não encontrado. Instale o Icarus Verilog (ex.: winget install Icarus.Verilog) ou defina IVERILOG_DIR.');
  process.exit(2);
}

function loadDir(dir) {
  const files = {};
  const walk = (d, rel) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name), rel + e.name + '/');
      else files[rel + e.name] = readFileSync(join(d, e.name), 'utf8');
    }
  };
  walk(dir, '');
  return files;
}
const D = n => loadDir(join(ROOT, 'tests/designs', n));

const KEY_UP = 0xF;
const cases = [
  {
    name: 'contador', files: D('contador'), top: 'top', cycles: 3000,
    stim: (k, r) => {
      if (k === 0) return { KEY: KEY_UP, SW: 1 };
      const o = {};
      if (k % 97 === 0) o.SW = r() & 3;
      if (k % 211 === 5) o.KEY = 0xE; else if (k % 211 === 8) o.KEY = KEY_UP;
      if (k % 50 === 0) o.KEY = (r() & 6) | 1 | 8;
      return o;
    },
  },
  {
    name: 'decodificador 7 segmentos', files: D('hex7seg'), top: 'top', cycles: 2000,
    stim: (k, r) => ({ SW: r() & 0x3FF, KEY: k < 2 ? KEY_UP : r() & 0xF }),
  },
  {
    name: 'exemplo contador (exemplos/)', files: loadDir(join(ROOT, 'exemplos/04-contador')), top: 'top', cycles: 400000,
    full: 3000, every: 61,
    stim: (k, r) => {
      if (k === 0) return { KEY: KEY_UP, SW: 1 };
      if (k === 150000) return { SW: 3 };
      if (k === 300000) return { KEY: 0xE };
      if (k === 300010) return { KEY: KEY_UP, SW: 1 };
      return null;
    },
  },
  {
    name: 'operadores, memórias e domínios', files: D('ops'), top: 'top', cycles: 4000,
    stim: (k, r, prev, big) => ({
      a: k % 7 === 0 ? r() & 0xFF : r(), b: k % 11 === 0 ? r() & 3 : r(), c: r() & 0xFF, d: k < 3 ? 0x80 : r() & 0xFF,
      w: big(r, 70), sel: r() & 31,
    }),
  },
  {
    name: 'exemplo 01 portas lógicas', files: loadDir(join(ROOT, 'exemplos/01-portas')), top: 'top', cycles: 64,
    stim: (k, r) => ({ SW: r() & 0x3FF }),
  },
  {
    name: 'exemplo 02 decodificador', files: loadDir(join(ROOT, 'exemplos/02-decodificador')), top: 'top', cycles: 256,
    stim: (k, r) => ({ SW: k < 16 ? k : r() & 0x3FF }),
  },
  {
    name: 'exemplo 03 somador (com módulos)', files: loadDir(join(ROOT, 'exemplos/03-somador')), top: 'top', cycles: 512,
    stim: (k, r) => ({ SW: k < 256 ? k : r() & 0x3FF }),
  },
  {
    name: 'exemplo 05 semáforo (máquina de estados)', files: loadDir(join(ROOT, 'exemplos/05-semaforo')), top: 'top', cycles: 3000,
    defines: ['SIM', 'TESTE'],
    stim: (k) => (k === 0 ? { KEY: KEY_UP } : k === 1500 ? { KEY: 0xE } : k === 1503 ? { KEY: KEY_UP } : null),
  },
  {
    name: 'exemplo VGA (exemplos/06-vga, 4 padrões)', files: loadDir(join(ROOT, 'exemplos/06-vga')), top: 'top', cycles: 3400000,
    full: 4000, every: 211,
    stim: (k) => {
      if (k === 0) return { KEY: KEY_UP, SW: 0 };
      if (k === 840000) return { SW: 1 };
      if (k === 1680000) return { SW: 2 };
      if (k === 2520000) return { SW: 3 };
      if (k === 3000000) return { KEY: 0xE };
      if (k === 3000100) return { KEY: KEY_UP };
      return null;
    },
  },
  {
    name: 'gerador VGA (1 quadro)', files: D('vga'), top: 'top', cycles: 860000, full: 5000, every: 97,
    stim: (k) => {
      if (k === 0) return { KEY: KEY_UP, SW: 0 };
      if (k === 40) return { KEY: 0xE };
      if (k === 43) return { KEY: KEY_UP };
      if (k === 420000) return { SW: 1 };
      return null;
    },
  },
];

// Labs da pasta labs/ (quando existirem) são adicionados por tests/labs.mjs
if (existsSync(join(ROOT, 'tests/labs.mjs'))) {
  const extra = await import('./labs.mjs');
  cases.push(...(await extra.cases(loadDir)));
}

// Todos os scripts da página precisam compilar (são scripts clássicos)
for (const dir of ['js', 'sim']) for (const f of readdirSync(join(ROOT, dir))) {
  if (!f.endsWith('.js')) continue;
  try { new Function(readFileSync(join(ROOT, dir, f), 'utf8')); }
  catch (e) { console.log(`✗ erro de sintaxe em ${dir}/${f}: ${e.message}`); process.exit(1); }
}

// Todos os scripts/CSS do index.html com o mesmo ?v= (evita misturar versões em cache)
{
  const vs = new Set([...readFileSync(join(ROOT, 'index.html'), 'utf8').matchAll(/\?v=([\w.]+)"/g)].map(m => m[1]));
  if (vs.size !== 1) { console.log(`✗ index.html com versões diferentes nos links: ${[...vs].join(', ')}`); process.exit(1); }
}

// js/examples.js precisa estar sincronizado com exemplos/
const { build } = await import('../tools/gen-examples.mjs');
if (build() !== readFileSync(join(ROOT, 'js/examples.js'), 'utf8').replace(/\r\n/g, '\n')) {
  console.log('✗ js/examples.js desatualizado: rode node tools/gen-examples.mjs');
  process.exit(1);
}

const filtro = process.argv[2];
let falhas = 0, pendentes = 0;
for (const c of cases) {
  if (filtro && !c.name.includes(filtro)) continue;
  process.stdout.write(`• ${c.name} … `);
  if (c.skip) { console.log('não se aplica: ' + c.skip); continue; }
  try {
    const r = await compareWithIverilog(c, tools);
    const t = r.times;
    const info = `${r.compared.toLocaleString('pt-BR')} bits comparados em ${r.samples.toLocaleString('pt-BR')} amostras` +
      (r.xbits ? `, ${r.xbits.toLocaleString('pt-BR')} bits x/z ignorados` : '') +
      ` | síntese ${(t.synth / 1000).toFixed(1)} s, sim ${r.mhz.toFixed(2)} MHz, iverilog ${(t.iverilog / 1000).toFixed(1)} s`;
    if (r.ok) console.log('OK\n    ' + info);
    else {
      falhas++;
      console.log('FALHOU\n    ' + info);
      for (const m of r.mismatches.slice(0, 12)) console.log('    ✗ ' + m);
      if (r.mismatches.length > 12) console.log(`    … (${r.mismatches.length} divergências no total)`);
    }
    for (const w of r.warnings) console.log('    aviso: ' + w);
    for (const w of c.notes || []) console.log('    nota: ' + w);
  } catch (e) {
    const miss = c.lab && String(e.message).match(/Module `\\?([\w$]+)' referenced in module `\\?([\w$]+)'.*is not part of the design/);
    if (miss) { pendentes++; console.log(`AGUARDANDO: falta o módulo ${miss[1]} (usado em ${miss[2]}); copie o arquivo dele para a pasta do lab`); continue; }
    falhas++;
    console.log('ERRO\n    ' + (e.stack || e).toString().split('\n').slice(0, 8).join('\n    '));
  }
}
if (pendentes) console.log(`\n${pendentes} lab(s) aguardando arquivos que não estão na pasta (não contam como falha).`);
console.log(falhas ? `\n${falhas} teste(s) falharam.` : '\nTodos os testes passaram.');
process.exit(falhas ? 1 : 0);
