// Bateria de operadores, larguras, sinais, memórias e domínios de clock.
module top(
  input CLOCK_50,
  input [31:0] a, b,
  input [7:0] c, d,
  input [69:0] w,
  input [4:0] sel,
  output [31:0] y_add, y_sub, y_mul, y_mul16, y_udiv, y_umod, y_shl, y_shr, y_ashr, y_shl_big,
  output [7:0] y_sdiv, y_smod, y_ashr8, y_tbl, y_ram_a, y_ram_s, y_lat,
  output [15:0] y_smul, y_rom,
  output [11:0] y_cmp, y_red,
  output [3:0] y_psel,
  output [7:0] y_wsel,
  output [69:0] y_wadd, y_wshr, y_wmux,
  output [79:0] y_wmul,
  output [2:0] y_wcmp,
  output [17:0] y_cat,
  output [31:0] y_be,
  output [15:0] y_regs,
  output [7:0] y_neg, y_clkdiv,
  // larguras médias (33 a 48 bits), bits repetidos e invertidos
  output [39:0] y_m40add, y_m40sub, y_m40sshr,
  output [45:0] y_m46shr,
  output [32:0] y_j1,
  output [5:0] y_mcmp,
  output [31:0] y_rev, y_sext, y_mix,
  output [7:0] y_rev8,
  // registradores com habilitação (testam a avaliação com guarda)
  output [7:0] y_sdffe, y_sdffce, y_dffe_big,
  output [15:0] y_mq
);
  reg [7:0] r_sdffe = 0, r_sdffce = 0, r_big = 0;
  // reset tem prioridade sobre o enable ($sdffe)
  always @(posedge CLOCK_50) if (sel[2]) r_sdffe <= 0; else if (sel[3]) r_sdffe <= (a[7:0] * b[7:0]) ^ (c + d) ^ (a[15:8] - b[15:8]);
  // enable tem prioridade sobre o reset ($sdffce)
  always @(posedge CLOCK_50) if (sel[3]) begin if (sel[4]) r_sdffce <= 8'h5a; else r_sdffce <= (a[23:16] + c) ^ (b[23:16] - d) ^ (a[31:24] & b[31:24]); end
  // muita lógica só usada quando o enable está ligado
  always @(posedge CLOCK_50) if (c[0] & d[0]) r_big <= ((a[7:0] + b[7:0]) * c) ^ (a[15:8] >> sel[2:0]) ^ {d[3:0], c[7:4]} ^ (b[31:24] - a[31:24]);
  // leitura síncrona de memória com enable e reset
  reg [15:0] ram2 [0:15];
  reg [15:0] mq = 0;
  always @(posedge CLOCK_50) begin
    if (d[1]) ram2[c[3:0]] <= a[15:0] ^ b[31:16];
    if (sel[0]) mq <= 0; else if (sel[1]) mq <= ram2[a[3:0]];
  end
  assign y_sdffe = r_sdffe;
  assign y_sdffce = r_sdffce;
  assign y_dffe_big = r_big;
  assign y_mq = mq;
  function [31:0] flip32(input [31:0] x);
    integer k;
    for (k = 0; k < 32; k = k + 1) flip32[k] = x[31 - k];
  endfunction
  assign y_m40add = w[39:0] + {a, 8'h5};
  assign y_m40sub = w[39:0] - {b, c};
  assign y_m40sshr = $signed(w[39:0]) >>> sel;
  assign y_m46shr = w[45:0] >> sel;
  assign y_j1 = {1'b1, ~b} + {1'b0, a} + 33'b1;
  assign y_mcmp = {$signed(w[39:0]) < $signed({a, c}), w[39:0] > {b, d}, w[44:0] == {a, c, sel}, $signed(w[40:0]) >= -41'sd5, w[33:0] != {2'b0, a}, $signed({1'b0, a}) > $signed({b[31], b})};
  assign y_rev = flip32(a);
  assign y_sext = {{24{c[7]}}, c} ^ {{20{b[11]}}, b[11:0]};
  assign y_mix = {a[3], a[4], a[5], a[6], a[7], {9{d[0]}}, c[0], c[1], c[2], c[3], d, a[31:26]};
  assign y_rev8 = {d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7]};

  wire signed [7:0] cs = c, ds = d;
  assign y_add = a + b;
  assign y_sub = a - b;
  assign y_mul = a * b;
  assign y_mul16 = a[15:0] * b[15:0];
  assign y_udiv = a / b;
  assign y_umod = a % b;
  assign y_sdiv = cs / ds;
  assign y_smod = cs % ds;
  assign y_smul = cs * ds;
  assign y_shl = a << sel;
  assign y_shr = a >> sel;
  assign y_ashr = $signed(a) >>> sel;
  assign y_ashr8 = cs >>> sel[2:0];
  assign y_shl_big = a << b[5:0];
  assign y_cmp = {a < b, a <= b, a > b, a >= b, a == b, a != b, cs < ds, cs >= ds, $signed(c) > 8'sd3, cs == -8'sd1, a[3:0] == b[3:0], &c[1:0] == |d[1:0]};
  assign y_red = {&c, |c, ^a, ~^a, ~&d, ~|d, a && b, a || 1'b0, !c, ^w, &w[69:64], |w};
  assign y_psel = a[sel +: 4];
  assign y_wsel = w[sel * 2 +: 8];
  wire [7:0] tbl [0:15];
  genvar i;
  generate for (i = 0; i < 16; i = i + 1) begin : g
    assign tbl[i] = i * 13 + 7;
  end endgenerate
  assign y_tbl = tbl[c[3:0]];
  assign y_wadd = w + {a, b[5:0]};
  assign y_wshr = w >> sel;
  assign y_wmux = sel[0] ? w : {w[34:0], w[69:35]};
  assign y_wmul = w[39:0] * {a[7:0], b};
  assign y_wcmp = {w > {a, b[5:0]}, w == {6'd0, a, a}, w[69:40] < w[29:0]};
  assign y_cat = {c, {3{d[1:0]}}, sel[3:0]};
  assign y_neg = -c;

  // memórias: escrita síncrona, leitura assíncrona e síncrona, ROM com $readmemh
  reg [7:0] ram [0:63];
  reg [7:0] ram_q;
  always @(posedge CLOCK_50) begin
    if (sel[0]) ram[c[5:0]] <= d;
    ram_q <= ram[a[5:0]];
  end
  assign y_ram_a = ram[d[5:0]];
  assign y_ram_s = ram_q;
  reg [15:0] rom [0:15];
  initial $readmemh("rom.hex", rom);
  assign y_rom = rom[b[3:0]];

  // memória com escrita por byte
  reg [31:0] m32 [0:15];
  integer k;
  initial for (k = 0; k < 16; k = k + 1) m32[k] = 32'h01010101 * k;
  always @(posedge CLOCK_50) begin
    if (sel[1]) begin
      if (sel[2]) m32[a[3:0]][7:0] <= b[7:0];
      if (sel[3]) m32[a[3:0]][15:8] <= b[15:8];
      if (sel[4]) m32[a[3:0]][31:16] <= b[31:16];
    end
  end
  assign y_be = m32[c[3:0]];

  // latch (always @* incompleto)
  reg [7:0] lat;
  always @* if (sel[1]) lat = c;
  assign y_lat = lat;

  // registradores: reset síncrono, habilitação, reset assíncrono, borda de descida
  reg [3:0] r_sync = 0, r_async = 0, r_neg = 0, r_en = 0;
  always @(posedge CLOCK_50) if (sel[4]) r_sync <= 0; else r_sync <= r_sync + c[3:0];
  always @(posedge CLOCK_50 or posedge d[7]) if (d[7]) r_async <= 4'ha; else r_async <= r_async ^ a[3:0];
  always @(negedge CLOCK_50) r_neg <= r_neg + 1'b1 + sel[1:0];
  always @(posedge CLOCK_50) if (c[7]) r_en <= b[3:0];
  assign y_regs = {r_sync, r_async, r_neg, r_en};

  // clock derivado de contador e domínio derivado na descida
  reg [2:0] dv = 0;
  always @(posedge CLOCK_50) dv <= dv + 1'b1;
  reg [3:0] lento = 0, lento_n = 0;
  always @(posedge dv[1]) lento <= lento + a[1:0];
  always @(negedge dv[2]) lento_n <= lento_n + 1'b1;
  assign y_clkdiv = {lento, lento_n};
endmodule
