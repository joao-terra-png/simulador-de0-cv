// Console do $display: compara as linhas do simulador com as do iverilog.
// Uso: node tests/console.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Core, synth } from './lib/load.mjs';
import { findIverilog } from './lib/compare.mjs';

let falhas = 0;
const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) falhas++; };

const SRC = `module top(input CLOCK_50, input [9:0] SW, output [7:0] LEDR);
  reg [7:0] c = 0;
  reg signed [7:0] s = -8'sd5;
  reg [31:0] grande = 32'hDEADBEEF;
  reg [63:0] largo = 64'h0123456789ABCDEF;
  reg [8*5-1:0] txt = "Oi!";
  always @(posedge CLOCK_50) begin
    c <= c + 1'b1;
    s <= s + 8'sd3;
    grande <= grande ^ (grande << 1);
    largo <= largo + 64'd12345678901;
    if (c < 20) $display("c=%d %0d %h %b|s=%d %0d|g=%h %0h|w=%d %h|%s|%%|%o", c, c, c, c[3:0], s, s, grande, grande, largo, largo, txt, c);
    if (c == 5) $write("sem quebra;");
    if (c == 6) $display(" fim %3d %5h|", c, c);
    if (SW[0] && c == 7) $display("SW0 ligada");
  end
  assign LEDR = c;
endmodule
`;
const CYCLES = 30;

console.log('• $display no console (comparado com o iverilog)');
const { json } = await synth({ 'top.sv': SRC }, 'top');
const sim = Core.compile(json, { top: 'top' });
sim.setInput('SW', 1);
sim.init();
sim.run(CYCLES);
const { lines } = sim.drainPrints();
const ours = lines.map(l => l.text).join('');
ok(lines.length === 23 && lines[0].cycle === 1, `${lines.length} impressões capturadas, a primeira no ciclo ${lines[0] && lines[0].cycle}`);

const tools = findIverilog();
if (!tools) { console.log('  (iverilog não encontrado: comparação pulada)'); }
else {
  const dir = mkdtempSync(join(tmpdir(), 'de0cv-print-'));
  try {
    writeFileSync(join(dir, 'top.sv'), SRC);
    writeFileSync(join(dir, 'tb.v'), `module tb; reg CLOCK_50 = 0; reg [9:0] SW = 1; wire [7:0] LEDR; top dut(.CLOCK_50(CLOCK_50), .SW(SW), .LEDR(LEDR));
      integer k; initial begin for (k = 0; k < ${CYCLES}; k = k + 1) begin #10 CLOCK_50 = 1; #10 CLOCK_50 = 0; end $finish; end endmodule\n`);
    execFileSync(tools.iverilog, ['-g2012', '-o', 'tb.vvp', '-s', 'tb', 'tb.v', 'top.sv'], { cwd: dir, stdio: 'pipe' });
    const ref = execFileSync(tools.vvp, ['-n', 'tb.vvp'], { cwd: dir, encoding: 'utf8' }).replace(/\r\n/g, '\n').replace(/^.*\$finish called.*\n?/m, '');
    const a = ref.split('\n'), b = ours.split('\n');
    const diff = a.findIndex((l, i) => l !== b[i]);
    ok(ref === ours, diff < 0 ? `saída idêntica (${a.length - 1} linhas)` : `primeira diferença na linha ${diff + 1}:\n      iverilog:  ${JSON.stringify(a[diff])}\n      simulador: ${JSON.stringify(b[diff])}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nConsole OK.');
process.exit(falhas ? 1 : 0);
