// Exemplo VGA 640x480 @ 60 Hz para a DE0-CV (4 bits por cor).
//   SW[1:0] escolhe o padrão: 0 = barras coloridas, 1 = xadrez,
//                             2 = degradê, 3 = quadrado que quica
//   KEY[0]  reinicia (ativo em 0)
//   LEDR    mostra o número do quadro; HEX0 mostra o padrão
module top (
  input  logic       CLOCK_50,
  input  logic [3:0] KEY,
  input  logic [9:0] SW,
  output logic [3:0] VGA_R, VGA_G, VGA_B,
  output logic       VGA_HS, VGA_VS,
  output logic [9:0] LEDR,
  output logic [6:0] HEX0
);
  // Clock de pixel de 25 MHz
  logic vga_clk = 1'b0;
  always_ff @(posedge CLOCK_50) vga_clk <= ~vga_clk;

  // Temporização 640x480: visível 640/480, pórtico 16/10, sincronismo 96/2, pórtico 48/33
  localparam int H_VIS = 640, H_FP = 16, H_SYNC = 96, H_TOT = 800;
  localparam int V_VIS = 480, V_FP = 10, V_SYNC = 2,  V_TOT = 525;

  logic [9:0] h = '0, v = '0;
  logic [9:0] quadro = '0;
  wire reset = ~KEY[0];

  always_ff @(posedge vga_clk or posedge reset) begin
    if (reset) begin
      h <= '0; v <= '0; quadro <= '0;
    end else if (h == H_TOT - 1) begin
      h <= '0;
      if (v == V_TOT - 1) begin v <= '0; quadro <= quadro + 1'b1; end
      else v <= v + 1'b1;
    end else h <= h + 1'b1;
  end

  // Quadrado que quica (atualizado uma vez por quadro)
  logic [9:0] qx = 10'd100, qy = 10'd80;
  logic dx = 1'b1, dy = 1'b1;
  always_ff @(posedge vga_clk) begin
    if (h == 0 && v == V_VIS) begin
      qx <= dx ? qx + 10'd4 : qx - 10'd4;
      qy <= dy ? qy + 10'd3 : qy - 10'd3;
      if (dx && qx >= H_VIS - 64 - 4) dx <= 1'b0;
      if (!dx && qx <= 4) dx <= 1'b1;
      if (dy && qy >= V_VIS - 64 - 3) dy <= 1'b0;
      if (!dy && qy <= 3) dy <= 1'b1;
    end
  end

  wire visivel = (h < H_VIS) && (v < V_VIS);

  // 8 barras de 80 pixels: preto, azul, verde, ciano, vermelho, magenta, amarelo, branco
  logic [2:0] barra;
  always_comb begin
    if      (h < 80)  barra = 3'd0;
    else if (h < 160) barra = 3'd1;
    else if (h < 240) barra = 3'd2;
    else if (h < 320) barra = 3'd3;
    else if (h < 400) barra = 3'd4;
    else if (h < 480) barra = 3'd5;
    else if (h < 560) barra = 3'd6;
    else              barra = 3'd7;
  end

  logic [11:0] cor;
  always_comb begin
    unique case (SW[1:0])
      2'd0: cor = {{4{barra[2]}}, {4{barra[1]}}, {4{barra[0]}}};
      2'd1: cor = (h[5] ^ v[5]) ? 12'hFFF : 12'h024;
      2'd2: cor = {h[9:6], v[8:5], 4'(h[9:6] + v[8:5])};
      default: cor = (h >= qx && h < qx + 64 && v >= qy && v < qy + 64) ? 12'hFC0 : 12'h112;
    endcase
  end

  // Saídas registradas (todas com o mesmo atraso de 1 pixel)
  always_ff @(posedge vga_clk) begin
    VGA_HS <= ~((h >= H_VIS + H_FP) && (h < H_VIS + H_FP + H_SYNC));
    VGA_VS <= ~((v >= V_VIS + V_FP) && (v < V_VIS + V_FP + V_SYNC));
    {VGA_R, VGA_G, VGA_B} <= visivel ? cor : 12'h000;
  end

  assign LEDR = quadro;

  always_comb begin
    unique case (SW[1:0])
      2'd0: HEX0 = 7'b1000000;
      2'd1: HEX0 = 7'b1111001;
      2'd2: HEX0 = 7'b0100100;
      default: HEX0 = 7'b0110000;
    endcase
  end
endmodule
