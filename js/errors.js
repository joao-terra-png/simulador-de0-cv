/*
 * Mensagens do Yosys: extrai arquivo/linha e sugere o que trocar quando o
 * design usa recursos que o Yosys (ou o simulador) não aceita.
 */
(function () {
  'use strict';
  const strip = s => String(s || '').replace(/\x1b\[[0-9;]*m/g, '');

  function parseYosysLog(log, files) {
    const out = [];
    for (const raw of strip(log).split(/\r?\n/)) {
      const line = raw.replace(/\s+$/, '');
      if (!line.trim()) continue;
      let m = line.match(/^(.+?):(\d+):\s*(ERROR|Warning):\s*(.*)$/);
      if (m) { out.push({ level: m[3] === 'ERROR' ? 'error' : 'warning', file: m[1], line: +m[2], msg: m[4] }); continue; }
      m = line.match(/^(ERROR|Warning):\s*(.*)$/);
      if (m) { out.push({ level: m[1] === 'ERROR' ? 'error' : 'warning', msg: m[2] }); continue; }
      if (out.length) out[out.length - 1].msg += '\n' + line.trim();
    }
    for (const e of out) {
      e.src = sourceLine(e, files);
      e.hint = hintFor(e);
    }
    return out;
  }

  function sourceLine(e, files) {
    if (!e.file || !files) return null;
    const text = files[e.file] ?? files[e.file.replace(/^\.\//, '')];
    if (typeof text !== 'string') return null;
    const lines = text.split(/\r?\n/);
    return lines[e.line - 1] !== undefined ? lines[e.line - 1] : null;
  }

  const INTEL = /^(alt\w*|lpm_\w+|altera_\w+|cyclonev_\w+|\w*_pll|pll\w*|sld_\w+|scfifo|dcfifo|altsyncram|altpll)$/i;

  function hintFor(e) {
    const msg = e.msg || '', src = e.src || '';
    let m;
    if (/unexpected TOK_IMPORT/.test(msg))
      return 'O Yosys não aceita "import pacote::*;". Use o nome qualificado, por exemplo "pacote::CONSTANTE" ou "pacote::tipo_t", ou troque o pacote por `define/localparam.';
    if (/syntax error/.test(msg) && /\breturn\b/.test(src))
      return 'O Yosys não aceita "return" dentro de function. Atribua o resultado ao nome da função (ex.: "minha_funcao = valor;").';
    if (/syntax error/.test(msg) && /\bunique0\b/.test(src)) return 'Troque "unique0 case" por "case" (o Yosys não aceita unique0).';
    if (/syntax error/.test(msg) && /\b(string|class|virtual|program|covergroup|clocking|randomize|rand)\b/.test(src))
      return 'Recursos de verificação do SystemVerilog (string, class, program, clocking, rand…) não são sintetizáveis. Coloque esse trecho só no testbench ou dentro de `ifndef SIM.';
    if (/syntax error/.test(msg) && /\bstruct\b/.test(src) && !/\bpacked\b/.test(src))
      return 'Use "struct packed" (o Yosys só aceita structs empacotadas).';
    if (/syntax error/.test(msg) && /\bmodport\b|\binterface\b/.test(src))
      return 'Interfaces com modport têm suporte limitado no Yosys. Se der problema, troque a interface por portas comuns.';
    if (/syntax error/.test(msg) && /\$(display|write|monitor|strobe|finish|stop)\b/.test(src))
      return 'Chamadas de sistema como $display/$finish só funcionam em blocos procedurais; no simulador elas são ignoradas.';
    if (/syntax error/.test(msg) && /\b(int|shortint|longint|byte)\s+unsigned\b/.test(src))
      return 'Troque "int unsigned" por "logic [31:0]".';
    if ((m = msg.match(/Module `\\?([\w$]+)' referenced in module `\\?([\w$]+)' in cell `\\?([^']+)' is not part of the design/))) {
      if (INTEL.test(m[1]))
        return `"${m[1]}" é uma primitiva/IP da Intel (Quartus) e não existe fora do Quartus. Para simular, crie um modelo simples dentro de \`ifdef SIM (ex.: um divisor de clock no lugar do PLL).`;
      return `O módulo "${m[1]}" (usado em "${m[2]}") não foi encontrado. Verifique se o arquivo dele está na pasta, se não foi ignorado como testbench e se o nome está certo.`;
    }
    if (/Re-definition of module/.test(msg) || /Duplicate module/.test(msg))
      return 'O mesmo módulo está definido em dois arquivos. Apague (ou renomeie para .bak) a cópia antiga.';
    if ((m = msg.match(/Can not open file `([^`]+)` for \\?\$readmem/)))
      return `O arquivo "${m[1]}" usado no $readmemh/$readmemb não está na pasta. ` + (/riscv\.hex$/i.test(m[1]) ? 'Se a pasta tiver o riscv.asm, o simulador pode montá-lo (etapa do RISC-V).' : 'Copie-o para a pasta do lab (o caminho é relativo à pasta).');
    if ((m = msg.match(/Module `\\?([\w$]+)' not found|top module `\\?([\w$]+)'/i)) && /not found|does not exist/i.test(msg))
      return 'Escolha o módulo top certo na lista "Módulo top".';
    if (/is implicitly declared/.test(msg))
      return 'Sinal usado sem declaração: provavelmente um erro de digitação no nome. (No Quartus isso também vira um fio de 1 bit.)';
    if (/Multiple edge sensitive events|Unsupported edge/.test(msg))
      return 'Bloco always com sensibilidade não sintetizável. Use "always_ff @(posedge clk)" ou "always_ff @(posedge clk or negedge reset_n)".';
    if (/Found logic loop|combinational loop/i.test(msg))
      return 'Há um laço combinacional (a saída de uma lógica volta para a própria entrada sem passar por registrador).';
    if (/syntax error/.test(msg))
      return 'Erro de sintaxe: confira a linha indicada e a anterior (ponto e vírgula, begin/end, parênteses).';
    return null;
  }

  // Erros do simulador (elementos não suportados)
  function simHint(message, unsupported) {
    const list = unsupported || [];
    const intel = list.find(x => { const m = x.match(/módulo (\S+)/); return m && INTEL.test(m[1]); });
    if (intel) return 'O design usa uma primitiva/IP da Intel (ex.: PLL). Ela não é simulada: crie um modelo simples dentro de `ifdef SIM.';
    if (list.some(x => /^módulo /.test(x))) return 'Há módulos sem definição (caixas-pretas). Confira se todos os arquivos estão na pasta.';
    return null;
  }

  window.DE0Errors = { parseYosysLog, hintFor, simHint, strip };
})();
