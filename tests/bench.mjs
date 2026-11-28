// Mede a velocidade do simulador (MHz de CLOCK_50) em alguns designs.
// Uso: node tests/bench.mjs
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Core, Vga, Asm, synth, loadProject, ROOT } from './lib/load.mjs';

function dirFiles(d) {
  const o = {};
  const walk = (p, rel) => { for (const e of readdirSync(join(ROOT, p), { withFileTypes: true })) { if (e.isDirectory()) walk(p + e.name + '/', rel + e.name + '/'); else if (/\.(sv|v|hex|asm|ld|bin)$/.test(e.name)) o[rel + e.name] = readFileSync(join(ROOT, p + e.name), 'utf8'); } };
  walk(d, '');
  return o;
}

async function bench(name, files, { sw = 0, program = 'auto', cycles = 2e6 } = {}) {
  const p = loadProject(files);
  const prog = p.prepareProgram(program, Asm);
  const f = { ...files };
  if (prog && prog.hex) f[prog.target] = prog.hex;
  const { json } = await synth(f, 'top', { sources: p.sources });
  const t0 = performance.now();
  const sim = Core.compile(json, { top: 'top' });
  const tc = performance.now() - t0;
  if (sim.inputs.KEY) sim.setInput('KEY', 0xF);
  if (sim.inputs.SW) sim.setInput('SW', sw);
  sim.init();
  sim.run(20000); // aquecimento
  let t = performance.now();
  sim.run(cycles);
  const pure = cycles / (performance.now() - t) / 1000;
  let vgaMhz = null;
  const o = sim.outputs;
  if (o.VGA_HS) {
    const pc = Vga.findPixelClock(o, sim.signals);
    const smp = sim.makeSampler([o.VGA_R, o.VGA_G, o.VGA_B, o.VGA_HS, o.VGA_VS], pc && pc.bits, Vga.pack);
    const dec = Vga.createDecoder([4, 4, 4]);
    const buf = new Uint32Array(4096);
    for (let d = 0; d < 20000; d += 4096) dec.push(buf, smp.sample(4096, buf));
    t = performance.now();
    for (let d = 0; d < cycles; d += 4096) dec.push(buf, smp.sample(4096, buf));
    vgaMhz = cycles / (performance.now() - t) / 1000;
  }
  const s = sim.stats;
  console.log(`${name.padEnd(34)} ${pure.toFixed(2).padStart(6)} MHz` + (vgaMhz ? ` | com monitor VGA ${vgaMhz.toFixed(2).padStart(6)} MHz (${(vgaMhz / 50 * 60).toFixed(1)} quadros/s)` : '') +
    ` | ${s.comb} comb, ${s.ffs} FFs, código ${(s.codeBytes / 1024).toFixed(0)} KB, compilação ${tc.toFixed(0)} ms`);
  return { pure, vgaMhz };
}

await bench('exemplo contador', dirFiles('exemplos/04-contador/'), { sw: 1, cycles: 1e7 });
await bench('exemplo VGA (quadrado)', dirFiles('exemplos/06-vga/'), { sw: 3 });
await bench('teste operadores (ops)', dirFiles('tests/designs/ops/').valueOf(), { cycles: 2e5 }).catch(e => console.log('ops:', e.message.split('\n')[0]));
const L10 = 'labs/10-riscv-multi-vga-lbsb/';
if (existsSync(join(ROOT, L10 + 'riscvmulti.sv'))) {
  const f = dirFiles(L10);
  await bench('lab 10 riscv.asm', f);
  await bench('lab 10 snake.asm', f, { program: 'examples/snake.asm' });
}
