/*
 * Modo embutido (?embed=1): o simulador dentro de um <iframe> de outra página, que o
 * controla por postMessage (protocolo descrito em docs/EMBED.md).
 *
 * Este arquivo é carregado antes dos outros scripts: no modo embutido ele isola o
 * armazenamento (as chaves do localStorage ganham um prefixo, para não sobrescrever os
 * projetos do uso normal). A API só é ligada depois, por app.js, com DE0Embed.start(app).
 */
(function () {
  'use strict';
  const PROTOCOLO = 1;
  const params = new URLSearchParams(location.search);
  const active = params.get('embed') === '1';

  /*
   * Origens que podem controlar o simulador. Para usar em outro site, acrescente a origem
   * aqui (de propósito, a lista não vem da URL: qualquer página poderia mudá-la).
   */
  const ORIGENS = [
    'https://joao-terra-png.github.io',
    /^http:\/\/localhost(:\d+)?$/,
    /^http:\/\/127\.0\.0\.1(:\d+)?$/,
  ];
  function origemPermitida(o) {
    return typeof o === 'string' && ORIGENS.some(p => (typeof p === 'string' ? p === o : p.test(o)));
  }

  const PAINEIS = ['placa', 'codigo', 'circuito', 'ondas'];
  function lerPaineis() {
    const pedidos = (params.get('paineis') || '').split(',').map(s => s.trim().toLowerCase()).filter(p => PAINEIS.includes(p));
    return pedidos.length ? [...new Set(pedidos)] : ['placa', 'codigo'];
  }

  // ---------- armazenamento isolado ----------
  const PREFIXO = 'de0cv.embutido:';
  function isolarArmazenamento() {
    let real;
    try { real = window.localStorage; } catch (_) { return; } // armazenamento bloqueado: nada a isolar
    if (!real) return;
    const minhas = () => { const ks = []; for (let i = 0; i < real.length; i++) { const k = real.key(i); if (k && k.startsWith(PREFIXO)) ks.push(k); } return ks; };
    const shim = {
      getItem: k => real.getItem(PREFIXO + k),
      setItem: (k, v) => real.setItem(PREFIXO + k, String(v)),
      removeItem: k => real.removeItem(PREFIXO + k),
      clear: () => minhas().forEach(k => real.removeItem(k)),
      key: i => { const k = minhas()[i]; return k === undefined ? null : k.slice(PREFIXO.length); },
      get length() { return minhas().length; },
    };
    try { Object.defineProperty(window, 'localStorage', { configurable: true, enumerable: true, get: () => shim }); }
    catch (_) { /* navegador não deixa trocar: segue sem isolamento */ }
  }
  if (active) {
    document.documentElement.classList.add('embed');
    isolarArmazenamento();
  }

  // ---------- 7 segmentos ----------
  // HEX é ativo em 0, segmentos na ordem gfedcba (bit 0 = a)
  const SEG = { 0x3F: '0', 0x06: '1', 0x5B: '2', 0x4F: '3', 0x66: '4', 0x6D: '5', 0x7D: '6', 0x07: '7', 0x27: '7', 0x7F: '8', 0x6F: '9', 0x67: '9',
    0x77: 'A', 0x7C: 'B', 0x39: 'C', 0x58: 'C', 0x5E: 'D', 0x79: 'E', 0x71: 'F', 0x40: '-', 0x00: ' ' };
  function decodificarHex(bruto) {
    if (bruto === null || bruto === undefined) return null;
    const d = SEG[~bruto & 0x7F];
    return d === undefined ? null : d;
  }

  // ---------- valores esperados ----------
  // número, "0x1F", "0b101" (aceita ? como "qualquer bit"), ou texto decimal
  function lerValor(v) {
    if (typeof v === 'number') {
      if (!Number.isInteger(v) || v < 0) throw new Error(`valor inválido: ${v}`);
      return { valor: BigInt(v), mascara: null };
    }
    if (typeof v !== 'string') throw new Error(`valor inválido: ${JSON.stringify(v)}`);
    const s = v.trim().replace(/_/g, '');
    if (/^0x[0-9a-f]+$/i.test(s)) return { valor: BigInt(s), mascara: null };
    if (/^0b[01?xX]+$/.test(s)) {
      const bits = s.slice(2);
      let valor = 0n, mascara = 0n;
      for (const c of bits) {
        valor <<= 1n; mascara <<= 1n;
        if (c === '0' || c === '1') { mascara |= 1n; if (c === '1') valor |= 1n; }
      }
      return { valor, mascara: /[?xX]/.test(bits) ? { bits: mascara, largura: bits.length } : null };
    }
    if (/^\d+$/.test(s)) return { valor: BigInt(s), mascara: null };
    throw new Error(`valor inválido: "${v}" (use número, "0x…", "0b…" ou decimal)`);
  }
  function confere(esperado, obtido) {
    const e = lerValor(esperado), o = BigInt(obtido);
    if (!e.mascara) return o === e.valor;
    // bits acima do padrão precisam ser 0; os marcados com ? não importam
    if (o >> BigInt(e.mascara.largura)) return false;
    return (o & e.mascara.bits) === e.valor;
  }
  const bin = (n, w) => '0b' + Number(n).toString(2).padStart(w, '0');
  function palavrasParaValor(p, largura) {
    let v = 0n;
    for (let k = p.length - 1; k >= 0; k--) v = (v << 32n) | BigInt(p[k] >>> 0);
    if (largura % 32) v &= (1n << BigInt(largura)) - 1n;
    return largura <= 53 ? Number(v) : '0x' + v.toString(16).toUpperCase();
  }
  function formatarSaidas(s) {
    return {
      LEDR: s.LEDR,
      HEX: [0, 1, 2, 3, 4, 5].map(i => { const b = s['HEX' + i]; return b === null ? null : { bruto: b, digito: decodificarHex(b) }; }),
    };
  }
  function formatarSinais(r) {
    const o = {};
    for (const x of r.valores) o[x.nome] = palavrasParaValor(x.palavras, x.largura);
    return o;
  }

  // compara um vetor: devolve a lista de diferenças (vazia = passou)
  function avaliar(esperado, obtido) {
    const falhas = [];
    if (!esperado) return falhas;
    if (esperado.LEDR !== undefined && esperado.LEDR !== null) {
      if (obtido.LEDR === null) falhas.push('LEDR: o módulo top não tem a saída LEDR.');
      else if (!confere(esperado.LEDR, obtido.LEDR)) falhas.push(`LEDR: esperado ${typeof esperado.LEDR === 'string' ? esperado.LEDR : bin(esperado.LEDR, 10)}, obtido ${bin(obtido.LEDR, 10)}.`);
    }
    if (esperado.HEX !== undefined && esperado.HEX !== null) {
      // texto: o último caractere é o HEX0 ("0042" = HEX3..HEX0); ? = não confere
      let lista = esperado.HEX;
      if (typeof lista === 'string') lista = lista.split('').reverse().map(c => (c === '?' ? null : c));
      if (!Array.isArray(lista)) throw new Error('esperado.HEX precisa ser texto ("0042") ou lista [HEX0, HEX1, …].');
      lista.forEach((e, i) => {
        if (e === null || e === undefined || i > 5) return;
        const h = obtido.HEX[i];
        if (!h) { falhas.push(`HEX${i}: o módulo top não tem a saída HEX${i}.`); return; }
        if (typeof e === 'number') { if (h.bruto !== e) falhas.push(`HEX${i}: esperado o padrão ${bin(e, 7)}, obtido ${bin(h.bruto, 7)}.`); return; }
        const ed = String(e).toUpperCase();
        if (h.digito !== ed) falhas.push(`HEX${i}: esperado "${ed}", obtido ${h.digito === null ? 'um padrão que não é dígito' : `"${h.digito}"`} (segmentos ${bin(h.bruto, 7)}).`);
      });
    }
    if (esperado.sinais) {
      for (const [nome, e] of Object.entries(esperado.sinais)) {
        if (!obtido.sinais || !(nome in obtido.sinais)) { falhas.push(`${nome}: sinal não encontrado.`); continue; }
        if (!confere(e, obtido.sinais[nome])) falhas.push(`${nome}: esperado ${e}, obtido ${obtido.sinais[nome]}.`);
      }
    }
    return falhas;
  }

  // ---------- API por postMessage ----------
  function start(app) {
    if (!active || window.parent === window) return null;
    let alvo = null; // origem da página-mãe, quando conhecida e permitida
    try {
      const anc = location.ancestorOrigins && location.ancestorOrigins[0];
      if (anc) alvo = origemPermitida(anc) ? anc : false;
    } catch (_) { /* sem ancestorOrigins */ }
    const enviar = (msg, origem) => window.parent.postMessage(Object.assign({ de0: PROTOCOLO }, msg), origem);
    const evento = (type, dados) => { if (alvo) enviar(Object.assign({ type }, dados), alvo); };

    const CAPACIDADES = ['carregarProjeto', 'obterArquivos', 'definirEntradas', 'executar', 'pausar', 'reiniciar', 'avancar', 'lerSaidas', 'lerSinais', 'rodarVetores', 'ping'];
    // sem a origem da página-mãe (Firefox não tem ancestorOrigins), o ready vai para '*': ele não tem dados
    const pronto = () => {
      if (alvo === false) { console.warn('[modo embutido] página-mãe com origem não permitida: a API fica desligada.'); return; }
      enviar({ type: 'ready', versao: PROTOCOLO, capacidades: CAPACIDADES }, alvo || '*');
    };

    const LIM_ARQUIVOS = 300, LIM_BYTES = 8e6;
    function validarArquivos(arqs) {
      if (!arqs || typeof arqs !== 'object' || Array.isArray(arqs)) throw new Error('"arquivos" precisa ser um objeto { "caminho": "conteúdo" }.');
      const ks = Object.keys(arqs);
      if (!ks.length) throw new Error('"arquivos" está vazio.');
      if (ks.length > LIM_ARQUIVOS) throw new Error(`Arquivos demais (máximo ${LIM_ARQUIVOS}).`);
      let total = 0;
      for (const k of ks) {
        if (typeof arqs[k] !== 'string') throw new Error(`O conteúdo de "${k}" precisa ser texto.`);
        if (!k || k.startsWith('/') || /(^|\/)\.\.(\/|$)/.test(k) || /[\\:*?"<>|\0]/.test(k)) throw new Error(`Caminho inválido: "${k}".`);
        total += arqs[k].length;
      }
      if (total > LIM_BYTES) throw new Error('Projeto grande demais (máximo 8 MB de texto).');
    }
    const precisaCircuito = () => { if (!app.loaded()) throw new Error('Nenhum circuito carregado (use carregarProjeto e espere a síntese terminar).'); };
    function entradasValidas(e) {
      if (!e || typeof e !== 'object') throw new Error('Informe as entradas, ex.: { "SW": 5, "KEY": 14 }.');
      for (const k of ['SW', 'KEY']) if (e[k] !== undefined && !(Number.isInteger(e[k]) && e[k] >= 0)) throw new Error(`${k} precisa ser um inteiro não negativo.`);
    }

    const comandos = {
      ping: async () => ({ versao: PROTOCOLO }),
      async carregarProjeto(m) {
        validarArquivos(m.arquivos);
        if (m.top !== undefined && (typeof m.top !== 'string' || !/^[A-Za-z_]\w*$/.test(m.top))) throw new Error('"top" inválido.');
        const r = await app.loadProject(m.arquivos, { top: m.top, nome: typeof m.nome === 'string' ? m.nome.slice(0, 80) : 'exercicio', executar: m.executar !== false });
        return r;
      },
      async obterArquivos(m) {
        const r = app.getFiles();
        if (m.incluirNaoSalvos) r.naoSalvosTexto = app.unsaved();
        return r;
      },
      async definirEntradas(m) {
        precisaCircuito();
        entradasValidas(m);
        const v = app.setInputs({ SW: m.SW, KEY: m.KEY });
        return { entradas: v };
      },
      async executar() { precisaCircuito(); app.run(); return {}; },
      async pausar() { precisaCircuito(); app.stopFreeRun(); return app.simReq('pausar'); },
      async reiniciar() { precisaCircuito(); return app.simReq('reiniciar'); },
      async avancar(m) {
        precisaCircuito();
        if (!Number.isInteger(m.ciclos) || m.ciclos < 0) throw new Error('"ciclos" precisa ser um inteiro não negativo.');
        app.stopFreeRun();
        return app.simReq('avancar', { ciclos: m.ciclos });
      },
      async lerSaidas() {
        precisaCircuito();
        const r = await app.simReq('saidas');
        return Object.assign({ ciclos: r.ciclos }, formatarSaidas(r.saidas));
      },
      async lerSinais(m) {
        precisaCircuito();
        if (!Array.isArray(m.nomes) || !m.nomes.every(n => typeof n === 'string')) throw new Error('"nomes" precisa ser uma lista de nomes de sinais.');
        const r = await app.simReq('sinais', { nomes: m.nomes });
        return { ciclos: r.ciclos, valores: formatarSinais(r), naoEncontrados: r.naoEncontrados };
      },
      async rodarVetores(m) {
        precisaCircuito();
        const vs = m.vetores;
        if (!Array.isArray(vs) || !vs.length) throw new Error('"vetores" precisa ser uma lista não vazia.');
        if (vs.length > 10000) throw new Error('Vetores demais (máximo 10.000).');
        vs.forEach((v, i) => {
          if (!v || typeof v !== 'object') throw new Error(`Vetor ${i}: precisa ser um objeto.`);
          if (v.entradas !== undefined) entradasValidas(v.entradas);
          if (v.ciclos !== undefined && !(Number.isInteger(v.ciclos) && v.ciclos >= 0)) throw new Error(`Vetor ${i}: "ciclos" precisa ser um inteiro não negativo.`);
          // valida os esperados antes de rodar
          try { avaliar(v.esperado, { LEDR: 0, HEX: [0, 1, 2, 3, 4, 5].map(() => ({ bruto: 0x7F, digito: ' ' })), sinais: null }); }
          catch (e) { throw new Error(`Vetor ${i}: ${e.message}`); }
        });
        app.stopFreeRun();
        const pedido = vs.map(v => ({
          entradas: v.entradas || {}, ciclos: v.ciclos || 0,
          sinais: v.esperado && v.esperado.sinais ? Object.keys(v.esperado.sinais) : (Array.isArray(v.lerSinais) ? v.lerSinais : null),
        }));
        const r = await app.simReq('vetores', { reiniciar: m.reiniciar !== false, vetores: pedido });
        // a placa na tela mostra as entradas do último vetor
        const fim = m.reiniciar !== false ? { SW: 0, KEY: 0xF } : {};
        for (const v of vs) Object.assign(fim, v.entradas || {});
        app.setInputs({ SW: fim.SW, KEY: fim.KEY }, false);
        let aprovados = 0;
        const resultados = r.resultados.map((x, i) => {
          const obtido = Object.assign({ ciclos: x.ciclos }, formatarSaidas(x.saidas));
          if (x.sinais) obtido.sinais = formatarSinais(x.sinais);
          const falhas = avaliar(vs[i].esperado, obtido);
          if (x.sinais && x.sinais.naoEncontrados.length) for (const n of x.sinais.naoEncontrados) if (!falhas.some(f => f.startsWith(n + ':'))) falhas.push(`${n}: sinal não encontrado.`);
          const passou = falhas.length === 0;
          if (passou) aprovados++;
          const res = { indice: i, passou, obtido, esperado: vs[i].esperado || {}, falhas };
          if (x.avisos.length) res.avisos = x.avisos;
          if (vs[i].nome) res.nome = vs[i].nome;
          return res;
        });
        return { passou: aprovados === resultados.length, aprovados, total: resultados.length, resultados };
      },
    };

    // um comando por vez, na ordem em que chegam
    let fila = Promise.resolve();
    window.addEventListener('message', ev => {
      if (ev.source !== window.parent) return;
      const m = ev.data;
      if (!m || typeof m !== 'object' || m.de0 === undefined) return;
      if (!origemPermitida(ev.origin)) { console.warn(`[modo embutido] mensagem de ${ev.origin} ignorada: origem não permitida.`); return; }
      if (alvo === null) alvo = ev.origin;
      if (ev.origin !== alvo) { console.warn(`[modo embutido] mensagem de ${ev.origin} ignorada: a página-mãe é ${alvo}.`); return; }
      const id = m.id;
      const responder = r => enviar(Object.assign({ id, type: m.type }, r), alvo);
      if (m.de0 !== PROTOCOLO) { responder({ ok: false, erro: `Versão de protocolo ${m.de0} não suportada (esta é a ${PROTOCOLO}).` }); return; }
      const fn = Object.prototype.hasOwnProperty.call(comandos, m.type) ? comandos[m.type] : null;
      if (!fn) { responder({ ok: false, erro: `Comando desconhecido: ${m.type}` }); return; }
      fila = fila.then(() => fn(m)).then(r => responder(Object.assign({ ok: true }, r)), e => responder({ ok: false, erro: String((e && e.message) || e) }));
    });

    app.on('sintese', d => evento('sintese', d));
    app.on('arquivoAlterado', d => evento('arquivoAlterado', d));
    app.on('console', d => evento('console', d));
    pronto();
    return { evento };
  }

  window.DE0Embed = {
    active, PROTOCOLO, ORIGENS, origemPermitida, decodificarHex, avaliar, lerValor,
    paineis: active ? lerPaineis() : null,
    start,
  };
})();
