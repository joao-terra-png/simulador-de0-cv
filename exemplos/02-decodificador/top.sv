// 02 · Decodificador de 7 segmentos
// SW[3:0] aparece em hexadecimal no HEX0 e SW[7:4] no HEX1.
// Os segmentos da DE0-CV são ativos em 0, na ordem gfedcba (bit 6 = g ... bit 0 = a).
//
//      a
//    f   b
//      g
//    e   c
//      d
module top (
  input  logic [9:0] SW,
  output logic [9:0] LEDR,
  output logic [6:0] HEX0, HEX1
);
  assign LEDR = SW;

  always_comb begin
    case (SW[3:0])           //   gfedcba
      4'h0: HEX0 = 7'b1000000;
      4'h1: HEX0 = 7'b1111001;
      4'h2: HEX0 = 7'b0100100;
      4'h3: HEX0 = 7'b0110000;
      4'h4: HEX0 = 7'b0011001;
      4'h5: HEX0 = 7'b0010010;
      4'h6: HEX0 = 7'b0000010;
      4'h7: HEX0 = 7'b1111000;
      4'h8: HEX0 = 7'b0000000;
      4'h9: HEX0 = 7'b0010000;
      4'hA: HEX0 = 7'b0001000;
      4'hB: HEX0 = 7'b0000011;
      4'hC: HEX0 = 7'b1000110;
      4'hD: HEX0 = 7'b0100001;
      4'hE: HEX0 = 7'b0000110;
      default: HEX0 = 7'b0001110; // F
    endcase
  end

  // Desafio 1: mostre SW[7:4] no HEX1 (hoje ele fica apagado)
  assign HEX1 = 7'b1111111;
endmodule
