// Compara o simulador com o Icarus Verilog ciclo a ciclo.
//
// Linha do tempo (igual nos dois simuladores), ciclo k do CLOCK_50:
//   t = 20k+3   aplica as entradas do ciclo k
//   t = 20k+10  borda de subida      -> amostra "A" em t = 20k+15
//   t = 20k+20  borda de descida     -> amostra "B" em t = 20k+21
// Bits x/z do iverilog não são comparados (o simulador é de 2 estados e
// começa tudo em 0, como a FPGA); eles são contados e informados.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { Core, synth } from './load.mjs';

const IVERILOG_DIRS = ['', 'C:/iverilog/bin/', 'C:/Program Files/iverilog/bin/', 'C:/Program Files (x86)/iverilog/bin/'];
export function findIverilog() {
  for (const d of [process.env.IVERILOG_DIR ? process.env.IVERILOG_DIR + '/' : null, ...IVERILOG_DIRS].filter(x => x !== null)) {
    try { execFileSync(d + 'iverilog', ['-V'], { stdio: 'pipe' }); return { iverilog: d + 'iverilog', vvp: d + 'vvp' }; }
    catch (e) { if (e.status !== undefined && e.status !== null && e.code !== 'ENOENT') return { iverilog: d + 'iverilog', vvp: d + 'vvp' }; }
  }
  return null;
}

// Gerador pseudoaleatório determinístico
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
}
const big = (r, w) => { let v = 0n; for (let i = 0; i < w; i += 32) v |= BigInt(r()) << BigInt(i); return v & ((1n << BigInt(w)) - 1n); };

function wordsToBin(arr, off, nw, width) {
  let s = '';
  for (let i = width - 1; i >= 0; i--) s += (arr[off + (i >>> 5)] >>> (i & 31)) & 1;
  return s;
}

/**
 * opts: { name, files: {path: content}, top, cycles, full (ciclos com amostragem total),
 *         every (depois, amostra a cada N ciclos), stim(k, rnd, prev) -> {porta: BigInt|number}, defines }
 */
export async function compareWithIverilog(opts, tools) {
  const { name, files, top, cycles } = opts;
  const full = opts.full ?? cycles, every = opts.every ?? 1;
  const t0 = performance.now();
  const srcList = opts.sources || Object.keys(files).filter(f => /\.s?v$/i.test(f));
  const { json } = await synth(files, top, { defines: opts.defines || ['SIM'], sources: srcList });
  const tSynth = performance.now() - t0;
  const mod = json.modules[top];
  const ports = Object.entries(mod.ports).map(([n, p]) => ({ name: n, dir: p.direction, width: p.bits.length }));
  const ins = ports.filter(p => p.dir !== 'output' && p.name !== 'CLOCK_50');
  const outs = ports.filter(p => p.dir === 'output');
  const hasClk = ports.some(p => p.name === 'CLOCK_50');

  // ---- estímulos ----
  const r = rng(opts.seed || 12345);
  const stim = [];
  let prev = Object.fromEntries(ins.map(p => [p.name, 0n]));
  for (let k = 0; k < cycles; k++) {
    const ch = opts.stim ? opts.stim(k, r, prev, big) : {};
    const cur = { ...prev };
    for (const [n, v] of Object.entries(ch || {})) {
      const p = ins.find(q => q.name === n);
      if (p) cur[n] = BigInt(v) & ((1n << BigInt(p.width)) - 1n);
    }
    stim.push(cur); prev = cur;
  }
  const sampled = k => k < full || k % every === 0;

  // ---- nosso simulador ----
  const t1 = performance.now();
  const sim = Core.compile(json, { top });
  const tCompile = performance.now() - t1;
  const probe = sim.makeProbe(outs.map(p => sim.outputs[p.name]));
  const apply = k => { for (const p of ins) sim.setInput(p.name, p.width <= 32 ? Number(stim[k][p.name]) : stim[k][p.name]); };
  if (cycles) apply(0);
  sim.init();
  const ours = [];
  const fmt = () => { const o = probe.read(); return probe.layout.map(l => wordsToBin(o, l.off, l.words, l.width)).join(' '); };
  const t2 = performance.now();
  for (let k = 0; k < cycles; k++) {
    apply(k);
    sim.half(1);
    if (sampled(k)) ours.push(fmt());
    sim.half(0);
    if (sampled(k)) ours.push(fmt());
  }
  const tSim = performance.now() - t2;

  // ---- iverilog ----
  const dir = mkdtempSync(join(tmpdir(), 'de0cv-iv-'));
  try {
    // ivFiles: versão só para o iverilog (equivalente, ex.: portas desconectadas explícitas)
    for (const [p, c] of Object.entries(opts.ivFiles || files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), c); }
    const inW = ins.reduce((s, p) => s + p.width, 0);
    const stimLines = stim.map(s => {
      let v = 0n;
      for (const p of ins) v = (v << BigInt(p.width)) | s[p.name];
      return v.toString(16);
    });
    writeFileSync(join(dir, 'stim.hex'), stimLines.join('\n') + '\n');
    const cat = ins.map(p => p.name).join(', ');
    const init0 = cycles ? stim[0] : {};
    let tb = '`timescale 1ns/1ps\nmodule tb_compare;\n';
    if (hasClk) tb += '  reg CLOCK_50 = 0;\n';
    for (const p of ins) tb += `  reg [${p.width - 1}:0] ${p.name} = ${p.width}'h${(init0[p.name] || 0n).toString(16)};\n`;
    for (const p of outs) tb += `  wire [${p.width - 1}:0] ${p.name};\n`;
    tb += `  ${top} dut(${ports.map(p => `.${p.name}(${p.name})`).join(', ')});\n`;
    if (inW) tb += `  reg [${inW - 1}:0] stim [0:${cycles - 1}];\n`;
    tb += '  integer k, f;\n  initial begin\n';
    if (inW) tb += '    $readmemh("stim.hex", stim);\n';
    for (const s of opts.tbInit || []) tb += `    ${s}\n`; // valores iniciais que a FPGA dá (0) e o iverilog não
    tb += '    f = $fopen("out.txt", "w");\n    #3;\n';
    tb += `    for (k = 0; k < ${cycles}; k = k + 1) begin\n`;
    if (inW) tb += `      {${cat}} = stim[k];\n`;
    const disp = `if (k < ${full} || k % ${every} == 0) $fdisplay(f, "${outs.map(() => '%b').join(' ')}", ${outs.map(p => p.name).join(', ')});`;
    tb += `      #7 ${hasClk ? 'CLOCK_50 = 1;' : ''}\n      #5 ${disp}\n      #5 ${hasClk ? 'CLOCK_50 = 0;' : ''}\n      #1 ${disp}\n      #2;\n    end\n`;
    tb += '    $fclose(f);\n    $finish;\n  end\nendmodule\n';
    writeFileSync(join(dir, 'tb_compare.v'), tb);
    const srcs = srcList;
    const defs = (opts.defines || ['SIM']).map(d => '-D' + d);
    const t3 = performance.now();
    execFileSync(tools.iverilog, ['-g2012', ...defs, '-o', 'tb.vvp', '-s', 'tb_compare', 'tb_compare.v', ...srcs], { cwd: dir, stdio: 'pipe' });
    execFileSync(tools.vvp, ['-n', 'tb.vvp'], { cwd: dir, stdio: 'pipe', maxBuffer: 1 << 26 });
    const tIv = performance.now() - t3;
    const ref = readFileSync(join(dir, 'out.txt'), 'utf8').split(/\r?\n/).filter(Boolean);

    // ---- comparação ----
    let compared = 0, xbits = 0;
    const mism = [];
    if (ref.length !== ours.length) mism.push(`número de amostras diferente: iverilog ${ref.length}, simulador ${ours.length}`);
    const sampleK = [];
    for (let k = 0; k < cycles; k++) if (sampled(k)) sampleK.push(k, k);
    for (let i = 0; i < Math.min(ref.length, ours.length); i++) {
      const a = ref[i].split(' '), b = ours[i].split(' ');
      for (let j = 0; j < outs.length; j++) {
        const ra = a[j], rb = b[j];
        let bad = false;
        for (let c = 0; c < ra.length; c++) {
          const ch = ra[c];
          if (ch === 'x' || ch === 'z' || ch === 'X' || ch === 'Z') { xbits++; continue; }
          compared++;
          if (ch !== rb[c]) bad = true;
        }
        if (bad && mism.length < 12) mism.push(`ciclo ${sampleK[i]} (${i % 2 ? 'após descida' : 'após subida'}) ${outs[j].name}: iverilog ${ra} simulador ${rb}`);
        else if (bad) mism.length++;
      }
    }
    return {
      name, ok: mism.length === 0 && compared > 0, mismatches: mism, compared, xbits, samples: ours.length,
      times: { synth: tSynth, compile: tCompile, sim: tSim, iverilog: tIv }, stats: sim.stats, warnings: sim.warnings,
      mhz: cycles / tSim / 1000,
    };
  } finally {
    if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true }); else console.log('  arquivos mantidos em', dir);
  }
}

export { existsSync };
