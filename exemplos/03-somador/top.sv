// 03 · Somador de 4 bits
// A = SW[3:0] (HEX5), B = SW[7:4] (HEX4), S = A + B (HEX1 e HEX0, em hexadecimal).
// O vai-um aparece no LEDR4.

// Decodificador de 7 segmentos (o mesmo do exemplo 02), agora como módulo
module hex7seg (
  input  logic [3:0] valor,
  output logic [6:0] segmentos   // ativos em 0, ordem gfedcba
);
  always_comb begin
    case (valor)
      4'h0: segmentos = 7'b1000000;  4'h1: segmentos = 7'b1111001;
      4'h2: segmentos = 7'b0100100;  4'h3: segmentos = 7'b0110000;
      4'h4: segmentos = 7'b0011001;  4'h5: segmentos = 7'b0010010;
      4'h6: segmentos = 7'b0000010;  4'h7: segmentos = 7'b1111000;
      4'h8: segmentos = 7'b0000000;  4'h9: segmentos = 7'b0010000;
      4'hA: segmentos = 7'b0001000;  4'hB: segmentos = 7'b0000011;
      4'hC: segmentos = 7'b1000110;  4'hD: segmentos = 7'b0100001;
      4'hE: segmentos = 7'b0000110;  default: segmentos = 7'b0001110;
    endcase
  end
endmodule

module top (
  input  logic [9:0] SW,
  output logic [9:0] LEDR,
  output logic [6:0] HEX0, HEX1, HEX2, HEX3, HEX4, HEX5
);
  logic [3:0] a, b;
  logic [4:0] soma;       // 5 bits: cabe o vai-um

  assign a = SW[3:0];
  assign b = SW[7:4];
  assign soma = a + b;

  assign LEDR = {5'b0, soma};

  hex7seg mostra_a (.valor(a),               .segmentos(HEX5));
  hex7seg mostra_b (.valor(b),               .segmentos(HEX4));
  hex7seg soma_alta(.valor({3'b000, soma[4]}), .segmentos(HEX1));
  hex7seg soma_baixa(.valor(soma[3:0]),      .segmentos(HEX0));

  assign HEX3 = 7'b1111111;  // apagado
  assign HEX2 = 7'b0110111;  // "="
endmodule
