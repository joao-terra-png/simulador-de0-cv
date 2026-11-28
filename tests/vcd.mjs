// Leitor de VCD da aba Ondas: arquivos gerados pelo iverilog (com x/z, vetores e
// escopos), a gravação da simulação convertida e a formatação dos valores.
// Uso: node tests/vcd.mjs
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from './lib/load.mjs';
import { findIverilog } from './lib/compare.mjs';

const Vcd = new Function(readFileSync(join(ROOT, 'sim/vcd.js'), 'utf8') + '\nreturn DE0Vcd;')()();
let falhas = 0;
const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) falhas++; };
const at = (tr, path, t) => { const v = tr.vars.find(x => x.path === path); return v ? Vcd.valueAt(tr.sigs[v.sig], t) : 'ausente'; };

console.log('• formatação dos valores');
ok(Vcd.format('00101010', 8, 'hex') === '2A', 'hex');
ok(Vcd.format('11111110', 8, 'sdec') === '-2' && Vcd.format('11111110', 8, 'dec') === '254', 'decimal com e sem sinal');
ok(Vcd.format('0x01', 4, 'hex') === 'X' && Vcd.format('zzzz0001', 8, 'hex') === 'Z1', 'x e z em hex');
ok(Vcd.format('0100100001101001', 16, 'ascii') === '"Hi"', 'ASCII');
ok(Vcd.normVec('x1', 4) === 'xxx1' && Vcd.normVec('11', 4) === '0011' && Vcd.normVec('z', 3) === 'zzz', 'vetores curtos completados como no padrão VCD');
ok(Vcd.fmtTime(1240, 1e-9) === '1,24 µs' && Vcd.fmtTime(15, 1e-12) === '15 ps', 'tempo com unidade');

console.log('• VCD escrito à mão (aliases, $comment, reais, mesmo instante)');
{
  const tr = Vcd.parse(`$date hoje $end
$timescale 10 ps $end
$scope module tb $end
$var wire 1 ! clk $end
$var wire 4 " d [3:0] $end
$var reg 4 " d_alias $end
$var real 64 # r $end
$scope module u $end
$var wire 8 $ q[7:0] $end
$upscope $end
$upscope $end
$enddefinitions $end
$comment ignorar 1! $end
#0
$dumpvars
0!
bx "
r1.5 #
b0 $
$end
#5
1!
b101 "
b11111111 $
b0 $
#10
0!
bz "
r2.25 #`);
  ok(tr.unit === 1e-11, 'timescale 10 ps');
  ok(tr.vars.map(v => v.path).join(',') === 'tb.clk,tb.d,tb.d_alias,tb.r,tb.u.q', `escopos e nomes (${tr.vars.map(v => v.path).join(',')})`);
  ok(at(tr, 'tb.d', 0) === 'xxxx' && at(tr, 'tb.d', 5) === '0101' && at(tr, 'tb.d', 10) === 'zzzz', 'vetor com x, valor e z');
  ok(at(tr, 'tb.d_alias', 7) === '0101', 'dois $var com o mesmo identificador');
  ok(at(tr, 'tb.r', 12) === '2.25', 'sinal real');
  ok(at(tr, 'tb.u.q', 5) === '00000000' && tr.sigs[tr.vars[4].sig].t.length === 1, 'mudanças no mesmo instante: vale a última (e não cria transição falsa)');
  ok(tr.start === 0 && tr.end === 10, 'início e fim');
}

console.log('• VCD do iverilog');
const tools = findIverilog();
if (!tools) console.log('  (iverilog não encontrado: parte pulada)');
else {
  const dir = mkdtempSync(join(tmpdir(), 'de0cv-vcd-'));
  try {
    writeFileSync(join(dir, 'tb.v'), `\`timescale 1ns/1ps
module cnt #(parameter W = 6) (input clk, input rst, input oe, output reg [W-1:0] q, output [3:0] bus);
  assign bus = oe ? q[3:0] : 4'bz;
  always @(posedge clk) if (rst) q <= 0; else q <= q + 1;
endmodule
module tb;
  reg clk = 0, rst = 1, oe = 0;
  wire [5:0] q; wire [3:0] bus;
  cnt dut(.clk(clk), .rst(rst), .oe(oe), .q(q), .bus(bus));
  always #5 clk = ~clk;
  initial begin
    $dumpfile("out.vcd"); $dumpvars(0, tb);
    #12 rst = 0; #40 oe = 1; #200 $finish;
  end
endmodule
`);
    execFileSync(tools.iverilog, ['-o', 'tb.vvp', 'tb.v'], { cwd: dir, stdio: 'pipe' });
    execFileSync(tools.vvp, ['-n', 'tb.vvp'], { cwd: dir, stdio: 'pipe' });
    const tr = Vcd.parse(readFileSync(join(dir, 'out.vcd'), 'utf8'));
    ok(tr.unit === 1e-12, `timescale do arquivo (${tr.unit})`);
    const ns = 1000; // 1 ns em ps
    ok(tr.vars.some(v => v.path === 'tb.dut.q' && v.width === 6), 'tb.dut.q com 6 bits (parâmetro)');
    ok(at(tr, 'tb.q', 1 * ns) === 'xxxxxx', 'q começa em x');
    ok(at(tr, 'tb.bus', 30 * ns) === 'zzzz', 'bus em alta impedância com oe = 0');
    // reset até 12 ns; a partir da borda de 15 ns, q conta 1 por borda (a cada 10 ns)
    let bad = 0;
    for (let k = 0; k < 20; k++) {
      const t = (16 + 10 * k) * ns, exp = (k + 1) % 64;
      if (at(tr, 'tb.q', t) !== exp.toString(2).padStart(6, '0')) bad++;
    }
    ok(bad === 0, 'q conta de 1 em 1 a cada subida do clock');
    ok(at(tr, 'tb.bus', 60 * ns) === at(tr, 'tb.q', 60 * ns).slice(2), 'bus = q[3:0] com oe = 1');
    const clk = tr.sigs[tr.vars.find(v => v.path === 'tb.clk').sig];
    ok(clk.t.length >= 50 && Vcd.valueAt(clk, 5 * ns) === '1' && Vcd.valueAt(clk, 10 * ns) === '0', `clock com ${clk.t.length} transições`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

console.log('• gravação da simulação -> trace');
{
  // dois sinais: 'a' (8 bits) e 'w' (40 bits, duas palavras), stride 3
  const data = new Uint32Array([1, 5, 0, 1, 5, 0, 2, 0xFFFFFFFF, 0xFF, 3, 0xFFFFFFFF, 0xFF]);
  const tr = Vcd.fromSamples({ items: [{ name: 'u.a', width: 8, off: 0, words: 1 }, { name: 'w', width: 40, off: 1, words: 2 }, { name: 'CLOCK_50', width: 1, off: 0, words: 1 }], data, stride: 3, count: 4, firstCycle: 100 });
  const a = tr.sigs[0], w = tr.sigs[1];
  ok(a.t.join(',') === '2000,2040,2060' && a.v.join(',') === '00000001,00000010,00000011', 'só as mudanças viram transições (20 ns por ciclo)');
  ok(Vcd.format(Vcd.valueAt(w, 2045), 40, 'hex') === 'FFFFFFFFFF' && Vcd.format(Vcd.valueAt(w, 2000), 40, 'hex') === '0000000005', 'sinal de 40 bits');
  ok(tr.vars[0].scope === 'u' && tr.vars[0].name === 'a' && tr.start === 2000 && tr.end === 2080 && tr.cycle === 20, 'escopo, início, fim e período');
  const ck = tr.sigs[2];
  ok(Vcd.valueAt(ck, 2001) === '1' && Vcd.valueAt(ck, 2011) === '0' && ck.t.length === 8, 'CLOCK_50 desenhado como onda quadrada');
}

console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nVCD OK.');
process.exit(falhas ? 1 : 0);
