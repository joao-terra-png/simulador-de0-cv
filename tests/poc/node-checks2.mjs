import { runYosys } from '@yowasp/yosys';
const dec = new TextDecoder();
const strip = s => s.replace(/\x1b\[[0-9;]*m/g, '');
async function yo(files, script) {
  let err = '';
  try { const out = await runYosys(['-q', '-p', script], files, { stderr: b => { if (b) err += dec.decode(b); }, stdout: b => { if (b) err += dec.decode(b); } }); return { ok: true, out, err: strip(err) }; }
  catch (e) { return { ok: false, err: strip(err) || String(e) }; }
}
const FLOW = f => `read_verilog -sv -DSIM ${f}; hierarchy -check -top top; proc; flatten; opt; memory -nomap; opt_clean; write_json out.json`;
let r = await yo({ src: { 'cpu.sv': 'module top(input a, output b);\n assign b = a\nendmodule\n' } }, FLOW('src/cpu.sv'));
console.log('SINTAXE:', JSON.stringify(r.err));
r = await yo({ src: { 'cpu.sv': 'module top(input a, output b);\n assign b = c;\nendmodule\n' } }, FLOW('src/cpu.sv'));
console.log('NAO DECLARADO:', JSON.stringify(r.err));
r = await yo({ 'top.sv': 'module top(input a, output b);\n sub u(.x(a), .y(b));\nendmodule\n' }, FLOW('top.sv'));
console.log('MODULO FALTANDO:', JSON.stringify(r.err));
r = await yo({ rtl: { 'top.sv': 'module top(input CLOCK_50, input [1:0] a, output [7:0] q); reg [7:0] m[0:3]; initial $readmemh("riscv.hex", m); assign q = m[a]; endmodule' }, 'riscv.hex': '11 22 33 44' }, FLOW('rtl/top.sv'));
console.log('readmemh (hex na raiz, sv em rtl/):', r.ok, r.ok ? Object.values(JSON.parse(r.out['out.json']).modules.top.cells).map(c => c.type + ' ' + (c.parameters.INIT || '')).join(' | ') : r.err);
r = await yo({ 'top.sv': 'module top(input CLOCK_50, input [1:0] a, output [7:0] q); reg [7:0] m[0:3]; initial $readmemh("nao_existe.hex", m); assign q = m[a]; endmodule' }, FLOW('top.sv'));
console.log('readmemh arquivo faltando:', r.ok, JSON.stringify(r.err));
for (const [n, src] of Object.entries({
  package_import: 'package p; localparam int W = 4; endpackage\nmodule top import p::*; (output logic [W-1:0] q); assign q = 0; endmodule',
  package_scope: 'package p; localparam int W = 4; endpackage\nmodule top(output logic [p::W-1:0] q); assign q = 0; endmodule',
  package_import_body: 'package p; localparam int W = 4; endpackage\nmodule top(output logic [3:0] q); import p::*; assign q = W; endmodule',
  function_return: 'module top(input logic [3:0] x, output logic [3:0] q); function automatic logic [3:0] f(input logic [3:0] v); return v + 1; endfunction assign q = f(x); endmodule',
  function_classic: 'module top(input logic [3:0] x, output logic [3:0] q); function [3:0] f; input [3:0] v; f = v + 1; endfunction assign q = f(x); endmodule',
})) { const rr = await yo({ 't.sv': src }, FLOW('t.sv')); console.log(n.padEnd(20), rr.ok ? 'OK' : 'FALHA: ' + JSON.stringify(rr.err)); }
