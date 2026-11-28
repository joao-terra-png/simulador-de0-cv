import { runYosys } from '@yowasp/yosys';
const dec = new TextDecoder();
async function yo(files, script) {
  let err = '';
  const t0 = performance.now();
  try {
    const out = await runYosys(['-q', '-p', script], files, { stderr: b => { if (b) err += dec.decode(b); }, stdout: b => { if (b) err += dec.decode(b); } });
    return { ok: true, ms: Math.round(performance.now() - t0), out, err };
  } catch (e) { return { ok: false, ms: Math.round(performance.now() - t0), err: err || String(e) }; }
}
const FLOW = top => `read_verilog -sv -DSIM ${top}; hierarchy -check -top top; proc; flatten; opt; memory -nomap; opt_clean; write_json out.json`;
const base = `module top(input CLOCK_50, output reg [9:0] LEDR); always @(posedge CLOCK_50) LEDR <= LEDR + 1; endmodule`;
console.log('frio', (await yo({ 'a.sv': base }, FLOW('a.sv'))).ms, 'ms');
console.log('quente', (await yo({ 'a.sv': base }, FLOW('a.sv'))).ms, 'ms');
// erro de sintaxe
const r = await yo({ 'src/cpu.sv': 'module top(input a, output b);\n assign b = a\nendmodule\n' }, FLOW('src/cpu.sv'));
console.log('ERRO SINTAXE:', JSON.stringify(r.err));
// readmemh com caminho em subpasta e relativo
const r2 = await yo({ 'rtl/top.sv': 'module top(input CLOCK_50, input [1:0] a, output [7:0] q); reg [7:0] m[0:3]; initial $readmemh("riscv.hex", m); assign q = m[a]; endmodule', 'riscv.hex': '11 22 33 44' }, FLOW('rtl/top.sv'));
console.log('readmemh raiz:', r2.ok, r2.ok ? (JSON.parse(r2.out['out.json']).modules.top.cells.m?.parameters.INIT || 'sem $mem (virou logica?)') : r2.err);
// SystemVerilog
const tests = {
  logic_alwaysff: 'module top(input logic CLOCK_50, output logic [3:0] q); always_ff @(posedge CLOCK_50) q <= q + 1; endmodule',
  always_comb_enum: 'module top(input logic [1:0] s, output logic [3:0] q); typedef enum logic [1:0] {A, B, C} st_t; st_t st; always_comb begin st = st_t\'(s); case (st) A: q = 1; B: q = 2; default: q = 3; endcase end endmodule',
  package_import: 'package p; localparam int W = 4; endpackage\nmodule top import p::*; (output logic [W-1:0] q); assign q = 0; endmodule',
  packed_struct: 'module top(input logic [7:0] x, output logic [3:0] q); typedef struct packed { logic [3:0] hi; logic [3:0] lo; } s_t; s_t s; assign s = x; assign q = s.hi; endmodule',
  interface: 'interface bus; logic a; endinterface\nmodule top(output logic q); bus b(); assign q = b.a; endmodule',
  unique_case: 'module top(input logic [1:0] s, output logic q); always_comb unique case (s) 2\'d0: q = 0; default: q = 1; endcase endmodule',
  for_int: 'module top(input logic [3:0] x, output logic [3:0] q); always_comb for (int i = 0; i < 4; i++) q[i] = x[3-i]; endmodule',
  inc_op: 'module top(input logic CLOCK_50, output logic [3:0] q); always_ff @(posedge CLOCK_50) q++; endmodule',
  function_auto: 'module top(input logic [3:0] x, output logic [3:0] q); function automatic logic [3:0] f(input logic [3:0] v); return v + 1; endfunction assign q = f(x); endmodule',
};
for (const [n, src] of Object.entries(tests)) {
  const rr = await yo({ 't.sv': src }, FLOW('t.sv'));
  console.log(n.padEnd(18), rr.ok ? 'OK' : 'FALHA: ' + rr.err.trim().split('\n').slice(-1)[0]);
}
