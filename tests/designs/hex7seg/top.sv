// Decodificador de 7 segmentos (ativo em 0, ordem gfedcba) em 6 displays.
module dec7(input [3:0] v, output reg [6:0] s);
  always @* case (v)
    4'h0: s = 7'b1000000; 4'h1: s = 7'b1111001; 4'h2: s = 7'b0100100; 4'h3: s = 7'b0110000;
    4'h4: s = 7'b0011001; 4'h5: s = 7'b0010010; 4'h6: s = 7'b0000010; 4'h7: s = 7'b1111000;
    4'h8: s = 7'b0000000; 4'h9: s = 7'b0010000; 4'hA: s = 7'b0001000; 4'hB: s = 7'b0000011;
    4'hC: s = 7'b1000110; 4'hD: s = 7'b0100001; 4'hE: s = 7'b0000110; 4'hF: s = 7'b0001110;
  endcase
endmodule

module top(input CLOCK_50, input [3:0] KEY, input [9:0] SW,
           output [6:0] HEX0, HEX1, HEX2, HEX3, HEX4, HEX5, output [9:0] LEDR);
  dec7 d0(SW[3:0], HEX0);
  dec7 d1(SW[7:4], HEX1);
  // soma registrada, mostrada em HEX2/HEX3
  reg [7:0] soma = 0;
  always @(posedge CLOCK_50) if (!KEY[3]) soma <= 0; else soma <= soma + SW[3:0];
  dec7 d2(soma[3:0], HEX2);
  dec7 d3(soma[7:4], HEX3);
  // casez com prioridade
  reg [3:0] prio;
  always @* casez (SW)
    10'b1?????????: prio = 4'd9;
    10'b01????????: prio = 4'd8;
    10'b001???????: prio = 4'd7;
    10'b0001??????: prio = 4'd6;
    10'b00001?????: prio = 4'd5;
    10'b?????1????: prio = 4'd4;
    10'b??????1???: prio = 4'd3;
    10'b???????1??: prio = 4'd2;
    10'b????????1?: prio = 4'd1;
    default:        prio = 4'd0;
  endcase
  dec7 d4(prio, HEX4);
  dec7 d5({2'b00, KEY[1:0]} ^ SW[9:6], HEX5);
  assign LEDR = {SW[0], SW[1], SW[2], SW[3], SW[4], SW[5], SW[6], SW[7], SW[8], SW[9]} ^ {10{~KEY[2]}};
endmodule
