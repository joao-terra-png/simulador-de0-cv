// 05 · Semáforo (máquina de estados)
// LEDR9..7 = vermelho, LEDR5 = amarelo, LEDR2..0 = verde. HEX0 mostra os segundos no estado.
// KEY0 reinicia (ativo em 0).
module top (
  input  logic       CLOCK_50,
  input  logic [3:0] KEY,
  input  logic [9:0] SW,
  output logic [9:0] LEDR,
  output logic [6:0] HEX0
);
`ifdef TESTE
  localparam int CICLOS_POR_SEGUNDO = 20;          // só para os testes automáticos
`else
  localparam int CICLOS_POR_SEGUNDO = 50_000_000;  // 1 s a 50 MHz
`endif

  typedef enum logic [1:0] { VERDE, AMARELO, VERMELHO } estado_t;
  estado_t estado = VERMELHO;

  wire reset = ~KEY[0];

  // Gerador de "tique" de 1 segundo
  logic [25:0] divisor = '0;
  logic tique;
  always_ff @(posedge CLOCK_50) begin
    tique <= 1'b0;
    if (reset) divisor <= '0;
    else if (divisor == CICLOS_POR_SEGUNDO - 1) begin
      divisor <= '0;
      tique <= 1'b1;
    end else divisor <= divisor + 1'b1;
  end

  // Máquina de estados: verde 5 s, amarelo 2 s, vermelho 5 s
  logic [3:0] segundos = '0;
  always_ff @(posedge CLOCK_50) begin
    if (reset) begin
      estado <= VERMELHO;
      segundos <= '0;
    end else if (tique) begin
      segundos <= segundos + 1'b1;
      unique case (estado)
        VERDE:    if (segundos == 4) begin estado <= AMARELO;  segundos <= '0; end
        AMARELO:  if (segundos == 1) begin estado <= VERMELHO; segundos <= '0; end
        VERMELHO: if (segundos == 4) begin estado <= VERDE;    segundos <= '0; end
        default:  estado <= VERMELHO;
      endcase
    end
  end

  assign LEDR[9:7] = {3{estado == VERMELHO}};
  assign LEDR[6]   = 1'b0;
  assign LEDR[5]   = estado == AMARELO;
  assign LEDR[4:3] = 2'b00;
  assign LEDR[2:0] = {3{estado == VERDE}};

  always_comb begin
    case (segundos)
      4'd0: HEX0 = 7'b1000000; 4'd1: HEX0 = 7'b1111001; 4'd2: HEX0 = 7'b0100100;
      4'd3: HEX0 = 7'b0110000; 4'd4: HEX0 = 7'b0011001; default: HEX0 = 7'b0111111;
    endcase
  end
endmodule
