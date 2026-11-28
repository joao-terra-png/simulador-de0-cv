// Exemplo simples: contador nos LEDs e no display HEX0..HEX3.
// SW[0] liga/desliga a contagem, KEY[0] zera (ativo em 0).
// Na placa real o contador muda ~3 vezes por segundo; no simulador, defina
// SIM para usar um divisor menor e ver os LEDs mudarem mais rápido.
module top (
  input  logic       CLOCK_50,
  input  logic [3:0] KEY,
  input  logic [9:0] SW,
  output logic [9:0] LEDR,
  output logic [6:0] HEX0, HEX1, HEX2, HEX3
);
`ifdef SIM
  localparam int DIV = 50_000;      // ~1000 passos/s a 50 MHz
`else
  localparam int DIV = 16_000_000;  // ~3 passos/s
`endif

  logic [23:0] div = '0;
  logic [15:0] cnt = '0;

  always_ff @(posedge CLOCK_50 or negedge KEY[0]) begin
    if (!KEY[0]) begin
      div <= '0;
      cnt <= '0;
    end else if (SW[0]) begin
      if (div == DIV - 1) begin
        div <= '0;
        cnt <= cnt + (SW[1] ? 16'd10 : 16'd1);
      end else
        div <= div + 1'b1;
    end
  end

  assign LEDR = cnt[9:0];

  function automatic logic [6:0] seg7(input logic [3:0] v);
    case (v)
      4'h0: seg7 = 7'b1000000; 4'h1: seg7 = 7'b1111001; 4'h2: seg7 = 7'b0100100; 4'h3: seg7 = 7'b0110000;
      4'h4: seg7 = 7'b0011001; 4'h5: seg7 = 7'b0010010; 4'h6: seg7 = 7'b0000010; 4'h7: seg7 = 7'b1111000;
      4'h8: seg7 = 7'b0000000; 4'h9: seg7 = 7'b0010000; 4'hA: seg7 = 7'b0001000; 4'hB: seg7 = 7'b0000011;
      4'hC: seg7 = 7'b1000110; 4'hD: seg7 = 7'b0100001; 4'hE: seg7 = 7'b0000110; default: seg7 = 7'b0001110;
    endcase
  endfunction

  assign HEX0 = seg7(cnt[3:0]);
  assign HEX1 = seg7(cnt[7:4]);
  assign HEX2 = seg7(cnt[11:8]);
  assign HEX3 = seg7(cnt[15:12]);
endmodule
