// Casos de teste com os labs da pasta labs/ (usados por tests/run.mjs).
// Cada lab é preparado como na interface: mesmas fontes (sem testbench), mesmo
// top e o mesmo riscv.hex (montado do riscv.asm quando preciso).
import { readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, Asm, loadProject } from './lib/load.mjs';

const KEY_UP = 0xF;
// Ajustes por lab. tbInit: registradores sem valor inicial no código, que a
// FPGA (e este simulador) começam em 0, mas o iverilog deixaria em X.
const CONFIG = {
  '01-banner': { cycles: 3000, tbInit: ['dut.counter = 0;'] },
  '06-riscv-mono-leds': { cycles: 20000, tbInit: ['dut.counter = 0;'], stim: k => (k === 0 ? { KEY: 0xE } : k === 4 ? { KEY: KEY_UP } : null) },
  '10-riscv-multi-vga-lbsb': {
    cycles: 900000, full: 20000, every: 97, tbInit: ['dut.VGA_CLK = 0;', 'dut.LEDR = 0;', 'dut.hex_digits = 0;'],
    // além do riscv.asm (automático), roda os exemplos que escrevem em LEDR/HEX
    programs: [{ asm: 'examples/increment.asm', cycles: 600000, full: 30000, every: 37 }, { asm: 'examples/snake.asm', cycles: 600000, full: 30000, every: 37 }],
  },
};

export async function cases(loadDir) {
  const dir = join(ROOT, 'labs');
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (!statSync(path).isDirectory()) continue;
    const files = loadDir(path);
    const p = loadProject(files, name);
    const label = `lab ${name}`;
    if (!p.sources.length) { out.push({ name: label, skip: 'sem arquivos .sv/.v (só README)' }); continue; }
    if (!p.candidates.includes('top')) { out.push({ name: label, skip: `sem módulo top (módulos: ${p.candidates.join(', ') || 'nenhum'})` }); continue; }
    const cfg0 = CONFIG[name] || { cycles: 5000 };
    const runs = [{ choice: 'auto' }, ...(cfg0.programs || []).filter(x => files[x.asm] !== undefined).map(x => ({ choice: x.asm, ...x }))];
    for (const run of runs) {
    const cfg = { ...cfg0, ...run };
    const prog = p.prepareProgram(run.choice, Asm);
    if (prog && prog.level === 'error') { out.push({ name: `${label} (${prog.asm})`, skip: 'erro ao montar: ' + prog.errors.map(e => `linha ${e.line}: ${e.msg}`).join('; ') }); continue; }
    const tfiles = { ...files };
    if (prog && prog.hex) tfiles[prog.target] = prog.hex;
    // O iverilog recusa instâncias com menos conexões por posição que portas;
    // o Yosys as deixa desconectadas. Para o iverilog, deixamos isso explícito
    // com vírgulas: "(a, b, , )" -- mesmo circuito.
    const issues = p.instanceIssues().filter(w => w.given < w.expected);
    let ivFiles = null;
    if (issues.length) {
      ivFiles = { ...tfiles };
      for (const w of issues.sort((x, y) => y.close - x.close)) {
        const t = ivFiles[w.file];
        ivFiles[w.file] = t.slice(0, w.close) + ','.repeat(w.expected - w.given) + t.slice(w.close);
      }
    }
    out.push({
      name: label + (prog ? ` (${prog.asm}${prog.hex ? ' montado' : ''})` : ''), lab: true, files: tfiles, ivFiles, sources: p.sources, top: 'top',
      notes: issues.map(w => `${w.file}:${w.line}: instância ${w.instance} conecta ${w.given} de ${w.expected} portas (${w.missing.join(', ')} desconectadas)`),
      cycles: cfg.cycles, full: cfg.full, every: cfg.every, tbInit: cfg.tbInit,
      stim: cfg.stim || ((k) => (k === 0 ? { KEY: KEY_UP } : null)),
    });
    }
  }
  return out;
}
