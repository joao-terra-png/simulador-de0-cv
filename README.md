# Simulador DE0-CV

**Teste o seu lab de FPGA no navegador, sem esperar a síntese e a gravação da placa a cada mudança.**

👉 **Acesse: <https://joao-terra-png.github.io/simulador-de0-cv/>**

![A placa DE0-CV simulada, com o monitor VGA](docs/img/placa.png)

Simulador da placa **Terasic DE0-CV** feito para as disciplinas de Arquitetura e Organização de
Computadores (AOC) e Sistemas Digitais da UFSCar. Você abre a pasta do lab — arquivos `.sv`,
`.v`, `.hex`, `.asm` — e vê a placa funcionando: LEDs, displays de 7 segmentos, chaves,
botões e monitor VGA. Também dá para editar os arquivos e ver o circuito gerado.

## Por quê

No Quartus, cada teste na placa exige sintetizar, fazer o *place & route* e gravar a FPGA:
minutos para descobrir que um fio estava trocado. E nem sempre a placa está à mão. Aqui o
ciclo é de segundos — salvou o arquivo, a simulação já está rodando — e funciona em qualquer
computador (ou celular) com um navegador.

Tudo roda **no seu navegador**: não há servidor e **seus arquivos não saem do seu
computador**. A síntese é feita pelo [Yosys](https://yosyshq.net/yosys/), a mesma ferramenta
de código aberto usada em projetos profissionais.

## O que dá para fazer

- **Ver a placa funcionando**: LEDs, displays, chaves e botões (com mouse, toque ou teclado) e
  um monitor VGA 640x480.
- **Editar os arquivos** no próprio site (aba *Código*), com cores, números de linha e as
  linhas com erro marcadas. Clique numa mensagem de erro para ir direto à linha.
- **Ver o circuito** gerado a partir do Verilog (aba *Circuito*), com os fios coloridos pelo
  valor durante a simulação e a hierarquia navegável (clique num submódulo para entrar nele).
- **Acompanhar sinais internos** — inclusive os registradores do RISC-V — com valor atual e
  forma de onda dos últimos ciclos.
- **Montar o programa do RISC-V**: se a pasta tiver `riscv.asm`, o `riscv.hex` é gerado no
  próprio navegador.
- **Controlar o tempo**: rodar, pausar, avançar 1 ciclo, 1 quadro VGA ou N ciclos, e reiniciar.

| Código | Circuito |
|---|---|
| ![Editor de código](docs/img/codigo.png) | ![Circuito com valores ao vivo](docs/img/circuito.png) |

## Como usar

1. Abra o site (ou o arquivo `index.html` baixado deste repositório).
2. Clique em **Abrir pasta do lab** (ou arraste a pasta para a página). Sem lab à mão? Use
   **Abrir exemplo** ou comece do zero com **Novo projeto**.
3. O simulador escolhe o módulo **top** (padrão: `top`), ignora testbenches, sintetiza e
   começa a rodar. Erros aparecem em **Mensagens**, com o arquivo, a linha e uma dica do que
   trocar.
4. Mexa nas chaves e botões, edite os arquivos na aba **Código** (Ctrl+S salva e sintetiza de
   novo) e veja o circuito na aba **Circuito**.

**Onde ficam as suas edições?**

- No **Chrome** ou **Edge**, com *Abrir pasta do lab*, os arquivos são gravados direto na pasta
  do seu computador. A pasta também é observada: ao salvar no VS Code, a síntese roda sozinha.
- Nos outros casos (exemplos, Novo projeto, Firefox, celular), as edições ficam guardadas
  **neste navegador**. Use **Baixar .zip** na aba Código para levar os arquivos.

### A placa

As portas do módulo top são ligadas pelo **nome**, iguais ao `DE0_CV.qsf` dos labs. Portas que
não existirem no seu top simplesmente não aparecem.

| Porta | Na tela |
|---|---|
| `CLOCK_50` | clock de 50 MHz |
| `SW[9:0]` | chaves: clique ou teclas <kbd>0</kbd>–<kbd>9</kbd> |
| `KEY[3:0]` | botões **ativos em 0**: segure com o mouse/toque ou as teclas <kbd>Q</kbd> <kbd>W</kbd> <kbd>E</kbd> <kbd>R</kbd> (KEY3…KEY0); Shift+clique trava apertado |
| `LEDR[9:0]` | LEDs vermelhos (o brilho mostra quanto tempo ficaram acesos) |
| `HEX0`…`HEX5` | displays de 7 segmentos **ativos em 0**, ordem `gfedcba` |
| `VGA_R`, `VGA_G`, `VGA_B`, `VGA_HS`, `VGA_VS` | monitor VGA 640x480 |

O **monitor VGA** segue os sincronismos (a polaridade é detectada), amostra as cores na subida
do clock de pixel (`VGA_CLK`, `vga_clk`, `clk25`…) ou a 25 MHz, e mostra **Sem sinal** quando
não há sincronismo — como um monitor de verdade.

Atalhos: <kbd>Espaço</kbd> roda/pausa · <kbd>.</kbd> avança 1 ciclo · <kbd>F</kbd> avança 1 quadro VGA.

### Sinais e forma de onda

![Painel de sinais com forma de onda](docs/img/sinais.png)

Em **Sinais internos e forma de onda** (aba Placa), procure qualquer sinal do projeto — por
exemplo `cpu.PC` ou `cpu.state` — e também palavras de memórias, como `cpu.RegisterBank[10]`
(o registrador `a0`). Marque **Gravar forma de onda** para ver os últimos ciclos e passe o
mouse para ler os valores de cada ciclo.

### Labs do RISC-V

Se a pasta tiver `riscv.asm` e o código usar `$readmemh("riscv.hex", …)`, o simulador monta o
programa quando o `riscv.hex` não existe ou está mais velho que o `.asm`, usando as origens de
`.text` e `.data` do `riscv.ld` da pasta. Em **Programa (.asm)** você pode trocar de programa
(por exemplo `examples/snake.asm`) e baixar o `.hex` gerado. O montador é o do *Simulador VGA
RISC-V* da disciplina, validado byte a byte contra o montador do GNU.

## O que é simulado e o que não é

O simulador executa o **mesmo circuito que o Yosys sintetiza**, ciclo a ciclo: lógica
combinacional, registradores com reset e enable, memórias com `$readmemh`/`$readmemb`, vários
clocks — inclusive derivados, como `VGA_CLK <= ~VGA_CLK` ou `clk = contador[N]` — e bordas de
descida. Ele é comparado ciclo a ciclo com o Icarus Verilog em testes automáticos (exemplos,
circuitos de teste e o processador RISC-V do lab 10).

Não é simulado:

- **Tempos reais**: não há atrasos, *setup/hold* nem *glitches*. Se funciona aqui e falha na
  placa, desconfie de temporização.
- **IPs da Intel**: PLLs, `altsyncram`, `lpm_*` etc. só existem no Quartus. Coloque um modelo
  simples dentro de `` `ifdef SIM `` (o simulador define `SIM`), como um divisor de clock no
  lugar do PLL.
- **Valores X e Z**: registradores sem valor inicial começam em 0, como na FPGA.
- **50 MHz de verdade**: projetos pequenos chegam ao tempo real; um processador RISC-V com VGA
  roda a cerca de 10 MHz (~20% do tempo real). Use os botões de passo quando precisar.
- **Chamadas de simulação** como `$display`, `$finish` e `$writememh` são ignoradas (o
  Quartus também as ignora).

O SystemVerilog aceito é o do Yosys: `logic`, `always_ff`, `always_comb`, `enum`, `typedef`,
`struct packed`, `unique case` e `pacote::NOME` funcionam. Quando algo não é aceito, a
mensagem de erro diz o que trocar:

| Não aceito | Troque por |
|---|---|
| `import pacote::*;` | `pacote::NOME` |
| `return` dentro de `function` | atribuir ao nome da função |
| `struct` não empacotada, `string`, `class` | `struct packed`, ou deixe no testbench |
| `unique0 case` | `case` |

## Navegadores

Testado no Chrome e no Edge (também em tela de celular), que têm todos os recursos. Firefox e
Safari devem funcionar, mas sem gravar direto na pasta, e ainda não foram testados. Na
primeira vez o site baixa o Yosys (~25 MB), que depois fica no cache do navegador.

## Créditos

- Síntese: [Yosys](https://yosyshq.net/yosys/) (ISC) via [YoWASP](https://yowasp.org/).
- Desenho do circuito: [netlistsvg](https://github.com/nturley/netlistsvg) (MIT) e
  [ELK](https://www.eclipse.org/elk/) (EPL-2.0).
- Montador RV32I: *Simulador VGA RISC-V* da disciplina de AOC.
- Labs: [menotti/aoc](https://github.com/menotti/aoc).

Quer modificar o simulador ou rodar os testes? Veja [docs/DESENVOLVIMENTO.md](docs/DESENVOLVIMENTO.md).
