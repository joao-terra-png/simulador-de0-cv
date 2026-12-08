# Simulador DE0-CV

[![Testes](https://github.com/joao-terra-png/simulador-de0-cv/actions/workflows/testes.yml/badge.svg)](https://github.com/joao-terra-png/simulador-de0-cv/actions/workflows/testes.yml)
[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue.svg)](LICENSE)

**Teste o seu lab de FPGA no navegador, sem esperar a síntese e a gravação da placa a cada mudança.**

👉 **Acesse: <https://joao-terra-png.github.io/simulador-de0-cv/>**

![A placa DE0-CV simulada, com o monitor VGA](docs/img/placa.png)

Simulador da placa **Terasic DE0-CV** feito para as disciplinas de Arquitetura e Organização de
Computadores (AOC) e Sistemas Digitais da UFSCar. Você abre a pasta do lab — arquivos `.sv`,
`.v`, `.hex`, `.asm` — e vê a placa funcionando: LEDs, displays de 7 segmentos, chaves,
botões e monitor VGA. Também dá para editar os arquivos e ver o circuito gerado.

> [!NOTE]
> **Feito com IA.** O código deste projeto foi escrito com a ajuda de inteligência artificial
> ([Claude Code](https://claude.com/claude-code), da Anthropic), com revisão e testes humanos. O
> simulador é comparado ciclo a ciclo com o Icarus Verilog em testes automáticos, mas pode ter
> erros: na dúvida, confira na placa ou no Quartus e
> [abra uma issue](https://github.com/joao-terra-png/simulador-de0-cv/issues).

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
- **Ver as formas de onda** na aba *Ondas*, um visualizador no estilo do Surfer/GTKWave: zoom,
  cursor e marcador (com a diferença de tempo), pulo para a próxima transição e valores em
  hex, decimal, binário ou ASCII. Ele também **abre arquivos .vcd**, como os gerados por um
  testbench no iverilog (com X e Z), e a gravação pode ser baixada em VCD.
- **Ver o processador RISC-V por dentro**: registradores com os nomes da ABI (`a0`, `sp`…) e
  as instruções em volta do PC, desmontadas.
- **Montar o programa do RISC-V**: se a pasta tiver `riscv.asm`, o `riscv.hex` é gerado no
  próprio navegador.
- **Ler o `$display`**: mensagens de `$display`/`$write` aparecem no **Console**, com o ciclo
  em que foram impressas.
- **Estimar os recursos da FPGA**: registradores, lógica, blocos de memória M10K, pinos e DSPs
  que o circuito usaria na Cyclone V da placa.
- **Controlar o tempo**: rodar, pausar, avançar 1 ciclo, 1 quadro VGA ou N ciclos, e reiniciar.
- **Compartilhar o projeto por link**: os arquivos vão dentro do próprio link (nada é enviado a
  um servidor). Bom para mandar um exemplo para um colega ou tirar uma dúvida com o professor.
- **Usar sem internet**: depois da primeira visita ao site, ele funciona offline e pode ser
  instalado como aplicativo.

| Código | Circuito |
|---|---|
| ![Editor de código](docs/img/codigo.png) | ![Circuito com valores ao vivo](docs/img/circuito.png) |

## Como usar

1. Abra o site (ou o arquivo `index.html` baixado deste repositório). Na primeira visita, o
   **Guia** mostra cada parte da tela em poucos passos (dá para rever pelo botão *Guia*).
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

### Exemplos

Os exemplos vêm em ordem de dificuldade e cada um tem um **enunciado** com o que observar e
um desafio para modificar:

| Exemplo | Assunto |
|---|---|
| 01 · Portas lógicas | `assign`, chaves e LEDs |
| 02 · Decodificador de 7 segmentos | `case` e displays ativos em 0 |
| 03 · Somador | módulos e instâncias |
| 04 · Contador | `always_ff`, divisor de clock, reset |
| 05 · Semáforo | máquina de estados com `enum` |
| 06 · VGA | sincronismos e desenho no monitor |

### Sinais e forma de onda

![Painel de sinais com forma de onda](docs/img/sinais.png)

Em **Sinais internos e forma de onda** (aba Placa), procure qualquer sinal do projeto — por
exemplo `cpu.PC` ou `cpu.state` — e também palavras de memórias, como `cpu.RegisterBank[10]`
(o registrador `a0`). Marque **Gravar forma de onda** para ver os últimos ciclos e passe o
mouse para ler os valores de cada ciclo. **Baixar VCD** salva a forma de onda gravada para
abrir no [GTKWave](https://gtkwave.sourceforge.net/) ou no Surfer.

### Formas de onda (aba Ondas)

![Visualizador de formas de onda](docs/img/ondas.png)

Ao abrir a aba **Ondas**, a gravação da simulação é ligada e os sinais escolhidos (os mesmos do
painel *Sinais internos*) aparecem ciclo a ciclo — até 65.536 ciclos. Procure e adicione sinais
na lista à esquerda, arraste os nomes para reordenar e troque o formato de cada um.

| Ação | Como |
|---|---|
| Cursor / marcador | clique / <kbd>Shift</kbd>+clique (a diferença de tempo aparece em cima) |
| Zoom | <kbd>Ctrl</kbd>+roda do mouse, <kbd>+</kbd>/<kbd>−</kbd> ou os botões; **Ajustar** mostra tudo |
| Mover no tempo | arrastar o gráfico ou <kbd>Shift</kbd>+roda |
| Próxima/anterior transição do sinal selecionado | <kbd>→</kbd>/<kbd>←</kbd> (com o gráfico em foco) |
| Abrir um .vcd | **Abrir VCD…** ou arraste o arquivo para a aba |

Para ver um testbench seu, adicione `$dumpfile("tb.vcd"); $dumpvars(0, tb);` no `initial` do
testbench, rode no iverilog e abra o `tb.vcd` aqui.

### Circuito e recursos

Na aba **Circuito**, os fios são coloridos pelo valor atual (1 em verde, 0 em azul,
barramentos em roxo) — inclusive os fios internos sem nome. Passe o mouse num fio para ler o
valor. O painel **Recursos na FPGA** estima quanto da Cyclone V (5CEBA4F23C7) o projeto
ocuparia; a lógica é contada em portas de 2 entradas, então o número de LUTs do Quartus será
menor, mas registradores, memória, pinos e DSPs devem bater.

### Labs do RISC-V

Se a pasta tiver `riscv.asm` e o código usar `$readmemh("riscv.hex", …)`, o simulador monta o
programa quando o `riscv.hex` não existe ou está mais velho que o `.asm`, usando as origens de
`.text` e `.data` do `riscv.ld` da pasta. O painel **Processador RISC-V** encontra o banco de
registradores e o PC do seu processador e mostra os registradores e o programa desmontado,
com a instrução atual destacada. Em **Programa (.asm)** você pode trocar de programa
(por exemplo `examples/snake.asm`) e baixar o `.hex` gerado. O montador é o do *Simulador VGA
RISC-V* da disciplina, validado byte a byte contra o montador do GNU.

## Modo embutido

Outra página (uma plataforma de exercícios, por exemplo) pode colocar o simulador num
`<iframe>` com `?embed=1`, carregar um projeto, mexer nas chaves e botões e **corrigir o
exercício automaticamente** com vetores de teste, tudo por `postMessage`:

```html
<iframe src="https://joao-terra-png.github.io/simulador-de0-cv/?embed=1&paineis=placa,codigo"></iframe>
```

```js
frame.contentWindow.postMessage({ de0: 1, id: 'c1', type: 'rodarVetores', vetores: [
  { entradas: { SW: 5 }, esperado: { LEDR: 5, HEX: '?5' } },
] }, 'https://joao-terra-png.github.io');
// resposta: { de0: 1, id: 'c1', ok: true, passou: true, aprovados: 1, total: 1, resultados: [ … ] }
```

No modo embutido o cabeçalho fica compacto, somem o guia, "Abrir pasta do lab", os exemplos e
o link de compartilhar, e o que o aluno edita fica guardado à parte (não mexe nos projetos do
uso normal). Só páginas de origens permitidas (`joao-terra-png.github.io`, `localhost` e
`127.0.0.1`) podem controlar o simulador; para outro site, acrescente a origem em
`js/embed.js`. O protocolo completo, com exemplos de todas as mensagens, está em
[docs/EMBED.md](docs/EMBED.md); para testar à mão, abra
[embed-demo.html](https://joao-terra-png.github.io/simulador-de0-cv/embed-demo.html).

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
- **Chamadas de simulação** como `$finish` e `$writememh` são ignoradas (o Quartus também
  as ignora). `$display` e `$write` são mostrados no Console.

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
primeira vez o site baixa o Yosys (~25 MB), que depois fica guardado: das próximas vezes ele
abre e sintetiza mesmo sem internet (no endereço do GitHub Pages; abrindo o `index.html` como
arquivo local, a primeira síntese de cada sessão precisa de internet).

## Créditos

- Síntese: [Yosys](https://yosyshq.net/yosys/) (ISC) via [YoWASP](https://yowasp.org/).
- Desenho do circuito: [netlistsvg](https://github.com/nturley/netlistsvg) (MIT) e
  [ELK](https://www.eclipse.org/elk/) (EPL-2.0).
- Montador RV32I: *Simulador VGA RISC-V* da disciplina de AOC.
- Labs: [menotti/aoc](https://github.com/menotti/aoc).
- Desenvolvimento: código escrito com IA ([Claude Code](https://claude.com/claude-code)).

Quer modificar o simulador ou rodar os testes? Veja [docs/DESENVOLVIMENTO.md](docs/DESENVOLVIMENTO.md).

## Licença

[MIT](LICENSE).
