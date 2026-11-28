// Testes do monitor VGA: simula designs e compara a imagem decodificada com a
// imagem esperada, pixel a pixel. Uso: node tests/vga.mjs
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Core, Vga, synth, ROOT } from './lib/load.mjs';

let falhas = 0;
const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) falhas++; };

async function monitor(src, { sw = 0, cycles = 2 * 840000 + 2000, inputs = {} } = {}) {
  const { json } = await synth({ 'top.sv': src }, 'top');
  const sim = Core.compile(json, { top: 'top' });
  if (sim.inputs.KEY) sim.setInput('KEY', 0xF);
  if (sim.inputs.SW) sim.setInput('SW', sw);
  for (const [k, v] of Object.entries(inputs)) sim.setInput(k, v);
  sim.init();
  const o = sim.outputs;
  const pclk = Vga.findPixelClock(o, sim.signals);
  const widths = ['VGA_R', 'VGA_G', 'VGA_B'].map(n => (o[n] ? o[n].length : 0));
  const smp = sim.makeSampler([o.VGA_R, o.VGA_G, o.VGA_B, o.VGA_HS, o.VGA_VS], pclk && pclk.bits, Vga.pack);
  const dec = Vga.createDecoder(widths);
  const buf = new Uint32Array(4096);
  const t0 = performance.now();
  for (let done = 0; done < cycles; done += 4096) dec.push(buf, smp.sample(Math.min(4096, cycles - done), buf));
  const mhz = cycles / (performance.now() - t0) / 1000;
  return { dec, info: dec.info(), mode: smp.mode, pclk: pclk && pclk.name, mhz };
}

function compare(fb, expect, label) {
  let bad = 0, first = null;
  for (let y = 0; y < 480; y++) for (let x = 0; x < 640; x++) {
    const [r, g, b] = expect(x, y), o = (y * 640 + x) * 4;
    if (fb[o] !== r || fb[o + 1] !== g || fb[o + 2] !== b) { if (!bad) first = `(${x},${y}) esperado ${r},${g},${b} obtido ${fb[o]},${fb[o + 1]},${fb[o + 2]}`; bad++; }
  }
  ok(bad === 0, `${label}: ${bad === 0 ? 'todos os 307.200 pixels corretos' : `${bad} pixels errados, ex. ${first}`}`);
}

const ex = readFileSync(join(ROOT, 'exemplos/06-vga/top.sv'), 'utf8');
const c4 = v => v * 17;

console.log('• exemplo VGA (exemplos/06-vga), clock de pixel vga_clk');
{
  const r = await monitor(ex, { sw: 0 });
  ok(r.mode === 'edge' && r.pclk === 'vga_clk', `amostra na subida de ${r.pclk} (modo ${r.mode})`);
  ok(r.info.signal && r.info.standard, `sinal 640x480: total ${r.info.hTotal}x${r.info.vTotal}, ${r.info.hz.toFixed(2)} Hz`);
  ok(r.info.hsPol === 'negativa' && r.info.vsPol === 'negativa', `polaridade detectada: HS ${r.info.hsPol}, VS ${r.info.vsPol}`);
  ok(r.info.hsWidth === 96 && r.info.vsLines === 2, `largura dos pulsos: HS ${r.info.hsWidth} pixels, VS ${r.info.vsLines} linhas`);
  compare(r.dec.fb, x => { const b = Math.floor(x / 80); return [b & 4 ? 255 : 0, b & 2 ? 255 : 0, b & 1 ? 255 : 0]; }, 'barras (SW=0)');
  console.log(`    (simulação + monitor: ${r.mhz.toFixed(2)} MHz no Node)`);
}
{
  const r = await monitor(ex, { sw: 1 });
  compare(r.dec.fb, (x, y) => ((x >> 5) & 1) ^ ((y >> 5) & 1) ? [255, 255, 255] : [0, c4(2), c4(4)], 'xadrez (SW=1)');
}
{
  const r = await monitor(ex, { sw: 2 });
  compare(r.dec.fb, (x, y) => [c4(x >> 6), c4((y >> 5) & 15), c4(((x >> 6) + ((y >> 5) & 15)) & 15)], 'degradê (SW=2)');
}

console.log('• polaridade positiva (HS/VS ativos em 1)');
{
  const pos = ex.replace('VGA_HS <= ~(', 'VGA_HS <= (').replace('VGA_VS <= ~(', 'VGA_VS <= (');
  const r = await monitor(pos, { sw: 0 });
  ok(r.info.hsPol === 'positiva' && r.info.vsPol === 'positiva', `polaridade detectada: HS ${r.info.hsPol}, VS ${r.info.vsPol}`);
  compare(r.dec.fb, x => { const b = Math.floor(x / 80); return [b & 4 ? 255 : 0, b & 2 ? 255 : 0, b & 1 ? 255 : 0]; }, 'barras com polaridade positiva');
}

console.log('• sem clock de pixel (habilitação a cada 2 ciclos, amostragem a 25 MHz)');
{
  const src = `module top(input CLOCK_50, input [3:0] KEY, output reg [3:0] VGA_R, VGA_G, VGA_B, output reg VGA_HS, VGA_VS);
  reg en = 0; reg [9:0] h = 0, v = 0;
  always @(posedge CLOCK_50) begin
    en <= ~en;
    if (en) begin
      if (h == 799) begin h <= 0; v <= (v == 524) ? 10'd0 : v + 1'b1; end else h <= h + 1'b1;
      VGA_HS <= ~(h >= 656 && h < 752);
      VGA_VS <= ~(v >= 490 && v < 492);
      if (h < 640 && v < 480) begin VGA_R <= h[3:0]; VGA_G <= v[3:0]; VGA_B <= h[9:6]; end
      else {VGA_R, VGA_G, VGA_B} <= 0;
    end
  end
endmodule`;
  const r = await monitor(src);
  ok(r.mode === 'clk2', `modo de amostragem: ${r.mode} (25 MHz)`);
  ok(r.info.signal && r.info.standard, `sinal 640x480: total ${r.info.hTotal}x${r.info.vTotal}`);
  compare(r.dec.fb, (x, y) => [c4(x & 15), c4(y & 15), c4(x >> 6)], 'padrão com h e v');
}

console.log('• sem sinal / fora do padrão');
{
  const r = await monitor(`module top(input CLOCK_50, output [3:0] VGA_R, VGA_G, VGA_B, output VGA_HS, VGA_VS);
  assign VGA_R = 4'hF; assign VGA_G = 0; assign VGA_B = 0; assign VGA_HS = 1; assign VGA_VS = 1; endmodule`, { cycles: 200000 });
  ok(!r.info.signal, 'HS e VS parados -> "sem sinal"');
  let sum = 0; for (let i = 0; i < r.dec.fb.length; i += 4) sum += r.dec.fb[i];
  ok(sum === 0, 'tela preta sem sinal');
}
{
  const src = ex.replace('H_TOT = 800', 'H_TOT = 1000').replace('V_TOT = 525', 'V_TOT = 600');
  const r = await monitor(src, { cycles: 2 * 1000 * 600 * 2 + 5000 });
  ok(r.info.signal && !r.info.standard && r.info.hTotal === 1000 && r.info.vTotal === 600, `temporização fora do padrão detectada: ${r.info.hTotal}x${r.info.vTotal}`);
}
{
  const src = ex.replace("logic vga_clk = 1'b0;", "logic vga_clk = 1'b0; logic parar = 1'b1;").replace('always_ff @(posedge CLOCK_50) vga_clk <= ~vga_clk;', 'always_ff @(posedge CLOCK_50) vga_clk <= parar ? 1\'b0 : ~vga_clk;');
  const r = await monitor(src, { cycles: 100000 });
  ok(!r.info.signal && r.dec.info().samples === 0, 'clock de pixel parado -> nenhuma amostra, "sem sinal"');
}

console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nMonitor VGA OK.');
process.exit(falhas ? 1 : 0);
