// Contador com divisor de clock por registrador (clock derivado), reset
// assíncrono em KEY[0], habilitação em SW[0] e direção em SW[1].
module top(input CLOCK_50, input [3:0] KEY, input [9:0] SW, output [9:0] LEDR, output [6:0] HEX0, output [6:0] HEX1);
  reg [3:0] div = 0;
  always @(posedge CLOCK_50) div <= div + 1'b1;
  wire clk_lento = div[2];                 // clk = counter[N]
  reg [9:0] cnt = 0;
  always @(posedge clk_lento or negedge KEY[0])
    if (!KEY[0]) cnt <= 0;
    else if (SW[0]) cnt <= SW[1] ? cnt - 1'b1 : cnt + 1'b1;
  reg [7:0] rapido = 8'h80;
  always @(negedge CLOCK_50)               // domínio na borda de descida
    if (KEY[1]) rapido <= {rapido[0], rapido[7:1]};
  assign LEDR = KEY[2] ? cnt : {2'b00, rapido};
  reg [6:0] h0, h1;
  always @* begin
    case (cnt[3:0])
      4'h0: h0 = 7'h40; 4'h1: h0 = 7'h79; 4'h2: h0 = 7'h24; 4'h3: h0 = 7'h30;
      4'h4: h0 = 7'h19; 4'h5: h0 = 7'h12; 4'h6: h0 = 7'h02; 4'h7: h0 = 7'h78;
      4'h8: h0 = 7'h00; 4'h9: h0 = 7'h10; 4'hA: h0 = 7'h08; 4'hB: h0 = 7'h03;
      4'hC: h0 = 7'h46; 4'hD: h0 = 7'h21; 4'hE: h0 = 7'h06; default: h0 = 7'h0E;
    endcase
    h1 = ~{3'b000, cnt[7:4]};
  end
  assign HEX0 = h0;
  assign HEX1 = h1;
endmodule
