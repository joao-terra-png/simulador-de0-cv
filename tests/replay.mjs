// Valores do esquemático ("reprodução" de cada módulo): todo fio com nome precisa
// ter o mesmo valor que o sinal correspondente na simulação principal.
// Uso: node tests/replay.mjs
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { runYosys } from '@yowasp/yosys';
import { Core, ROOT, loadProject } from './lib/load.mjs';

let falhas = 0;
const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) falhas++; };
const dec = new TextDecoder();
const txt = v => (typeof v === 'string' ? v : dec.decode(v));

async function check(dir, { sw = 0, cycles = [10, 777, 5000, 123457] } = {}) {
  const files = {};
  for (const f of readdirSync(join(ROOT, dir))) if (/\.(sv|v|hex)$/.test(f)) files[f] = Core.prepareSource(readFileSync(join(ROOT, dir, f), 'utf8')).text;
  const p = loadProject(files);
  const base = { files: p.sources, top: 'top', defines: ['SIM'] };
  const flat = JSON.parse(txt((await runYosys(['-q', '-p', Core.yosysScript(base)], files))['out.json']));
  const hier = JSON.parse(txt((await runYosys(['-q', '-p', Core.yosysScript({ ...base, schematic: true })], files))['out.json']));
  const main = Core.compile(flat, { top: 'top' });
  if (main.inputs.KEY) main.setInput('KEY', 0xF);
  if (main.inputs.SW) main.setInput('SW', sw);
  main.init();
  const sigs = new Map(main.signals.map(s => [s.name, s]));
  const readW = names => {
    const ok2 = names.filter(n => sigs.has(n));
    const probe = main.makeProbe(ok2.map(n => sigs.get(n).bits));
    const items = ok2.map((n, i) => ({ name: n, off: probe.layout[i].off, words: probe.layout[i].words, width: probe.layout[i].width }));
    const w = { items, cur: probe.out, refresh: () => probe.read() };
    return w;
  };
  const subPorts = {};
  for (const [t, m] of Object.entries(hier.modules)) { subPorts[t] = {}; for (const [pn, pp] of Object.entries(m.ports)) subPorts[t][pn] = pp.direction; }
  // instâncias: top e cada submódulo direto (um nível), com seu prefixo
  const targets = [{ name: 'top', prefix: '' }];
  for (const [cn, c] of Object.entries(hier.modules.top.cells)) if (hier.modules[c.type]) targets.push({ name: c.type, prefix: cn.replace(/^\\/, '') });
  let compared = 0, bad = [], unnamed = 0;
  for (const t of targets) {
    const mod = hier.modules[t.name];
    const named = Object.entries(mod.netnames).filter(([n, nn]) => !nn.hide_name && nn.bits.some(b => typeof b === 'number')).map(([n, nn]) => ({ name: (t.prefix ? t.prefix + '.' : '') + n.replace(/^\\/, ''), bits: nn.bits }));
    const unnamedNets = Object.values(mod.netnames).filter(nn => nn.hide_name).map(nn => nn.bits);
    const r = Core.makeReplay(main, t.name, mod, subPorts, t.prefix, [...named.map(x => x.bits), ...unnamedNets], readW);
    t.r = r; t.named = named; unnamed += unnamedNets.length;
  }
  let last = 0;
  for (const cyc of cycles) {
    main.run(cyc - last); last = cyc;
    for (const t of targets) {
      const vals = t.r.read();
      const ref = readW(t.named.map(x => x.name)); ref.refresh();
      const refBy = new Map(ref.items.map(it => [it.name, it]));
      t.named.forEach((x, i) => {
        const it = refBy.get(x.name);
        if (!it) return; // sinal otimizado na simulação principal
        const l = t.r.layout[i];
        for (let k = 0; k < l.words; k++) {
          compared++;
          if ((vals[l.off + k] >>> 0) !== (ref.cur[it.off + k] >>> 0) && bad.length < 5) bad.push(`${x.name} @${cyc}: esquemático ${vals[l.off + k] >>> 0}, simulação ${ref.cur[it.off + k] >>> 0}`);
        }
      });
    }
  }
  ok(bad.length === 0 && compared > 0, `${dir}: ${targets.length} módulo(s), ${compared} valores de fios com nome iguais aos da simulação${bad.length ? ' — DIFERENÇAS: ' + bad.join(' | ') : ''} (${unnamed} fios internos sem nome também recebem valor)`);
}

console.log('• valores do esquemático (reprodução de cada módulo)');
await check('exemplos/03-somador', { sw: 0x2B7, cycles: [1, 2] });
await check('exemplos/05-semaforo');
await check('exemplos/06-vga', { sw: 3 });
if (existsSync(join(ROOT, 'labs/10-riscv-multi-vga-lbsb/riscvmulti.sv'))) await check('labs/10-riscv-multi-vga-lbsb', { cycles: [9, 20, 31, 1001, 50000] });
console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nEsquemático OK.');
process.exit(falhas ? 1 : 0);
