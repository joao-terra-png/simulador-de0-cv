// Gerador VGA 640x480 @ 60 Hz com VGA_CLK <= ~VGA_CLK (25 MHz) como clock
// derivado, contadores h/v, sincronismos ativos em 0 e um padrão de cores.
module top(input CLOCK_50, input [3:0] KEY, input [9:0] SW,
           output reg [3:0] VGA_R, VGA_G, VGA_B, output reg VGA_HS, VGA_VS, output [9:0] LEDR);
  reg VGA_CLK = 0;
  always @(posedge CLOCK_50) VGA_CLK <= ~VGA_CLK;

  reg [9:0] h = 0, v = 0;
  reg [5:0] quadro = 0;
  always @(posedge VGA_CLK or negedge KEY[0]) begin
    if (!KEY[0]) begin h <= 0; v <= 0; quadro <= 0; end
    else if (h == 799) begin
      h <= 0;
      if (v == 524) begin v <= 0; quadro <= quadro + 1'b1; end
      else v <= v + 1'b1;
    end else h <= h + 1'b1;
  end

  wire visivel = (h < 640) && (v < 480);
  wire [3:0] barra = h[9:6];
  always @(posedge VGA_CLK) begin
    VGA_HS <= ~((h >= 656) && (h < 752));
    VGA_VS <= ~((v >= 490) && (v < 492));
    if (!visivel) {VGA_R, VGA_G, VGA_B} <= 12'h000;
    else if (SW[0]) {VGA_R, VGA_G, VGA_B} <= {h[7:4] ^ v[7:4], v[5:2], h[5:2] + quadro[3:0]};
    else begin
      VGA_R <= barra[0] ? 4'hF : 4'h0;
      VGA_G <= barra[1] ? 4'hF : 4'h0;
      VGA_B <= barra[2] ? 4'hF : 4'h0;
    end
  end
  assign LEDR = {quadro, 4'b0000};
endmodule
