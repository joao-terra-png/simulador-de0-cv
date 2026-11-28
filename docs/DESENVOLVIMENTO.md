# Desenvolvimento

Notas para quem for manter ou modificar o simulador. Para usar, veja o [README](../README.md).

## Como funciona

Não há servidor nem etapa de build: é HTML, CSS e JavaScript puro.

1. Os arquivos do lab são lidos no navegador (File System Access API no Chrome/Edge, ou
   `<input webkitdirectory>` / arrastar e soltar).
2. O [Yosys](https://yosyshq.net/yosys/) compilado para WebAssembly
   ([YoWASP](https://yowasp.org/), carregado do jsDelivr) roda num Web Worker:
   `read_verilog -sv -DSIM` → `hierarchy` → `proc` → `flatten` → `opt` → `wreduce` →
   `memory -nomap` → `write_json`.
3. `sim/core.js` transforma o JSON do Yosys em código JavaScript: lógica combinacional em
   ordem topológica, registradores por domínio de clock (inclusive clocks derivados),
   memórias, avaliação com guarda por *enable*. O código roda em outro Web Worker.
4. A interface recebe LEDs, displays, imagem VGA e sinais observados do worker.
5. O esquemático usa uma segunda síntese sem `flatten` (só quando a aba Circuito é aberta) e
   o [netlistsvg](https://github.com/nturley/netlistsvg) com o ELK, na própria página (o ELK
   não funciona dentro de um Web Worker que não seja o dele).

## Estrutura

```
index.html, css/style.css
sim/core.js      simulador: JSON do Yosys -> JavaScript
sim/vga.js       monitor VGA (sincronismo, polaridade, imagem)
sim/rvasm.js     montador RV32I (cópia do Simulador VGA RISC-V) + linker script
js/app.js        interface principal
js/project.js    projeto: arquivos, testbenches, .qsf, programa .asm, pasta observada
js/files.js      gerenciador de arquivos (criar, renomear, excluir, salvar, .zip)
js/editor.js     editor de código com destaque de sintaxe
js/schematic.js  visualização do circuito (netlistsvg)
js/workers.js    workers de síntese e de simulação
js/board.js, js/monitor.js, js/signals.js, js/errors.js, js/zip.js
exemplos/        exemplos (js/examples.js é gerado por tools/gen-examples.mjs)
tests/           testes automáticos (Node)
tools/           scripts auxiliares
docs/            documentação e imagens
```

## Testes

Precisam de Node 20+, do [Icarus Verilog](https://bleyer.org/icarus/) (`winget install
Icarus.Verilog`) e, para os de interface, de Chrome ou Edge.

```
npm install
npm test
```

| Script | O que verifica |
|---|---|
| `tests/run.mjs` | o simulador contra o iverilog, **ciclo a ciclo**: contador, decodificador de 7 segmentos, geradores VGA, uma bateria de operadores/memórias/domínios de clock e os labs da pasta `labs/` (incluindo o SoC do lab 10 com o processador do aluno) |
| `tests/vga.mjs` | o monitor VGA pixel a pixel (polaridades, clock de pixel, sem sinal) |
| `tests/asm.mjs` | o montador contra saídas do GNU toolchain e a escolha automática do `.hex` |
| `tests/files.mjs` | gerenciador de arquivos e `.zip` |
| `tests/ui.mjs` | a interface num navegador headless (http, `file://`, pasta observada, editor, circuito, celular) |
| `tests/bench.mjs` | velocidade do simulador (não falha, só mede) |

A pasta `labs/` (com o processador de cada aluno) e o *Simulador VGA RISC-V.html* ficam fora
do repositório (`.gitignore`); os testes que dependem deles são pulados quando não existem.

## Tarefas comuns

- **Capturas do README**: `node tools/screenshots.mjs` (usa só os exemplos públicos).
- **Exemplos**: edite `exemplos/` e rode `node tools/gen-examples.mjs` (os testes conferem).
- **Montador**: se o *Simulador VGA RISC-V.html* mudar, rode `node tools/extract-asm.cjs`
  (copia o montador literalmente para `sim/rvasm.js`; `tests/asm.mjs` confere a cópia).
- **Nova versão no ar**: troque o `?v=…` de todos os `<script>`/`<link>` do `index.html` (os
  testes exigem que sejam iguais), faça commit e `git push`. O GitHub Pages atualiza em cerca
  de um minuto.

## Publicar no GitHub Pages

1. Envie o repositório ao GitHub (o `index.html` fica na raiz).
2. **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch
   **`main`**, pasta **`/ (root)`**, **Save**.
3. O site fica em `https://USUARIO.github.io/REPOSITORIO/`. O `.nojekyll` faz o Pages publicar
   os arquivos como estão.

## Dependências externas (carregadas do jsDelivr)

| Pacote | Uso | Licença |
|---|---|---|
| `@yowasp/yosys` 0.71.1284 | síntese | ISC |
| `netlistsvg` 1.0.2 | desenho do circuito | MIT |
| `elkjs` 0.3.0 | layout do circuito | EPL-2.0 |
