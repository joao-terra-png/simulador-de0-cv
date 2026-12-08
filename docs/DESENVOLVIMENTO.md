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
   não funciona dentro de um Web Worker que não seja o dele). Os valores de **todos** os fios
   vêm de uma "reprodução" do módulo desenhado (`Core.makeReplay`): ele é compilado sozinho
   e recebe, a cada atualização, as entradas, registradores, memórias e saídas dos
   submódulos copiados da simulação principal.
6. `$display`/`$write` viram células `$print` no Yosys; o simulador formata como o iverilog
   e o worker manda as linhas para o Console.
7. A estimativa de recursos usa uma terceira síntese (`stat -json` antes e depois de
   `techmap`); o ABC não existe no YoWASP, então a lógica é contada em portas de 2 entradas.
8. A aba Ondas lê a mesma gravação do painel de sinais (uma amostra por ciclo do
   `CLOCK_50`, guardada no worker) e a converte para o formato de `sim/vcd.js` (só as
   mudanças); arquivos .vcd usam o mesmo formato, com valores de 4 estados.
9. `sw.js` (service worker) guarda o site (rede primeiro) e as bibliotecas do jsDelivr (cache
   primeiro, versões fixas) para o modo offline; só é registrado em https:// e localhost.
   Não há lista de arquivos do site para manter: tudo o que a página carrega é guardado
   na primeira visita (inclusive arquivos novos).
10. Modo embutido (`?embed=1`, [EMBED.md](EMBED.md)): `js/embed.js` é o primeiro script; ele
    isola o `localStorage` (prefixo `de0cv.embutido:`) antes de qualquer outro código ler
    o armazenamento. `js/app.js` emite os eventos (`sintese`, `arquivoAlterado`,
    `console`) e chama `DE0Embed.start`, que valida origem e remetente das mensagens e
    executa os comandos em fila. Os comandos da simulação viram pedidos `{ type: 'req', op,
    req }` ao worker (`handleReq` em `js/workers.js`), que responde `{ type: 'res', req,
    ok, … }`; `rodarVetores` roda todos os vetores dentro do worker, sem depender do tempo
    real. A comparação com os valores esperados e a decodificação dos displays ficam em
    `js/embed.js`.

## Estrutura

```
index.html, css/style.css
sim/core.js      simulador: JSON do Yosys -> JavaScript
sim/vga.js       monitor VGA (sincronismo, polaridade, imagem)
sim/rvasm.js     montador RV32I (cópia do Simulador VGA RISC-V) + linker script
sim/rvdis.js     desmontador RV32I (painel do processador)
sim/vcd.js       leitor de VCD e formato de trace da aba Ondas
js/app.js        interface principal
js/project.js    projeto: arquivos, testbenches, .qsf, programa .asm, pasta observada
js/files.js      gerenciador de arquivos (criar, renomear, excluir, salvar, .zip)
js/editor.js     editor de código com destaque de sintaxe
js/schematic.js  visualização do circuito (netlistsvg)
js/workers.js    workers de síntese e de simulação
js/cpu.js        painel do processador RISC-V (registradores e desmontagem)
js/waves.js      aba Ondas: visualizador de formas de onda (gravação ou .vcd)
js/console.js    console do $display
js/resources.js  estimativa de recursos na Cyclone V
js/share.js      projeto compartilhado por link (#p=..., deflate + base64url)
js/tour.js       guia da primeira visita
js/embed.js      modo embutido: armazenamento isolado, API por postMessage, correção por vetores
js/markdown.js   enunciados dos exemplos (LEIAME.md)
js/board.js, js/monitor.js, js/signals.js, js/errors.js, js/zip.js
sw.js, manifest.webmanifest, icons/   modo offline e instalação (PWA)
embed-demo.html  página de teste do modo embutido (um botão por comando)
.github/workflows/testes.yml          testes no GitHub Actions a cada push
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
| `tests/asm.mjs` | o montador contra saídas do GNU toolchain, a escolha automática do `.hex` e o desmontador (ida e volta) |
| `tests/files.mjs` | gerenciador de arquivos e `.zip` |
| `tests/console.mjs` | `$display`/`$write` iguais aos do iverilog |
| `tests/resources.mjs` | estimativa de recursos (M10K, registradores, pinos) |
| `tests/replay.mjs` | valores dos fios no esquemático iguais aos da simulação principal |
| `tests/vcd.mjs` | leitor de VCD (arquivos do iverilog com x/z, escopos, aliases, reais) e a conversão da gravação |
| `tests/ui.mjs` | a interface num navegador headless (http, `file://`, offline, pasta observada, editor, console, VCD, aba Ondas, link, painel do RISC-V, circuito, celular) |
| `tests/embed.mjs` | o modo embutido: o simulador num iframe dentro de uma página-mãe de teste; exemplos 04-contador e 02-decodificador, vetores que passam e que falham, eventos de síntese (com erro), console, edição pelo aluno, armazenamento isolado, recusa de outras origens (`proibido.test` mapeado para 127.0.0.1) e de mensagens que não vêm da página-mãe |
| `tests/bench.mjs` | velocidade do simulador (não falha, só mede) |

A pasta `labs/` (com o processador de cada aluno) e o *Simulador VGA RISC-V.html* ficam fora
do repositório (`.gitignore`); os testes que dependem deles são pulados quando não existem.

No GitHub Actions (`.github/workflows/testes.yml`) os testes rodam no Ubuntu com o iverilog
do `apt` e o Chrome do próprio runner; com `CI` definido o Chrome é aberto com
`--no-sandbox`.

## Tarefas comuns

- **Capturas do README**: `node tools/screenshots.mjs` (usa só os exemplos públicos).
- **Exemplos**: edite `exemplos/` e rode `node tools/gen-examples.mjs` (os testes conferem).
- **Montador**: se o *Simulador VGA RISC-V.html* mudar, rode `node tools/extract-asm.cjs`
  (copia o montador literalmente para `sim/rvasm.js`; `tests/asm.mjs` confere a cópia).
- **Nova versão no ar**: troque o `?v=…` de todos os `<script>`/`<link>` do `index.html` (os
  testes exigem que sejam iguais), faça commit e `git push`. Ao trocar a versão de uma
  biblioteca do jsDelivr, atualize também a lista que `js/app.js` pede para o `sw.js` guardar. O GitHub Pages atualiza em cerca
  de um minuto.
- **Modo embutido em outro site**: acrescente a origem (ex.: `'https://minha-plataforma.org'`)
  à lista `ORIGENS` de `js/embed.js`. Um comando novo entra em `comandos` (e em
  `CAPACIDADES`), com teste em `tests/embed.mjs` e exemplo em `docs/EMBED.md` e
  `embed-demo.html`; mudanças incompatíveis no protocolo trocam o número `PROTOCOLO`.
- **Testar o modo embutido à mão**: sirva a pasta por http (ex.: `python -m http.server 8765`)
  e abra `http://localhost:8765/embed-demo.html` (`file://` não serve: a origem seria `null`).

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
