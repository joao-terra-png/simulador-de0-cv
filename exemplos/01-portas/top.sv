// 01 · Portas lógicas
// As chaves SW0 e SW1 são as entradas A e B; cada LED mostra uma porta lógica.
module top (
  input  logic [9:0] SW,
  output logic [9:0] LEDR
);
  logic a, b;
  assign a = SW[0];
  assign b = SW[1];

  assign LEDR[0] = a & b;       // E       (AND)
  assign LEDR[1] = a | b;       // OU      (OR)
  assign LEDR[2] = a ^ b;       // OU exclusivo (XOR)
  assign LEDR[3] = ~a;          // NÃO     (NOT)
  assign LEDR[4] = ~(a & b);    // NÃO-E   (NAND)

  assign LEDR[9:5] = '0;        // livres para os desafios
endmodule
