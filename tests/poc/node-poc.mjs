import { runYosys } from '@yowasp/yosys';
const src = `
module top(input CLOCK_50, input [3:0] KEY, input [9:0] SW, output reg [9:0] LEDR);
  reg [23:0] cnt = 0;
  reg [7:0] mem [0:15];
  initial $readmemh("dados.hex", mem);
  always @(posedge CLOCK_50) begin
    cnt <= cnt + 1;
    LEDR <= {cnt[23:22], mem[SW[3:0]]};
  end
endmodule`;
const t0 = performance.now();
let err = '';
try {
  const out = await runYosys(['-q', '-p', 'read_verilog -sv -DSIM top.sv; hierarchy -check -top top; proc; flatten; opt; memory -nomap; opt_clean; write_json out.json'],
    { 'top.sv': src, 'dados.hex': '0a\n0b\n0c\n0d\n' },
    { stderr: b => { if (b) err += new TextDecoder().decode(b); } });
  const json = JSON.parse(typeof out['out.json']==='string'?out['out.json']:new TextDecoder().decode(out['out.json']));
  console.log('ms', Math.round(performance.now() - t0));
  const m = json.modules.top;
  for (const [n, c] of Object.entries(m.cells)) console.log(n, c.type, JSON.stringify(c.parameters).slice(0, 300));
} catch (e) { console.log("ERR", e.stack, err); }
