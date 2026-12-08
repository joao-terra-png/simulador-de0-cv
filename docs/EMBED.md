# Modo embutido (protocolo `de0: 1`)

O modo embutido deixa outra página (por exemplo, uma plataforma de exercícios) colocar o
simulador num `<iframe>`, carregar um projeto Verilog/SystemVerilog, mexer nas chaves e botões,
ler LEDs, displays e sinais internos e **corrigir o exercício automaticamente** com vetores de
teste. Tudo por `postMessage`; não há servidor.

Para testar à mão, abra [`embed-demo.html`](../embed-demo.html) (no ar:
<https://joao-terra-png.github.io/simulador-de0-cv/embed-demo.html>, ou localmente por
`http://localhost`).

- [Ativação](#ativação)
- [Segurança](#segurança)
- [Formato das mensagens](#formato-das-mensagens)
- [Eventos](#eventos-o-simulador-manda-sozinho)
- [Comandos](#comandos)
- [Valores esperados](#valores-esperados)
- [Exemplo completo de correção](#exemplo-completo-de-correção)
- [Detalhes e limites](#detalhes-e-limites)

## Ativação

```html
<iframe id="de0" src="https://joao-terra-png.github.io/simulador-de0-cv/?embed=1&paineis=placa,codigo"
        style="width: 100%; height: 720px; border: 0" title="Simulador DE0-CV"></iframe>
```

| Parâmetro | Valores | Padrão |
|---|---|---|
| `embed=1` | liga o modo embutido | (desligado: uso normal) |
| `paineis` | lista separada por vírgula de `placa`, `codigo`, `circuito`, `ondas`; a primeira é a aba aberta | `placa,codigo` |
| `#p=…` | projeto compartilhado por link (o mesmo do botão "Compartilhar link") | |

No modo embutido:

- não aparecem o guia da primeira visita, "Abrir pasta do lab", "Arquivos…", "Novo
  projeto", os exemplos, "Continuar…", a área de arrastar arquivos nem "Compartilhar link";
- o cabeçalho fica compacto e as colunas se empilham (a placa primeiro) quando o iframe tem
  menos de 1100 px de largura; funciona no celular;
- o **armazenamento é isolado**: tudo o que o simulador guarda no `localStorage` (projeto em
  edição, sinais observados, preferências) recebe o prefixo `de0cv.embutido:`. O que o aluno
  edita no iframe não sobrescreve os projetos do uso normal, mesmo com a plataforma e o
  simulador no mesmo domínio (`joao-terra-png.github.io`).

Se o `<iframe>` usar `sandbox`, ele precisa de `allow-scripts allow-same-origin` (os Web
Workers, o service worker e o `localStorage` dependem disso).

## Segurança

- Só são aceitas mensagens cujo `event.source` é a **página-mãe** (`window.parent`). Outras
  janelas (pop-ups, outros iframes, o próprio simulador) são ignoradas.
- A **origem** da página-mãe precisa estar na lista `ORIGENS` de [`js/embed.js`](../js/embed.js):

  ```js
  const ORIGENS = [
    'https://joao-terra-png.github.io',
    /^http:\/\/localhost(:\d+)?$/,
    /^http:\/\/127\.0\.0\.1(:\d+)?$/,
  ];
  ```

  Para usar o simulador em outro site, acrescente a origem nessa lista (é uma linha). A lista
  **não** pode ser trocada pela URL, de propósito: se pudesse, qualquer página poderia se
  autorizar.
- Mensagens de origens fora da lista são ignoradas (sem resposta, com um aviso no console do
  iframe). Quando o navegador informa a origem da página-mãe (`location.ancestorOrigins`, no
  Chrome/Edge/Safari) e ela não é permitida, nem o evento `ready` é enviado.
- A primeira mensagem válida fixa a origem da página-mãe; respostas e eventos só vão para
  essa origem (nunca `'*'`, exceto o `ready` quando a origem ainda é desconhecida, que não
  tem dados).
- **Nenhum código da mensagem é executado.** As mensagens só trazem arquivos de projeto
  (texto), que passam pelo Yosys como numa síntese normal, e números (entradas, ciclos). Os
  caminhos são validados (sem `..`, sem caminho absoluto) e há limites de tamanho.

## Formato das mensagens

Toda mensagem (nos dois sentidos) tem `de0: 1`, a versão do protocolo.

**Comando** (página-mãe → simulador):

```json
{ "de0": 1, "id": "qualquer-coisa-unica", "type": "lerSaidas" }
```

**Resposta** (simulador → página-mãe): repete o `id` e o `type`.

```json
{ "de0": 1, "id": "qualquer-coisa-unica", "type": "lerSaidas", "ok": true, "ciclos": 1234, "LEDR": 5, "HEX": [ … ] }
{ "de0": 1, "id": "qualquer-coisa-unica", "type": "lerSaidas", "ok": false, "erro": "Nenhum circuito carregado (use carregarProjeto e espere a síntese terminar)." }
```

**Evento** (simulador → página-mãe, sem `id`):

```json
{ "de0": 1, "type": "sintese", "estado": "concluida", "erros": [] }
```

Os comandos são executados **um de cada vez, na ordem em que chegam**: pode mandar vários
sem esperar as respostas. Uma versão de protocolo diferente de 1 é respondida com
`ok: false`.

Um pequeno ajudante para a página-mãe:

```js
const frame = document.getElementById('de0');
const ORIGEM = 'https://joao-terra-png.github.io';
let seq = 0;
const pendentes = new Map();
window.addEventListener('message', ev => {
  if (ev.source !== frame.contentWindow || ev.origin !== ORIGEM) return;
  const m = ev.data;
  if (!m || m.de0 !== 1) return;
  if (m.id !== undefined) { pendentes.get(m.id)?.(m); pendentes.delete(m.id); }
  else aoEvento(m);                         // ready, sintese, arquivoAlterado, console
});
function de0(type, args = {}) {
  return new Promise(resolve => {
    const id = 'm' + (++seq);
    pendentes.set(id, resolve);
    frame.contentWindow.postMessage({ de0: 1, id, type, ...args }, ORIGEM);
  });
}
```

## Eventos (o simulador manda sozinho)

### `ready`

O simulador carregou e já aceita comandos. Espere por ele antes do primeiro comando.

```json
{ "de0": 1, "type": "ready", "versao": 1,
  "capacidades": ["carregarProjeto", "obterArquivos", "definirEntradas", "executar", "pausar", "reiniciar", "avancar", "lerSaidas", "lerSinais", "rodarVetores", "ping"] }
```

### `sintese`

A cada síntese: pelo comando `carregarProjeto` ou porque o aluno salvou um arquivo.
`concluida` só é enviado depois que o simulador montou o circuito (já dá para mandar
comandos).

```json
{ "de0": 1, "type": "sintese", "estado": "iniciada", "erros": [] }
{ "de0": 1, "type": "sintese", "estado": "concluida", "erros": [] }
{ "de0": 1, "type": "sintese", "estado": "erro", "erros": [
  { "arquivo": "top.sv", "linha": 3, "mensagem": "syntax error, unexpected TOK_ENDMODULE",
    "dica": "Erro de sintaxe: confira a linha indicada e a anterior (ponto e vírgula, begin/end, parênteses)." } ] }
```

`arquivo` e `linha` podem ser `null` (erro sem posição, como "Nenhum módulo encontrado");
`dica` só aparece quando há uma.

### `arquivoAlterado`

O aluno salvou um arquivo na aba Código (Ctrl+S, "Salvar", criar, renomear…). Um evento por
caminho. Em seguida vem uma nova síntese (`sintese` `iniciada` …).

```json
{ "de0": 1, "type": "arquivoAlterado", "caminho": "top.sv" }
```

### `console`

Linhas de `$display`/`$write` (as mesmas do painel Console), com o ciclo do `CLOCK_50` em
que foram impressas. Podem chegar agrupadas.

```json
{ "de0": 1, "type": "console", "linhas": [ { "ciclo": 100001, "texto": "dois: 2\n" } ] }
```

## Comandos

### `ping`

```json
→ { "de0": 1, "id": "1", "type": "ping" }
← { "de0": 1, "id": "1", "type": "ping", "ok": true, "versao": 1 }
```

### `carregarProjeto { arquivos, top?, nome?, executar? }`

Substitui o projeto aberto, sintetiza e **só responde quando a síntese terminar** (com sucesso
ou com erros). Pode levar alguns segundos (na primeira vez o navegador baixa o Yosys, ~30 MB,
que depois fica guardado).

| Campo | |
|---|---|
| `arquivos` | objeto `{ "caminho": "conteúdo" }`: `.sv`, `.v`, `.svh`, `.hex`, `.mem`, `.asm`, `LEIAME.md` (vira o enunciado)… Subpastas com `/`. |
| `top` | módulo top (opcional; sem ele vale a mesma escolha automática do uso normal) |
| `nome` | nome do projeto (opcional, até 80 caracteres) |
| `executar` | `false` deixa a simulação pausada depois de carregar (padrão: `true`, roda em tempo real como no uso normal) |

```json
→ { "de0": 1, "id": "2", "type": "carregarProjeto", "executar": false,
    "arquivos": { "top.sv": "module top(input logic [9:0] SW, output logic [9:0] LEDR);\n  assign LEDR = SW;\nendmodule\n",
                  "LEIAME.md": "# Exercício 1\nLigue cada LED à sua chave." } }
← { "de0": 1, "id": "2", "type": "carregarProjeto", "ok": true, "sintetizado": true, "top": "top",
    "portas": { "SW": { "dir": "input", "width": 10 }, "LEDR": { "dir": "output", "width": 10 } }, "erros": [] }
```

Com erro de síntese a resposta ainda é `ok: true` (o comando funcionou), mas com
`sintetizado: false`:

```json
← { "de0": 1, "id": "2", "type": "carregarProjeto", "ok": true, "sintetizado": false, "top": "top",
    "erros": [ { "arquivo": "top.sv", "linha": 3, "mensagem": "syntax error, unexpected TOK_ENDMODULE", "dica": "…" } ] }
```

`ok: false` só quando a mensagem é inválida (caminho com `..`, `top` inexistente, arquivos
grandes demais…):

```json
← { "de0": 1, "id": "2", "type": "carregarProjeto", "ok": false, "erro": "Módulo top \"outro\" não encontrado (há: top)." }
```

### `obterArquivos { incluirNaoSalvos? }`

Os arquivos atuais do projeto (como o aluno os deixou, **salvos**). `naoSalvos` lista os que
têm alterações ainda não salvas no editor; com `incluirNaoSalvos: true`, o texto delas vem em
`naoSalvosTexto`.

```json
→ { "de0": 1, "id": "3", "type": "obterArquivos", "incluirNaoSalvos": true }
← { "de0": 1, "id": "3", "type": "obterArquivos", "ok": true, "top": "top",
    "arquivos": { "top.sv": "module top(…" , "LEIAME.md": "# Exercício 1…" },
    "naoSalvos": ["top.sv"], "naoSalvosTexto": { "top.sv": "module top(… versão no editor" } }
```

### `definirEntradas { SW?, KEY? }`

Muda as chaves e os botões (como clicar na placa). `KEY` continua **ativo em 0**: `15`
(`0b1111`) = todos soltos, `14` (`0b1110`) = KEY0 apertado. A resposta traz o estado da placa.

```json
→ { "de0": 1, "id": "4", "type": "definirEntradas", "SW": 5, "KEY": 14 }
← { "de0": 1, "id": "4", "type": "definirEntradas", "ok": true, "entradas": { "SW": 5, "KEY": 14 } }
```

### `executar`, `pausar`, `reiniciar`

`executar` roda em tempo real (como o botão ▶ Rodar). `pausar` para e devolve o número de
ciclos. `reiniciar` volta ao estado inicial, como gravar a FPGA de novo (registradores com os
valores iniciais, ciclos = 0; chaves e botões ficam como estão).

```json
→ { "de0": 1, "id": "5", "type": "executar" }
← { "de0": 1, "id": "5", "type": "executar", "ok": true }
→ { "de0": 1, "id": "6", "type": "pausar" }
← { "de0": 1, "id": "6", "type": "pausar", "ok": true, "ciclos": 56655189 }
→ { "de0": 1, "id": "7", "type": "reiniciar" }
← { "de0": 1, "id": "7", "type": "reiniciar", "ok": true, "ciclos": 0 }
```

### `avancar { ciclos }`

Pausa e avança **exatamente** N ciclos do `CLOCK_50`, o mais rápido possível. Responde depois.
Sem `CLOCK_50` no top, só reavalia a lógica combinacional.

```json
→ { "de0": 1, "id": "8", "type": "avancar", "ciclos": 50000 }
← { "de0": 1, "id": "8", "type": "avancar", "ok": true, "ciclos": 50000 }
```

### `lerSaidas`

LEDs e displays agora. Cada display vem com o valor bruto dos 7 segmentos (`bruto`, ativo em
0, bits `gfedcba`) e o dígito correspondente (`digito`) quando é um padrão conhecido
(`0`–`9`, `A`–`F`, `-`, espaço = apagado), senão `null`. Saídas que o top não tem vêm `null`.

```json
→ { "de0": 1, "id": "9", "type": "lerSaidas" }
← { "de0": 1, "id": "9", "type": "lerSaidas", "ok": true, "ciclos": 150000, "LEDR": 3,
    "HEX": [ { "bruto": 48, "digito": "3" }, { "bruto": 64, "digito": "0" }, { "bruto": 64, "digito": "0" },
             { "bruto": 64, "digito": "0" }, null, null ] }
```

`HEX[0]` é o HEX0 (o da direita na placa).

### `lerSinais { nomes }`

Valores de sinais internos, com a mesma busca do painel "Sinais internos": nomes
hierárquicos (`cpu.pc`), portas (`LEDR`), bits/faixas (`cnt[3:0]`) e palavras de memória
(`cpu.RegisterBank[10]`). Até 53 bits o valor vem como número; acima, como texto `"0x…"`.

```json
→ { "de0": 1, "id": "10", "type": "lerSinais", "nomes": ["cnt", "div", "cpu.RegisterBank[10]", "xyz"] }
← { "de0": 1, "id": "10", "type": "lerSinais", "ok": true, "ciclos": 100000,
    "valores": { "cnt": 2, "div": 0, "cpu.RegisterBank[10]": 42 }, "naoEncontrados": ["xyz"] }
```

### `rodarVetores { reiniciar?, vetores }` — a correção

**O comando principal da correção.** Pausa a simulação e roda os vetores em sequência, no
worker, o mais rápido possível, sem depender do tempo real: o resultado é sempre o mesmo para
o mesmo circuito. Para cada vetor:

1. aplica as `entradas` (só as que vierem; as outras continuam como estavam);
2. avança `ciclos` ciclos do `CLOCK_50` (0 = só reavalia a lógica combinacional);
3. lê as saídas e os sinais e compara com `esperado`.

Com `reiniciar: true` (o padrão) o circuito volta ao estado inicial antes do primeiro vetor e
as entradas começam em `SW = 0` e todos os `KEY` soltos.

| Campo do vetor | |
|---|---|
| `entradas` | `{ SW?, KEY? }` (qualquer entrada do top, menos `CLOCK_50`) |
| `ciclos` | inteiro ≥ 0 (padrão 0) |
| `esperado` | `{ LEDR?, HEX?, sinais? }` (veja [Valores esperados](#valores-esperados)); o que não vier não é conferido |
| `lerSinais` | lista de sinais para ler sem conferir (aparecem em `obtido.sinais`) |
| `nome` | rótulo opcional, repetido no resultado |

```json
→ { "de0": 1, "id": "11", "type": "rodarVetores", "reiniciar": true, "vetores": [
    { "nome": "conta 3", "entradas": { "SW": 1 }, "ciclos": 150000, "esperado": { "LEDR": 3, "HEX": "0003", "sinais": { "cnt": 3 } } },
    { "nome": "reset",   "entradas": { "KEY": 14 }, "ciclos": 2, "esperado": { "LEDR": 0, "HEX": "0000" } },
    { "nome": "de 10 em 10", "entradas": { "KEY": 15, "SW": 3 }, "ciclos": 50000, "esperado": { "LEDR": "0b00_0000_1010", "HEX": ["A", "0"] } },
    { "nome": "errado de propósito", "ciclos": 50000, "esperado": { "LEDR": 99 } }
  ] }
← { "de0": 1, "id": "11", "type": "rodarVetores", "ok": true, "passou": false, "aprovados": 3, "total": 4,
    "resultados": [
      { "indice": 0, "nome": "conta 3", "passou": true, "falhas": [],
        "esperado": { "LEDR": 3, "HEX": "0003", "sinais": { "cnt": 3 } },
        "obtido": { "ciclos": 150000, "LEDR": 3, "HEX": [ { "bruto": 48, "digito": "3" }, … ], "sinais": { "cnt": 3 } } },
      …
      { "indice": 3, "nome": "errado de propósito", "passou": false,
        "esperado": { "LEDR": 99 },
        "obtido": { "ciclos": 250002, "LEDR": 20, "HEX": [ … ] },
        "falhas": [ "LEDR: esperado 0b0001100011, obtido 0b0000010100." ] } ] }
```

- `obtido.ciclos` é o total de ciclos desde o início (ou desde o `reiniciar`).
- `falhas` explica cada diferença em português (pronto para mostrar ao aluno).
- `avisos` aparece quando algo do vetor foi ignorado (ex.: "O módulo top não tem a entrada
  KEY.", ou ciclos num circuito sem `CLOCK_50`).
- Depois do comando a simulação fica **pausada** e a placa na tela mostra o estado final (as
  entradas do último vetor), para o aluno ver onde parou.
- Um vetor malformado faz o comando inteiro responder `ok: false` antes de rodar qualquer
  coisa.

## Valores esperados

**`LEDR` e `sinais`** aceitam:

| Forma | Exemplo | Significado |
|---|---|---|
| número | `5` | igual a 5 |
| texto hexadecimal | `"0x3FD"` | igual a 0x3FD |
| texto binário | `"0b00_0000_0101"` | igual (os `_` são ignorados) |
| binário com curingas | `"0b?????????0"` | `?` (ou `x`) = não importa; os bits acima do padrão precisam ser 0 |
| texto decimal | `"123456789012345678901"` | para valores maiores que 2⁵³ |

**`HEX`** aceita:

- **texto**, lido da direita para a esquerda: o último caractere é o HEX0. `"0042"` confere
  HEX3..HEX0; `"?5"` confere só o HEX0; espaço = display apagado; `-` = só o segmento g.
  Maiúsculas e minúsculas tanto faz.
- **lista** `[HEX0, HEX1, …]`, com um dígito (`"A"`), o valor bruto dos segmentos (número,
  ativo em 0, ex.: `0x40` = "0") ou `null` (não conferir).

Padrões reconhecidos (segmentos acesos, `gfedcba`): `0`=3F `1`=06 `2`=5B `3`=4F `4`=66
`5`=6D `6`=7D `7`=07 ou 27 `8`=7F `9`=6F ou 67 `A`=77 `B`=7C `C`=39 ou 58 `D`=5E `E`=79
`F`=71 `-`=40 espaço=00. O valor bruto na placa é o inverso (`~acesos & 0x7F`).

## Exemplo completo de correção

```js
// espera o simulador ficar pronto
await new Promise(res => { aoEvento = m => { if (m.type === 'ready') res(); }; });

const r = await de0('carregarProjeto', { arquivos: { 'top.sv': codigoDoAluno }, executar: false });
if (!r.sintetizado) mostrarErros(r.erros);
else {
  const c = await de0('rodarVetores', { vetores: [
    { entradas: { SW: 0b0000000101 }, esperado: { LEDR: 5, HEX: '?5' } },
    { entradas: { SW: 0b0000111010 }, esperado: { HEX: '3A' } },
  ] });
  nota(c.aprovados / c.total);
  for (const v of c.resultados) if (!v.passou) console.log(`vetor ${v.indice}:`, v.falhas.join(' '));
}

// quando o aluno salvar no editor do iframe, corrige de novo
aoEvento = async m => {
  if (m.type === 'sintese' && m.estado === 'concluida') corrigir();
  if (m.type === 'sintese' && m.estado === 'erro') mostrarErros(m.erros);
};
```

## Detalhes e limites

- **Circuito desatualizado**: `carregarProjeto` descarta o circuito anterior (os comandos
  respondem "Nenhum circuito carregado" até a síntese nova terminar). Já quando o aluno salva
  um arquivo com erro, o circuito anterior continua carregado, como no uso normal; use o
  último evento `sintese` para saber se o circuito corresponde ao código atual.
- A simulação tem 2 estados (0/1): registradores sem valor inicial começam em 0.
- Com `SIM` marcado (o padrão) o projeto é sintetizado com `` `define SIM ``, como no uso
  normal; os exemplos usam isso para divisores de clock menores.
- Limites: 300 arquivos, 8 MB de texto por projeto, 10.000 vetores por comando, 2 bilhões de
  ciclos por vetor. Um vetor longo ocupa o worker até terminar (o simulador roda dezenas de
  milhões de ciclos por segundo nos circuitos pequenos).
- Os comandos que precisam de um circuito (`definirEntradas`, `executar`, `pausar`,
  `reiniciar`, `avancar`, `lerSaidas`, `lerSinais`, `rodarVetores`) respondem `ok: false`
  enquanto nenhum foi carregado.
- Mudanças futuras incompatíveis no protocolo mudam o número `de0` (hoje, `1`).
