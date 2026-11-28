# Simulador DE0-CV no navegador

Simulador da placa FPGA **Terasic DE0-CV** que roda inteiro no navegador, feito para as
disciplinas de AOC e Sistemas Digitais da UFSCar. Você abre a pasta do lab (`.sv`, `.v`,
`.hex`, `.asm`) e vê a placa funcionando — LEDs, displays de 7 segmentos, chaves, botões e
monitor VGA — sem esperar a síntese e a gravação da FPGA a cada mudança.

Não há servidor: a síntese é feita pelo [Yosys](https://yosyshq.net/yosys/) compilado para
WebAssembly ([YoWASP](https://yowasp.org/)) e a simulação por um simulador próprio em
JavaScript. **Seus arquivos não saem do seu computador**; o único download é o Yosys
(~25 MB, só na primeira vez; depois fica no cache do navegador).

## Como usar

1. Abra o site (veja [Publicar no GitHub Pages](#publicar-no-github-pages)) ou o arquivo
   `index.html` direto do disco.
2. Clique em **Abrir pasta do lab** (ou arraste a pasta para a página). Também há exemplos
   prontos: contador nos LEDs/HEX e um gerador VGA.
3. O simulador escolhe o módulo **top** (padrão: `top`), ignora testbenches (arquivos com
   `testbench`/`tb` no nome ou módulos sem portas), sintetiza e começa a rodar.
4. No **Chrome** ou **Edge**, a pasta fica sendo observada: ao salvar um arquivo no VS Code a
   síntese roda de novo sozinha. Em outros navegadores, reabra a pasta depois de editar.

### A placa

As portas do módulo top são ligadas pelo **nome**, iguais ao `labs/DE0_CV.qsf`:

| Porta | Na tela |
|---|---|
| `CLOCK_50` | clock de 50 MHz (veja a velocidade real abaixo) |
| `SW[9:0]` | chaves; clique ou use as teclas <kbd>0</kbd>–<kbd>9</kbd> |
| `KEY[3:0]` | botões **ativos em 0**; segure com o mouse/toque ou as teclas <kbd>Q</kbd> <kbd>W</kbd> <kbd>E</kbd> <kbd>R</kbd> (KEY3…KEY0). Shift+clique trava o botão apertado |
| `LEDR[9:0]` | LEDs vermelhos (o brilho mostra quanto tempo ficaram acesos) |
| `HEX0`…`HEX5` | displays de 7 segmentos **ativos em 0**, ordem `gfedcba` |
| `VGA_R`, `VGA_G`, `VGA_B`, `VGA_HS`, `VGA_VS` | monitor VGA 640x480 |

Portas que não existirem no seu top simplesmente não aparecem.

**Monitor VGA**: segue `VGA_HS`/`VGA_VS` (a polaridade é detectada), amostra R/G/B na subida
do clock de pixel — porta `VGA_CLK` ou um sinal chamado `vga_clk`, `clk25`, `pixel_clk`… —
ou a 25 MHz se não houver, e mostra **Sem sinal** quando não há sincronismo. A legenda mostra
o modo detectado (ex.: total 800x525), a frequência em tempo simulado e as polaridades.

### Controles

- **Rodar/Pausar** (<kbd>Espaço</kbd>), **Passo: 1 ciclo** (<kbd>.</kbd>), **Passo: 1 quadro
  VGA** (<kbd>F</kbd>), **Avançar** N ciclos e **Reiniciar** (volta ao estado inicial, como
  gravar a FPGA de novo).
- **Velocidade**: "Tempo real" limita a 50 MHz (um contador de 1 s leva 1 s); "Velocidade
  máxima" roda o mais rápido possível.
- O indicador mostra a frequência simulada de verdade, por exemplo
  `10,7 MHz = 21,3% do tempo real`.

### Painel de sinais

Em **Sinais internos e forma de onda**, procure qualquer sinal do projeto (ex.: `cpu.PC`,
`cpu.state`, `gpu.CounterX`) e também palavras de memórias — por exemplo
`cpu.RegisterBank[10]` para ver o registrador `a0` do RISC-V. A tabela mostra o valor atual
(hex, decimal, com sinal ou binário). Marque **Gravar forma de onda** para ver os últimos 64 a
4.096 ciclos do `CLOCK_50`; passe o mouse (ou toque) para ver os valores de cada ciclo.
Gravar deixa a simulação mais lenta.

### Labs do RISC-V (`.asm` → `.hex`)

Se a pasta tiver `riscv.asm` e um `$readmemh("riscv.hex", …)`, o simulador:

- monta o `riscv.asm` no navegador quando o `riscv.hex` não existe ou é mais velho que o `.asm`;
- usa o `riscv.hex` da pasta quando ele está atualizado (avisa se for diferente e mais novo);
- lê as origens de `.text` e `.data` do `riscv.ld` da pasta.

O montador RV32I é o do *Simulador VGA RISC-V* (validado byte a byte contra o
`riscv64-unknown-elf-as`), sem mudanças. Em **Programa (.asm)** você pode carregar outro
programa, como `examples/snake.asm`, e baixar o `.hex` gerado.

## O que é simulado e o que não é

**Simulado**: a lógica do seu design depois da síntese pelo Yosys (o mesmo circuito que vai
para a placa, sem otimizações de tecnologia), ciclo a ciclo: lógica combinacional,
registradores com reset síncrono/assíncrono e enable, latches, memórias com `$readmemh`,
`$readmemb` e valores iniciais, vários domínios de clock — inclusive clocks derivados como
`VGA_CLK <= ~VGA_CLK` ou `clk = counter[N]` — e bordas de descida.

**Não simulado**:

- **Tempos e atrasos reais**: não há setup/hold, glitches nem atrasos de propagação. Se o
  design funciona aqui mas falha na placa, desconfie de temporização (veja o relatório do
  TimeQuest no Quartus).
- **Primitivas e IPs da Intel**: PLLs (`altpll`, IP *PLL*), `altsyncram`, `lpm_*`, FIFOs do
  Quartus etc. Para simular, coloque um modelo simples dentro de `` `ifdef SIM `` (o simulador
  define `SIM` por padrão), por exemplo um divisor de clock no lugar do PLL.
- **Valores X e Z**: a simulação tem 2 estados. Registradores sem valor inicial começam em
  **0**, como na FPGA (o iverilog mostraria X). Saídas em alta impedância viram 0.
- **Portas `inout`/tristate** e escrita assíncrona em memórias.
- **Chamadas de simulação**: `$display` é ignorado; `$finish`, `$stop`, `$writememh`,
  `$fwrite` e parecidas são ignoradas (o Quartus também as ignora) e o simulador avisa.
- **Velocidade de 50 MHz**: designs pequenos chegam a 50 MHz (tempo real), um SoC RISC-V com
  VGA fica perto de 10 MHz (~20% do tempo real, ~13 quadros VGA por segundo). Use **Passo: 1
  quadro VGA** e a velocidade máxima quando precisar.

**SystemVerilog**: vale o que o Yosys aceita. Funcionam `logic`, `always_ff`,
`always_comb`, `enum`, `typedef`, `struct packed`, `unique case`, `for (int i…)`, `i++` e
`pacote::NOME`. Não funcionam (o simulador explica o que trocar ao encontrar):

| Não aceito | Troque por |
|---|---|
| `import pacote::*;` | `pacote::NOME` |
| `return` dentro de `function` | atribuir ao nome da função |
| `struct` não empacotada, `string`, `class`, `program`, `rand` | `struct packed` ou mova para o testbench |
| `unique0 case` | `case` |

## Diferenças que o simulador aponta

Além de erros com **arquivo e linha**, o simulador avisa de coisas que passam no Yosys mas
podem dar problema em outras ferramentas, como uma instância que conecta menos sinais por
posição do que o módulo tem de portas (o iverilog recusa com *Wrong number of ports*).

## Publicar no GitHub Pages

1. Crie um repositório no GitHub e envie estes arquivos (o `index.html` fica na raiz).
2. No repositório, vá em **Settings → Pages**.
3. Em **Build and deployment**, escolha **Source: Deploy from a branch**, **Branch: `main`**
   e a pasta **`/ (root)`**. Clique em **Save**.
4. Depois de um ou dois minutos o site fica em `https://SEU-USUARIO.github.io/NOME-DO-REPOSITORIO/`.

O arquivo `.nojekyll` faz o GitHub Pages publicar os arquivos como estão. Ao publicar uma nova
versão, troque o `?v=…` dos `<script>`/`<link>` do `index.html` (todos iguais) para que os
navegadores não misturem arquivos novos e antigos do cache.

**Sem publicar**: abrir o `index.html` direto do disco (`file://`) também funciona (testado no
Chrome e no Edge); só a primeira síntese precisa de internet para baixar o Yosys.

Navegadores: os testes automáticos usam Chrome/Edge (também em tela de celular emulada).
Firefox e Safari devem funcionar pelo GitHub Pages, mas sem observar a pasta (eles não têm a
File System Access API) e não foram testados.

## Para quem for mexer no código

Não há etapa de build: é HTML, CSS e JavaScript puro.

```
index.html, css/style.css
sim/core.js     simulador: JSON do Yosys -> código JavaScript (roda num Web Worker)
sim/vga.js      monitor VGA (sincronismo, polaridade, imagem)
sim/rvasm.js    montador RV32I (cópia do Simulador VGA RISC-V) + linker script
js/             interface: projeto/pastas, workers, placa, monitor, sinais, mensagens
exemplos/       exemplos (js/examples.js é gerado por tools/gen-examples.mjs)
tests/          testes automáticos (Node)
```

Testes (precisam de Node 20+, do [Icarus Verilog](https://bleyer.org/icarus/) e, para os de
interface, de Chrome ou Edge):

```
npm install
npm test
```

- `tests/run.mjs`: compara o simulador com o iverilog **ciclo a ciclo** (contador, decodificador
  de 7 segmentos, geradores VGA, uma bateria de operadores/memórias/domínios de clock e os labs
  da pasta `labs/`, incluindo o SoC do lab 10 com o processador do aluno).
- `tests/vga.mjs`: monitor VGA pixel a pixel (polaridades, clock de pixel, sem sinal).
- `tests/asm.mjs`: montador contra as saídas do GNU toolchain e a escolha automática do `.hex`.
- `tests/ui.mjs`: interface num navegador headless (http, `file://`, pasta observada, celular).
- `tests/bench.mjs`: velocidade do simulador.

A pasta `labs/` (com o processador de cada aluno) e o *Simulador VGA RISC-V.html* ficam fora
do repositório (`.gitignore`); os testes que dependem deles são pulados quando não existem.
Depois de editar `exemplos/`, rode `node tools/gen-examples.mjs`.
