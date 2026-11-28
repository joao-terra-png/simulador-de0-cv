// Estimativa de recursos na FPGA. Uso: node tests/resources.mjs
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { runYosys } from '@yowasp/yosys';
import { Core, ROOT, loadProject } from './lib/load.mjs';

let falhas = 0;
const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) falhas++; };
const g = {};
new Function('window', readFileSync(join(ROOT, 'js/resources.js'), 'utf8'))(g);
const R = g.DE0Resources;

async function estimate(dir) {
  const files = {};
  for (const f of readdirSync(join(ROOT, dir))) if (/\.(sv|v|hex)$/.test(f)) files[f] = Core.prepareSource(readFileSync(join(ROOT, dir, f), 'utf8')).text;
  const p = loadProject(files);
  const out = await runYosys(['-q', '-p', Core.yosysScript({ files: p.sources, top: 'top', defines: ['SIM'], estimate: true })], files);
  const t = k => (typeof out[k] === 'string' ? out[k] : new TextDecoder().decode(out[k]));
  return R.estimate(JSON.parse(t('out.json')), t('coarse.stat'), t('fine.stat'), 'top');
}

console.log('• estimativa de recursos');
const c = await estimate('exemplos/04-contador');
ok(c.regs === 40 && c.pins === 53 && c.blocks === 0 && c.gates > 50, `contador: ${c.regs} registradores (div 24 + cnt 16), ${c.pins} pinos, ${c.blocks} M10K, ${c.gates} portas`);
const s = await estimate('exemplos/03-somador');
ok(s.regs === 0 && s.pins === 10 + 10 + 42, `somador (combinacional): ${s.regs} registradores, ${s.pins} pinos`);
if (existsSync(join(ROOT, 'labs/10-riscv-multi-vga-lbsb/riscvmulti.sv'))) {
  const l = await estimate('labs/10-riscv-multi-vga-lbsb');
  ok(l.blocks === 4 && l.mems.some(m => m.name === 'cpu.RegisterBank' && m.blocks === 2), `lab 10: ${l.blocks} blocos M10K (o Quartus relata 4), ${l.regs} registradores, ${l.bits} bits de memória`);
}
console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nRecursos OK.');
process.exit(falhas ? 1 : 0);
