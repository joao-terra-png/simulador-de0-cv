/*
 * Núcleo do simulador: lê o netlist JSON do Yosys (módulo top já "achatado")
 * e gera código JavaScript que avalia o circuito ciclo a ciclo.
 *
 * Todo o código fica dentro da função DE0SimCore para que possa ser enviado a
 * um Web Worker como texto (DE0SimCore.toString()), inclusive em file://.
 *
 * Modelo:
 *  - Simulação de 2 estados (x/z viram 0), sem atrasos.
 *  - Cada saída de célula vira um "nó" com 1 ou mais palavras de 32 bits num
 *    Uint32Array (V). Os registradores calculam o próximo valor em N e
 *    copiam para V no commit (semântica de atribuição não bloqueante).
 *  - A lógica combinacional é ordenada topologicamente (Tarjan). Laços falsos
 *    (só aparentes no nível de palavra) são resolvidos por iteração até
 *    estabilizar.
 *  - Domínio de clock = (sinal de clock, borda). Em cada borda do CLOCK_50 o
 *    simulador calcula os sinais de clock, detecta bordas e avalia só os
 *    domínios disparados, repetindo (ciclos delta) enquanto clocks derivados
 *    (ex.: VGA_CLK <= ~VGA_CLK, clk = cnt[N]) mudarem.
 */
function DE0SimCore() {
  'use strict';

  const IGNORE = new Set(['$scopeinfo', '$print', '$check', '$assert', '$assume', '$cover', '$live', '$fair',
    '$specify2', '$specify3', '$specrule', '$meminit', '$meminit_v2', '$initstate', '$anyconst', '$anyseq',
    '$allconst', '$allseq', '$equiv', '$get_tag', '$set_tag', '$original_tag', '$overwrite_tag', '$future_ff']);
  const FF_TYPES = new Set(['$dff', '$dffe', '$adff', '$adffe', '$sdff', '$sdffe', '$sdffce', '$aldff', '$aldffe', '$dffsr', '$dffsre']);
  const LATCH_TYPES = new Set(['$dlatch', '$adlatch', '$dlatchsr', '$sr']);
  const COMB_TYPES = new Set(['$not', '$pos', '$neg', '$and', '$or', '$xor', '$xnor', '$reduce_and', '$reduce_or',
    '$reduce_xor', '$reduce_xnor', '$reduce_bool', '$logic_not', '$logic_and', '$logic_or', '$shl', '$shr', '$sshl',
    '$sshr', '$shift', '$shiftx', '$lt', '$le', '$eq', '$ne', '$eqx', '$nex', '$ge', '$gt', '$add', '$sub', '$mul',
    '$div', '$mod', '$divfloor', '$modfloor', '$pow', '$mux', '$pmux', '$bmux', '$demux', '$bweqx', '$bwmux', '$tribuf',
    '$_BUF_', '$_NOT_', '$_AND_', '$_NAND_', '$_OR_', '$_NOR_', '$_XOR_', '$_XNOR_', '$_ANDNOT_', '$_ORNOT_', '$_MUX_', '$_NMUX_']);
  const MAXDELTA = 64;
  // Cada código gerado recebe um comentário único: se o texto fosse idêntico ao de
  // uma compilação anterior, o V8 reaproveitaria a função e deixaria de
  // especializá-la (o simulador ficava ~30% mais lento após ressintetizar).
  let instanceSeq = 0;
  const uniq = () => `/* instância ${++instanceSeq}-${Date.now()} */
`;
  const FN_CHARS = 8000; // tamanho máximo de cada função gerada (o V8 não otimiza funções enormes)

  const MASK = w => (w >= 32 ? 0xFFFFFFFF : 2 ** w - 1);
  const hex = n => '0x' + (n >>> 0).toString(16);
  const words = w => Math.max(1, Math.ceil(w / 32));
  const fit = (e, w) => (w >= 32 ? `((${e}) >>> 0)` : `((${e}) & ${hex(MASK(w))})`);
  const isLit = e => /^(0x[0-9a-f]+|\d+)$/.test(e);

  function pnum(p) {
    if (p === undefined || p === null || p === '') return 0;
    if (typeof p === 'number') return p;
    const s = String(p).replace(/[^01]/g, '0');
    return s.length <= 52 ? parseInt(s, 2) || 0 : Number(BigInt('0b' + s));
  }
  function pbit(p, i) {
    if (typeof p === 'number') return (p >>> i) & 1;
    if (!p) return 0;
    return p[p.length - 1 - i] === '1' ? 1 : 0;
  }
  // Fatia [lo, lo+len) (LSB = 0) de um parâmetro binário, como string MSB-primeiro.
  function pslice(p, lo, len) {
    let s = typeof p === 'string' ? p : (p >>> 0).toString(2);
    let r = '';
    for (let i = lo + len - 1; i >= lo; i--) r += s[s.length - 1 - i] === '1' ? '1' : '0';
    return r;
  }
  // Valor binário (MSB primeiro) -> palavras de 32 bits (LSB primeiro).
  function constWords(str, width) {
    const w = new Uint32Array(words(width));
    for (let i = 0; i < width; i++) if (str[str.length - 1 - i] === '1') w[i >>> 5] |= 1 << (i & 31);
    return Array.from(w);
  }

  // ---------- operações largas (> 32 bits) via BigInt: caminho lento, raro ----------
  function bigop(t, a, b, aw, bw, as, bs, yw) {
    const sx = (v, w) => (w > 0 && (v >> BigInt(w - 1)) & 1n ? v - (1n << BigInt(w)) : v);
    const s2 = as && bs;
    const A = (as ? sx(a, aw) : a), B = (bs ? sx(b, bw) : b);
    const A2 = s2 ? sx(a, aw) : a, B2 = s2 ? sx(b, bw) : b;
    const cap = v => (v > 100000n ? 100000n : v);
    switch (t) {
      case '$not': return ~A;
      case '$pos': return A;
      case '$neg': return -A;
      case '$and': return A2 & B2;
      case '$or': return A2 | B2;
      case '$xor': return A2 ^ B2;
      case '$xnor': case '$bweqx': return ~(A2 ^ B2);
      case '$add': return A2 + B2;
      case '$sub': return A2 - B2;
      case '$mul': return A2 * B2;
      case '$div': return B2 === 0n ? 0n : A2 / B2;
      case '$mod': return B2 === 0n ? 0n : A2 % B2;
      case '$divfloor': { if (B2 === 0n) return 0n; let q = A2 / B2; if (A2 % B2 !== 0n && (A2 < 0n) !== (B2 < 0n)) q -= 1n; return q; }
      case '$modfloor': { if (B2 === 0n) return 0n; let r = A2 % B2; if (r !== 0n && (r < 0n) !== (B2 < 0n)) r += B2; return r; }
      case '$pow': {
        if (B < 0n) return A === 1n ? 1n : A === -1n ? (B % 2n ? -1n : 1n) : 0n;
        let r = 1n, base = BigInt.asUintN(yw + 1, A), e = B;
        while (e > 0n) { if (e & 1n) r = BigInt.asUintN(yw + 1, r * base); base = BigInt.asUintN(yw + 1, base * base); e >>= 1n; }
        return r;
      }
      case '$lt': return A2 < B2 ? 1n : 0n;
      case '$le': return A2 <= B2 ? 1n : 0n;
      case '$gt': return A2 > B2 ? 1n : 0n;
      case '$ge': return A2 >= B2 ? 1n : 0n;
      case '$eq': case '$eqx': return A2 === B2 ? 1n : 0n;
      case '$ne': case '$nex': return A2 !== B2 ? 1n : 0n;
      case '$logic_not': return a === 0n ? 1n : 0n;
      case '$logic_and': return a !== 0n && b !== 0n ? 1n : 0n;
      case '$logic_or': return a !== 0n || b !== 0n ? 1n : 0n;
      case '$reduce_and': return a === (1n << BigInt(aw)) - 1n ? 1n : 0n;
      case '$reduce_or': case '$reduce_bool': return a !== 0n ? 1n : 0n;
      case '$reduce_xor': case '$reduce_xnor': { let p = 0n, v = a; while (v) { p ^= v & 1n; v >>= 1n; } return t === '$reduce_xor' ? p : p ^ 1n; }
      case '$shl': case '$sshl': return A << cap(b);
      case '$shr': return a >> cap(b);
      case '$sshr': return A >> cap(b);
      case '$shift': case '$shiftx': {
        const L = BigInt(Math.max(yw, aw));
        const ae = BigInt.asUintN(Number(L), A);
        const off = bs ? sx(b, bw) : b;
        return off >= 0n ? ae >> cap(off) : ae << cap(-off);
      }
      default: throw new Error('operação larga não suportada: ' + t);
    }
  }

  // Prelúdio de todo código gerado.
  const PRELUDE = `'use strict';
const V = ctx.V, N = ctx.N, P = ctx.P, MEM = ctx.mems, bigop = ctx.bigop;
function par(x) { x ^= x >>> 16; x ^= x >>> 8; x ^= x >>> 4; return (0x6996 >>> (x & 15)) & 1; }
function xget(A, base, aw, off, w) {
  if (off >= aw || off <= -w) return 0;
  let r;
  if (off >= 0) { const wi = off >>> 5, bi = off & 31; r = A[base + wi] >>> bi; if (bi && ((wi + 1) << 5) < aw) r |= A[base + wi + 1] << (32 - bi); }
  else r = A[base] << -off;
  return w >= 32 ? r >>> 0 : r & (2 ** w - 1);
}
function rev32(x) { x = ((x >>> 1) & 0x55555555) | ((x & 0x55555555) << 1); x = ((x >>> 2) & 0x33333333) | ((x & 0x33333333) << 2); x = ((x >>> 4) & 0x0F0F0F0F) | ((x & 0x0F0F0F0F) << 4); x = ((x >>> 8) & 0x00FF00FF) | ((x & 0x00FF00FF) << 8); return ((x >>> 16) | (x << 16)) >>> 0; }
// valores de 33 a 48 bits como Number (exato até 2^53)
function rdN(base, w, s) { let v = V[base] + V[base + 1] * 4294967296; if (s && v >= 2 ** (w - 1)) v -= 2 ** w; return v; }
function wrN(base, w, v) { const m = 2 ** w; v %= m; if (v < 0) v += m; if (w <= 32) { V[base] = v; return; } V[base] = v % 4294967296; V[base + 1] = Math.floor(v / 4294967296); }
function rdBig(base, w) { let r = 0n; for (let i = Math.max(1, Math.ceil(w / 32)) - 1; i >= 0; i--) r = (r << 32n) | BigInt(V[base + i]); return r; }
function wrBig(base, w, r) { r = BigInt.asUintN(w, r); for (let i = 0, n = Math.max(1, Math.ceil(w / 32)); i < n; i++) { V[base + i] = Number(r & 0xFFFFFFFFn); r >>= 32n; } }
`;

  // =====================================================================
  function compile(json, opts) {
    opts = opts || {};
    const modNames = Object.keys(json.modules || {});
    const topName = opts.top && json.modules[opts.top] ? opts.top
      : modNames.find(k => json.modules[k].attributes && pnum(json.modules[k].attributes.top) === 1) || modNames[0];
    const mod = json.modules[topName];
    if (!mod) throw new Error('módulo top não encontrado no JSON');
    const clockName = opts.clock || 'CLOCK_50';

    let nslots = 0;
    const alloc = w => { const b = nslots; nslots += words(w); return b; };
    const nodes = [];
    const bitSrc = new Map();
    const warnings = [];
    const constInit = [];

    function addNode(kind, name, bits, extra) {
      const node = Object.assign({ id: nodes.length, kind, name, width: bits.length, base: alloc(bits.length), bits }, extra || {});
      nodes.push(node);
      bits.forEach((b, i) => { if (typeof b === 'number') bitSrc.set(b, { node, off: i }); });
      return node;
    }
    const src = b => (typeof b === 'string' ? { c: b === '1' ? 1 : 0 } : bitSrc.get(b) || { c: 0 });

    // ---------- expressões para vetores de bits ----------
    function segExpr(node, off, len, pos) {
      const wi = node.base + (off >>> 5), bi = off & 31;
      const valid = Math.min(32, node.width - (off & ~31));
      let e = `V[${wi}]`;
      if (bi) e = `(${e} >>> ${bi})`;
      if (bi + len < valid) e = `(${e} & ${hex(MASK(len))})`;
      if (pos) e = `(${e} << ${pos})`;
      return e;
    }
    function repExpr(node, off, len, pos) {
      const wi = node.base + (off >>> 5), bi = off & 31;
      const valid = Math.min(32, node.width - (off & ~31));
      let b = `V[${wi}]`;
      if (bi) b = `(${b} >>> ${bi})`;
      if (bi + 1 < valid) b = `(${b} & 1)`;
      let e = len >= 32 ? `(-${b})` : `(-${b} & ${hex(MASK(len))})`;
      if (pos) e = `(${e} << ${pos})`;
      return e;
    }
    function chunkExprs(bits) {
      const n = words(bits.length), res = [];
      for (let k = 0; k < n; k++) {
        const lo = k * 32, hi = Math.min(bits.length, lo + 32);
        let cval = 0;
        const parts = [];
        let i = lo;
        while (i < hi) {
          const s = src(bits[i]);
          if (s.c !== undefined) { if (s.c) cval |= 1 << (i - lo); i++; continue; }
          const t1 = i + 1 < hi ? src(bits[i + 1]) : null;
          let len = 1;
          if (t1 && t1.node === s.node && t1.off === s.off) {
            // mesmo bit repetido (extensão de sinal, {N{x}}): -(bit) & máscara
            while (i + len < hi) { const t = src(bits[i + len]); if (t.node !== s.node || t.off !== s.off) break; len++; }
            parts.push(repExpr(s.node, s.off, len, i - lo));
            i += len;
            continue;
          }
          if (t1 && t1.node === s.node && t1.off === s.off - 1) {
            // bits em ordem invertida (ex.: flip32): extrai o campo e inverte com rev32
            while (i + len < hi) {
              const t = src(bits[i + len]);
              if (t.node !== s.node || t.off !== s.off - len || ((s.off - len) >>> 5) !== (s.off >>> 5)) break;
              len++;
            }
            if (len >= 4) {
              const fld = segExpr(s.node, s.off - len + 1, len, 0);
              let e = `(rev32(${fld}) >>> ${32 - len})`;
              if (i - lo) e = `(${e} << ${i - lo})`;
              parts.push(e);
              i += len;
              continue;
            }
            len = 1;
          }
          while (i + len < hi) {
            const t = src(bits[i + len]);
            if (t.node !== s.node || t.off !== s.off + len || ((s.off + len) & 31) === 0) break;
            len++;
          }
          parts.push(segExpr(s.node, s.off, len, i - lo));
          i += len;
        }
        cval >>>= 0;
        if (!parts.length) { res.push(cval ? hex(cval) : '0'); continue; }
        if (cval) parts.push(hex(cval));
        let e = parts.length === 1 ? parts[0] : `(${parts.join(' | ')})`;
        if (hi - lo === 32 && !/^V\[\d+\]$/.test(e)) e = `(${e} >>> 0)`;
        res.push(e);
      }
      return res;
    }
    const nar = bits => (bits && bits.length ? chunkExprs(bits)[0] : '0');
    const sx = (e, w) => (w < 32 ? `((${e}) << ${32 - w} >> ${32 - w})` : `((${e}) | 0)`);
    const bitAct = (bit, pol) => {
      const e = nar([bit]);
      if (isLit(e)) return String(+(pol ? e !== '0' : e === '0'));
      return pol ? e : `(${e} ^ 1)`;
    };
    // Palavras contíguas com o valor de "bits" (usa o próprio nó se possível).
    function wordsRef(bits, pre) {
      const s0 = bits.length ? src(bits[0]) : null;
      if (s0 && s0.node && s0.off === 0 && s0.node.width === bits.length &&
        bits.every((b, i) => { const s = src(b); return s.node === s0.node && s.off === i; })) return s0.node.base;
      const base = alloc(bits.length);
      chunkExprs(bits).forEach((e, i) => { if (isLit(e)) constInit.push(`V[${base + i}] = ${e};`); else pre.push(`V[${base + i}] = ${e};`); });
      return base;
    }
    // Valor "algum bit = 1" e expressões auxiliares para vetores largos.
    const anyExpr = bits => { const c = chunkExprs(bits); return c.length === 1 ? `(${c[0]} !== 0)` : `((${c.join(' | ')}) !== 0)`; };

    // ---------- portas do módulo top ----------
    const inputs = {}, outputs = {};
    for (const [name, p] of Object.entries(mod.ports)) {
      if (p.direction === 'output') outputs[name] = p.bits;
      else { const n = addNode('input', name, p.bits); inputs[name] = { base: n.base, width: n.width, bits: p.bits }; }
    }

    // ---------- células ----------
    const ffs = [], combs = [], mems = [], unsupported = [], prints = [];
    for (const [cname, c] of Object.entries(mod.cells)) {
      const t = c.type;
      if (t === '$print') {
        // $display/$write em bloco sincronizado (always @(posedge clk)): vai para o console
        const P = c.parameters;
        if (pnum(P.TRG_ENABLE) && c.connections.TRG.length === 1) {
          prints.push({ id: prints.length, cell: c, format: parseFormat(String(P.FORMAT || '')), prio: (pnum(P.PRIORITY) | 0) });
        } else warnings.push('$display fora de bloco com clock (ex.: always @*) não aparece no console do simulador.');
        continue;
      }
      if (IGNORE.has(t)) continue;
      if (FF_TYPES.has(t)) { ffs.push(addNode('ff', cname, c.connections.Q, { cell: c })); continue; }
      if (LATCH_TYPES.has(t)) { combs.push(addNode('comb', cname, c.connections.Q, { cell: c, latch: true })); continue; }
      if (t === '$mem_v2') { mems.push(buildMem(cname, c)); continue; }
      if (COMB_TYPES.has(t)) { combs.push(addNode('comb', cname, c.connections.Y, { cell: c })); continue; }
      unsupported.push(t.startsWith('$') ? `${t} (${cname})` : `módulo ${t.replace(/^\\/, '')} (instância ${cname.replace(/^\\/, '')})`);
    }
    if (unsupported.length) {
      const err = new Error('Elementos não suportados pelo simulador: ' + unsupported.slice(0, 10).join(', ') + (unsupported.length > 10 ? '…' : ''));
      err.unsupported = unsupported;
      throw err;
    }

    function buildMem(cname, c) {
      const P = c.parameters, C = c.connections;
      const W = pnum(P.WIDTH), SIZE = pnum(P.SIZE), ABITS = pnum(P.ABITS);
      let OFF = pnum(P.OFFSET); if (OFF > 0x7fffffff) OFF = OFF - 0x100000000;
      const nR = pnum(P.RD_PORTS), nW = pnum(P.WR_PORTS), wpe = words(W);
      const mem = { name: cname, memid: String(P.MEMID || cname).replace(/^\\/, ''), W, SIZE, OFF, ABITS, wpe, index: mems.length, rd: [], wr: [] };
      const init = new Uint32Array(SIZE * wpe);
      const ini = typeof P.INIT === 'string' ? P.INIT : '';
      if (/1/.test(ini)) {
        const L = ini.length;
        for (let a = 0; a < SIZE; a++) for (let bit = 0; bit < W; bit++) {
          const i = a * W + bit;
          if (i < L && ini[L - 1 - i] === '1') init[a * wpe + (bit >>> 5)] |= 1 << (bit & 31);
        }
      }
      mem.init = init;
      for (let j = 0; j < nW; j++) {
        if (!pbit(P.WR_CLK_ENABLE, j)) warnings.push(`memória ${mem.memid}: porta de escrita assíncrona não suportada (ignorada)`);
        mem.wr.push({
          j, async: !pbit(P.WR_CLK_ENABLE, j), clk: C.WR_CLK[j], pol: pbit(P.WR_CLK_POLARITY, j),
          en: C.WR_EN.slice(j * W, (j + 1) * W), addr: C.WR_ADDR.slice(j * ABITS, (j + 1) * ABITS), data: C.WR_DATA.slice(j * W, (j + 1) * W),
          slot: 0,
        });
      }
      for (let i = 0; i < nR; i++) {
        const sync = !!pbit(P.RD_CLK_ENABLE, i);
        const port = {
          i, sync, clk: C.RD_CLK[i], pol: pbit(P.RD_CLK_POLARITY, i), en: C.RD_EN[i], arst: C.RD_ARST[i], srst: C.RD_SRST[i],
          ceOverSrst: pbit(P.RD_CE_OVER_SRST, i), addr: C.RD_ADDR.slice(i * ABITS, (i + 1) * ABITS),
          initV: constWords(pslice(P.RD_INIT_VALUE, i * W, W), W), arstV: constWords(pslice(P.RD_ARST_VALUE, i * W, W), W),
          srstV: constWords(pslice(P.RD_SRST_VALUE, i * W, W), W),
          transp: Array.from({ length: nW }, (_, j) => pbit(P.RD_TRANSPARENCY_MASK, i * nW + j)),
        };
        const data = C.RD_DATA.slice(i * W, (i + 1) * W);
        const node = addNode(sync ? 'memrd' : 'comb', `${cname}.rd${i}`, data, { mem, port, memrd: true });
        port.node = node;
        mem.rd.push(port);
        if (!sync) combs.push(node);
      }
      return mem;
    }

    // ---------- código de cada nó combinacional ----------
    function inPorts(node) {
      if (node.memrd) return [node.port.addr];
      const c = node.cell, out = node.latch ? 'Q' : 'Y';
      return Object.entries(c.connections).filter(([k]) => k !== out && (!c.port_directions || c.port_directions[k] !== 'output')).map(([, v]) => v);
    }

    function genMemRdAsync(node) {
      const { mem, port } = node, w = node.width, m = `MEM[${mem.index}]`;
      const a = mem.OFF ? `((${nar(port.addr)}) - ${mem.OFF}) >>> 0` : nar(port.addr);
      if (mem.wpe === 1) return `{ const a = ${a}; V[${node.base}] = a < ${mem.SIZE} ? ${m}[a] : 0; }`;
      let s = `{ const a = ${a}; if (a < ${mem.SIZE}) { const b = a * ${mem.wpe}; `;
      for (let k = 0; k < mem.wpe; k++) s += `V[${node.base + k}] = ${m}[b + ${k}]; `;
      s += '} else { ';
      for (let k = 0; k < mem.wpe; k++) s += `V[${node.base + k}] = 0; `;
      return s + '} }';
    }

    function genLatch(node) {
      const c = node.cell, P = c.parameters, C = c.connections, t = c.type, n = words(node.width);
      const lines = [];
      const en = C.EN ? bitAct(C.EN[0], pnum(P.EN_POLARITY)) : null;
      const D = C.D ? chunkExprs(C.D) : null;
      const arst = C.ARST ? bitAct(C.ARST[0], pnum(P.ARST_POLARITY)) : null;
      const K = C.ARST ? constWords(String(P.ARST_VALUE), node.width) : null;
      const SET = C.SET ? chunkExprs(C.SET) : null, CLR = C.CLR ? chunkExprs(C.CLR) : null;
      for (let k = 0; k < n; k++) {
        const q = `V[${node.base + k}]`, kw = Math.min(32, node.width - 32 * k), M = hex(MASK(kw));
        let e = en ? `(${en} ? ${D[k]} : ${q})` : q;
        if (arst) e = `(${arst} ? ${hex(K[k])} : ${e})`;
        if (SET) {
          const s = pnum(P.SET_POLARITY) ? SET[k] : `(~${SET[k]} & ${M})`;
          const r = pnum(P.CLR_POLARITY) ? CLR[k] : `(~${CLR[k]} & ${M})`;
          e = fit(`((${e}) | ${s}) & ~${r}`, kw);
        }
        lines.push(`${q} = ${e};`);
      }
      return lines.join(' ');
    }

    function genComb(node) {
      if (node.memrd) return genMemRdAsync(node);
      if (node.latch) return genLatch(node);
      const c = node.cell, t = c.type, P = c.parameters, C = c.connections;
      const y = node.base, yw = node.width, ny = words(yw);
      const A = C.A || [], B = C.B || [];
      const aw = A.length, bw = B.length;
      const As = pnum(P.A_SIGNED) === 1, Bs = pnum(P.B_SIGNED) === 1, S2 = As && Bs;
      const set1 = e => `V[${y}] = ${e};`; // resultado de 1 bit (palavras altas ficam 0)
      const out = e => `V[${y}] = ${fit(e, yw)};`;
      const narrow = yw <= 32 && aw <= 32 && bw <= 32;
      const a = () => nar(A), b = () => nar(B);
      const ex = (e, w, s) => (s ? sx(e, w) : e); // extensão para 32 bits (com sinal se s)

      // Portas lógicas de 1 bit (células $_X_)
      if (t.startsWith('$_')) {
        const g = p => nar(C[p]);
        switch (t) {
          case '$_BUF_': return set1(g('A'));
          case '$_NOT_': return set1(`${g('A')} ^ 1`);
          case '$_AND_': return set1(`${g('A')} & ${g('B')}`);
          case '$_NAND_': return set1(`(${g('A')} & ${g('B')}) ^ 1`);
          case '$_OR_': return set1(`${g('A')} | ${g('B')}`);
          case '$_NOR_': return set1(`(${g('A')} | ${g('B')}) ^ 1`);
          case '$_XOR_': return set1(`${g('A')} ^ ${g('B')}`);
          case '$_XNOR_': return set1(`(${g('A')} ^ ${g('B')}) ^ 1`);
          case '$_ANDNOT_': return set1(`${g('A')} & (${g('B')} ^ 1)`);
          case '$_ORNOT_': return set1(`${g('A')} | (${g('B')} ^ 1)`);
          case '$_MUX_': return set1(`${g('S')} ? ${g('B')} : ${g('A')}`);
          case '$_NMUX_': return set1(`(${g('S')} ? ${g('B')} : ${g('A')}) ^ 1`);
        }
      }

      // Multiplexadores (qualquer largura, por palavra)
      if (t === '$mux' || t === '$pmux' || t === '$tribuf' || t === '$bwmux') {
        const Ac = chunkExprs(A);
        if (t === '$tribuf') {
          const en = nar(C.EN);
          return Ac.map((e, k) => `V[${y + k}] = ${en} ? ${e} : 0;`).join(' ');
        }
        if (t === '$bwmux') {
          const Bc = chunkExprs(B), Sc = chunkExprs(C.S);
          return Ac.map((e, k) => `V[${y + k}] = ${fit(`(${e} & ~${Sc[k]}) | (${Bc[k]} & ${Sc[k]})`, Math.min(32, yw - 32 * k))};`).join(' ');
        }
        const S = C.S, n = S.length;
        const cases = [];
        for (let i = 0; i < n; i++) cases.push({ s: nar([S[i]]), v: chunkExprs(B.slice(i * yw, (i + 1) * yw)) });
        if (ny === 1) {
          let e = Ac[0];
          for (let i = n - 1; i >= 0; i--) e = `${cases[i].s} ? ${cases[i].v[0]} : ${e}`;
          return `V[${y}] = ${e};`;
        }
        const assign = v => v.map((e, k) => `V[${y + k}] = ${e};`).join(' ');
        let s = '';
        cases.forEach((cs, i) => { s += `${i ? ' else ' : ''}if (${cs.s}) { ${assign(cs.v)} }`; });
        return `${s} else { ${assign(Ac)} }`;
      }

      if (t === '$bmux') {
        const S = nar(C.S), W = yw;
        if (aw <= 32) return out(`${a()} >>> ((${S}) * ${W})`);
        const pre = [];
        const ab = wordsRef(A, pre);
        let s = pre.join(' ') + ` { const o = (${S}) * ${W}; `;
        for (let k = 0; k < ny; k++) s += `V[${y + k}] = xget(V, ${ab}, ${aw}, o + ${32 * k}, ${Math.min(32, yw - 32 * k)}); `;
        return `{ ${s}} }`;
      }

      if (t === '$demux') {
        const S = nar(C.S), W = aw;
        if (yw <= 32) return out(`${a()} << ((${S}) * ${W})`);
        if (W > 32) {
          const pre = [];
          const ab = wordsRef(A, pre);
          return `{ ${pre.join(' ')} const s = ${S}; wrBig(${y}, ${yw}, rdBig(${ab}, ${aw}) << BigInt(s * ${W})); }`;
        }
        let s = `{ const s = ${S}, v = ${a()}, o = s * ${W}; `;
        for (let k = 0; k < ny; k++) s += `V[${y + k}] = 0; `;
        s += `if (o < ${yw}) { const wi = o >>> 5, bi = o & 31; V[${y} + wi] = v << bi; if (bi && bi + ${W} > 32) V[${y} + wi + 1] = v >>> (32 - bi); } }`;
        return s;
      }

      // Deslocamentos com A largo e Y estreito/largo (indexação de vetores: $shiftx)
      if ((t === '$shiftx' || t === '$shift') && !(As && yw > aw) && (aw > 32 || yw > 32) && bw <= 32) {
        const pre = [];
        const ab = wordsRef(A, pre);
        const off = Bs ? sx(b(), bw) : b();
        let s = pre.join(' ') + ` { const o = ${off}; `;
        for (let k = 0; k < ny; k++) s += `V[${y + k}] = xget(V, ${ab}, ${aw}, o + ${32 * k}, ${Math.min(32, yw - 32 * k)}); `;
        return `{ ${s}} }`;
      }

      // Bit a bit e reduções largas sem extensão de sinal: por palavra
      if (!narrow && ['$and', '$or', '$xor', '$xnor', '$bweqx', '$not'].includes(t) && !As && !Bs) {
        const Ac = chunkExprs(A.length >= yw ? A.slice(0, yw) : A.concat(Array(yw - A.length).fill('0')));
        const Bc = t === '$not' ? null : chunkExprs(B.length >= yw ? B.slice(0, yw) : B.concat(Array(yw - B.length).fill('0')));
        const op = { $and: '&', $or: '|', $xor: '^', $xnor: '^', $bweqx: '^' }[t];
        return Ac.map((e, k) => {
          const kw = Math.min(32, yw - 32 * k);
          const v = t === '$not' ? `~${e}` : (t === '$xnor' || t === '$bweqx') ? `~(${e} ^ ${Bc[k]})` : `${e} ${op} ${Bc[k]}`;
          return `V[${y + k}] = ${fit(v, kw)};`;
        }).join(' ');
      }
      if (!narrow && ['$reduce_or', '$reduce_bool', '$logic_not', '$reduce_and', '$reduce_xor', '$reduce_xnor', '$logic_and', '$logic_or'].includes(t) && yw <= 32) {
        const Ac = chunkExprs(A);
        switch (t) {
          case '$reduce_or': case '$reduce_bool': return set1(`${anyExpr(A)} ? 1 : 0`);
          case '$logic_not': return set1(`${anyExpr(A)} ? 0 : 1`);
          case '$logic_and': return set1(`${anyExpr(A)} && ${anyExpr(B)} ? 1 : 0`);
          case '$logic_or': return set1(`${anyExpr(A)} || ${anyExpr(B)} ? 1 : 0`);
          case '$reduce_and': return set1(`(${Ac.map((e, k) => `${e} === ${hex(MASK(Math.min(32, aw - 32 * k)))}`).join(' && ')}) ? 1 : 0`);
          case '$reduce_xor': return set1(`par(${Ac.join(' ^ ')})`);
          case '$reduce_xnor': return set1(`par(${Ac.join(' ^ ')}) ^ 1`);
        }
      }
      if (!narrow && (t === '$eq' || t === '$ne' || t === '$eqx' || t === '$nex') && !S2 && yw <= 32) {
        const L = Math.max(aw, bw);
        const pad = (X) => (X.length < L ? X.concat(Array(L - X.length).fill('0')) : X);
        const Ac = chunkExprs(pad(A)), Bc = chunkExprs(pad(B));
        const eq = Ac.map((e, k) => `${e} === ${Bc[k]}`).join(' && ');
        return set1(t === '$eq' || t === '$eqx' ? `(${eq}) ? 1 : 0` : `(${eq}) ? 0 : 1`);
      }

      if (narrow) {
        switch (t) {
          case '$not': return out(`~${ex(a(), aw, As)}`);
          case '$pos': return out(ex(a(), aw, As));
          case '$neg': return out(`-${ex(a(), aw, As)}`);
          case '$and': return out(`${ex(a(), aw, S2)} & ${ex(b(), bw, S2)}`);
          case '$or': return out(`${ex(a(), aw, S2)} | ${ex(b(), bw, S2)}`);
          case '$xor': return out(`${ex(a(), aw, S2)} ^ ${ex(b(), bw, S2)}`);
          case '$xnor': case '$bweqx': return out(`~(${ex(a(), aw, S2)} ^ ${ex(b(), bw, S2)})`);
          case '$add': return out(`${ex(a(), aw, S2)} + ${ex(b(), bw, S2)}`);
          case '$sub': return out(`${ex(a(), aw, S2)} - ${ex(b(), bw, S2)}`);
          case '$mul': return out(`Math.imul(${ex(a(), aw, S2)}, ${ex(b(), bw, S2)})`);
          case '$div': return `{ const x = ${ex(a(), aw, S2)}, d = ${ex(b(), bw, S2)}; V[${y}] = d === 0 ? 0 : ${fit('Math.trunc(x / d)', yw)}; }`;
          case '$mod': return `{ const x = ${ex(a(), aw, S2)}, d = ${ex(b(), bw, S2)}; V[${y}] = d === 0 ? 0 : ${fit('x % d', yw)}; }`;
          case '$divfloor': return `{ const x = ${ex(a(), aw, S2)}, d = ${ex(b(), bw, S2)}; V[${y}] = d === 0 ? 0 : ${fit('Math.floor(x / d)', yw)}; }`;
          case '$modfloor': return `{ const x = ${ex(a(), aw, S2)}, d = ${ex(b(), bw, S2)}; let r = x % d; if (r !== 0 && (r < 0) !== (d < 0)) r += d; V[${y}] = d === 0 ? 0 : ${fit('r', yw)}; }`;
          case '$lt': case '$le': case '$gt': case '$ge': case '$eq': case '$ne': case '$eqx': case '$nex': {
            const op = { $lt: '<', $le: '<=', $gt: '>', $ge: '>=', $eq: '===', $ne: '!==', $eqx: '===', $nex: '!==' }[t];
            return set1(`(${ex(a(), aw, S2)} ${op} ${ex(b(), bw, S2)}) ? 1 : 0`);
          }
          case '$logic_not': return set1(`${a()} === 0 ? 1 : 0`);
          case '$logic_and': return set1(`(${a()} !== 0 && ${b()} !== 0) ? 1 : 0`);
          case '$logic_or': return set1(`(${a()} !== 0 || ${b()} !== 0) ? 1 : 0`);
          case '$reduce_and': return set1(`${a()} === ${hex(MASK(aw))} ? 1 : 0`);
          case '$reduce_or': case '$reduce_bool': return set1(`${a()} !== 0 ? 1 : 0`);
          case '$reduce_xor': return set1(`par(${a()})`);
          case '$reduce_xnor': return set1(`par(${a()}) ^ 1`);
          case '$shl': case '$sshl': return `{ const s = ${b()}; V[${y}] = s >= ${yw} ? 0 : ${fit(`${ex(a(), aw, As)} << s`, yw)}; }`;
          case '$shr': return `{ const s = ${b()}; V[${y}] = s >= ${aw} ? 0 : ${fit(`${a()} >>> s`, yw)}; }`;
          case '$sshr':
            if (!As) return `{ const s = ${b()}; V[${y}] = s >= ${aw} ? 0 : ${fit(`${a()} >>> s`, yw)}; }`;
            return `{ const s = ${b()}; V[${y}] = ${fit(`${sx(a(), aw)} >> (s > 31 ? 31 : s)`, yw)}; }`;
          case '$shift': case '$shiftx': {
            const L = Math.max(yw, aw);
            const ae = As ? fit(sx(a(), aw), L) : a();
            const off = Bs ? sx(b(), bw) : b();
            return `{ const o = ${off}, v = ${ae}; V[${y}] = o >= 0 ? (o >= 32 ? 0 : ${fit('v >>> o', yw)}) : (o <= -32 ? 0 : ${fit('v << -o', yw)}); }`;
          }
        }
      }
      // Caminho médio: até 48 bits cabem exatos num Number (ex.: subtração de 33 bits da ALU)
      const L = Math.max(aw, bw, yw);
      if (L <= 48 && ['$add', '$sub', '$neg', '$pos', '$lt', '$le', '$gt', '$ge', '$eq', '$ne', '$eqx', '$nex', '$shr', '$sshr'].includes(t)) {
        const pre = [];
        // leitura como Number: palavra baixa + palavra alta (com sinal estendido se s)
        const opnd = (X, w, s) => {
          if (w <= 32) return s ? sx(nar(X), w) : nar(X);
          const bs = wordsRef(X, pre);
          const hiw = s ? `((V[${bs + 1}] << ${64 - w}) >> ${64 - w})` : `V[${bs + 1}]`;
          return `(V[${bs}] + ${hiw} * 4294967296)`;
        };
        const P = pre; // wordsRef preenche "pre" ao gerar os operandos
        // escrita: v >>> 0 dá os 32 bits baixos de qualquer inteiro exato (< 2^53)
        const store = v => (yw <= 32 ? `{ const v = ${v}; V[${y}] = ${fit('v', yw)}; }`
          : `{ const v = ${v}; V[${y}] = v >>> 0; V[${y + 1}] = Math.floor(v / 4294967296) & ${hex(MASK(yw - 32))}; }`);
        let body;
        switch (t) {
          case '$add': body = store(`${opnd(A, aw, S2)} + ${opnd(B, bw, S2)}`); break;
          case '$sub': body = store(`${opnd(A, aw, S2)} - ${opnd(B, bw, S2)}`); break;
          case '$neg': body = store(`-${opnd(A, aw, As)}`); break;
          case '$pos': body = store(opnd(A, aw, As)); break;
          case '$shr': body = `{ const s = ${b()}; ${store(`s >= ${aw} ? 0 : Math.floor(${opnd(A, aw, false)} / 2 ** s)`)} }`; break;
          case '$sshr': body = `{ const s = ${b()}; ${store(`Math.floor(${opnd(A, aw, As)} / 2 ** (s > 60 ? 60 : s))`)} }`; break;
          default: {
            const op = { $lt: '<', $le: '<=', $gt: '>', $ge: '>=', $eq: '===', $ne: '!==', $eqx: '===', $nex: '!==' }[t];
            body = `V[${y}] = (${opnd(A, aw, S2)} ${op} ${opnd(B, bw, S2)}) ? 1 : 0;`;
          }
        }
        if (bw > 32 && (t === '$shr' || t === '$sshr')) body = null; // quantidade de deslocamento enorme: caminho genérico
        if (body) return `{ ${P.join(' ')} ${body} }`;
      }
      // Caminho genérico com BigInt (operandos ou resultado com mais de 32 bits)
      if (['$pmux', '$mux'].includes(t)) throw new Error('interno: mux');
      const pre = [];
      const ab = aw ? wordsRef(A, pre) : -1, bb = bw ? wordsRef(B, pre) : -1;
      const ra = aw ? `rdBig(${ab}, ${aw})` : '0n', rb = bw ? `rdBig(${bb}, ${bw})` : '0n';
      return `{ ${pre.join(' ')} wrBig(${y}, ${yw}, bigop('${t}', ${ra}, ${rb}, ${aw}, ${bw}, ${As}, ${Bs}, ${yw})); }`;
    }

    for (const n of combs) n.code = genComb(n);

    // ---------- ordenação topológica (Tarjan iterativo) ----------
    const depsOf = node => {
      if (node.deps) return node.deps;
      const set = new Set();
      for (const bits of inPorts(node)) for (const b of bits) { const s = src(b); if (s.node && s.node.kind === 'comb') set.add(s.node); }
      node.selfLoop = set.has(node);
      return (node.deps = Array.from(set));
    };
    const sccs = [];
    {
      let index = 0;
      const idx = new Map(), low = new Map(), onStack = new Set(), stack = [];
      for (const v of combs) {
        if (idx.has(v)) continue;
        const work = [[v, 0]];
        idx.set(v, index); low.set(v, index); index++; stack.push(v); onStack.add(v);
        while (work.length) {
          const top = work[work.length - 1], u = top[0], ds = depsOf(u);
          if (top[1] < ds.length) {
            const w = ds[top[1]++];
            if (!idx.has(w)) { idx.set(w, index); low.set(w, index); index++; stack.push(w); onStack.add(w); work.push([w, 0]); }
            else if (onStack.has(w)) low.set(u, Math.min(low.get(u), idx.get(w)));
          } else {
            work.pop();
            if (work.length) { const p = work[work.length - 1][0]; low.set(p, Math.min(low.get(p), low.get(u))); }
            if (low.get(u) === idx.get(u)) {
              const comp = []; let w;
              do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== u);
              comp.reverse();
              const k = sccs.length;
              comp.forEach(n => { n.scc = k; });
              sccs.push({ nodes: comp, loop: comp.length > 1 || comp[0].selfLoop });
            }
          }
        }
      }
    }
    const loops = sccs.filter(s => s.loop);
    for (const s of loops) {
      const names = s.nodes.map(n => n.name.replace(/^\\/, '').replace(/^\$[^$]*\$/, '')).slice(0, 6);
      warnings.push(`Possível laço combinacional (${s.nodes.length} células): ${names.join(', ')}${s.nodes.length > 6 ? '…' : ''}`);
    }
    function sccCode(s) {
      if (s.code) return s.code;
      if (!s.loop) return (s.code = s.nodes[0].code);
      const ws = [];
      for (const n of s.nodes) for (let k = 0; k < words(n.width); k++) ws.push(n.base + k);
      const body = s.nodes.map(n => n.code).join('\n');
      const lim = s.nodes.length + 2;
      return (s.code = `for (let it = 0; ; it++) { ${ws.map((w, i) => `const o${i} = V[${w}];`).join(' ')}\n${body}\nif ((${ws.map((w, i) => `V[${w}] === o${i}`).join(' && ')}) || it >= ${lim}) { if (it >= ${lim}) ctx.loopHits++; break; } }`);
    }
    // Cone: SCCs combinacionais necessárias para calcular "bitsLists".
    function cone(bitsLists, exclude) {
      const seen = new Set(), st = [];
      const push = n => { if (n && n.kind === 'comb' && !seen.has(n) && !(exclude && exclude.has(n))) { seen.add(n); st.push(n); } };
      for (const bits of bitsLists) for (const b of bits) push(src(b).node);
      while (st.length) {
        const n = st.pop();
        for (const d of depsOf(n)) push(d);
        for (const p of sccs[n.scc].nodes) push(p);
      }
      const ks = Array.from(new Set(Array.from(seen, n => n.scc))).sort((x, y) => x - y);
      return { nodes: seen, sccs: ks };
    }

    // ---------- clocks, domínios e controles assíncronos ----------
    const clocks = [], clockIdx = new Map();
    const clockOf = bit => {
      const key = typeof bit === 'number' ? bit : 'c' + bit;
      if (!clockIdx.has(key)) { clockIdx.set(key, clocks.length); clocks.push({ bit, expr: nar([bit]) }); }
      return clockIdx.get(key);
    };
    const domains = new Map();
    const domainOf = (bit, pol) => {
      if (typeof bit === 'string') return null; // clock constante: nunca dispara
      const ci = clockOf(bit), key = ci + ':' + pol;
      if (!domains.has(key)) domains.set(key, { ci, pol, ffs: [], rds: [], wrs: [], prs: [], inBits: [] });
      return domains.get(key);
    };
    // $print: avaliado na borda do seu clock, com os valores de antes da borda
    prints.sort((a, b) => b.prio - a.prio);
    for (const pr of prints) {
      const C = pr.cell.connections, P = pr.cell.parameters;
      const d = domainOf(C.TRG[0], pbit(P.TRG_POLARITY, 0));
      if (d) { d.prs.push(pr); d.inBits.push(C.EN, C.ARGS); }
    }
    const asyncBits = [];
    const asyncStmts = [];
    for (const n of ffs) {
      const c = n.cell, C = c.connections, P = c.parameters;
      const d = domainOf(C.CLK[0], pnum(P.CLK_POLARITY));
      if (d) { d.ffs.push(n); for (const k of ['D', 'EN', 'SRST', 'ARST', 'ALOAD', 'AD', 'SET', 'CLR']) if (C[k]) d.inBits.push(C[k]); }
      for (const k of ['ARST', 'ALOAD', 'AD', 'SET', 'CLR']) if (C[k]) asyncBits.push(C[k]);
    }
    for (const m of mems) {
      for (const wp of m.wr) {
        if (wp.async) continue;
        wp.slot = alloc(32 * (1 + 2 * m.wpe)); // endereço | máscara(s) | dado(s)
        const d = domainOf(wp.clk, wp.pol);
        if (d) { d.wrs.push({ m, wp }); d.inBits.push(wp.en, wp.addr, wp.data); }
      }
      for (const rp of m.rd) {
        if (!rp.sync) continue;
        const d = domainOf(rp.clk, rp.pol);
        if (d) { d.rds.push({ m, rp }); d.inBits.push(rp.addr, [rp.en], [rp.srst], [rp.arst]); }
        if (typeof rp.arst === 'number') asyncBits.push([rp.arst]);
      }
    }
    const clockCone = cone([clocks.map(c => c.bit), ...asyncBits], null);

    // controles assíncronos (aplicados por nível)
    for (const n of ffs) {
      const c = n.cell, C = c.connections, P = c.parameters, nw = words(n.width);
      if (C.ARST) {
        const act = bitAct(C.ARST[0], pnum(P.ARST_POLARITY)), K = constWords(String(P.ARST_VALUE), n.width);
        if (act !== '0') asyncStmts.push(`if (${act}) { ${K.map((v, k) => `if (V[${n.base + k}] !== ${hex(v)}) { V[${n.base + k}] = ${hex(v)}; ch = 1; }`).join(' ')} }`);
      }
      if (C.ALOAD) {
        const act = bitAct(C.ALOAD[0], pnum(P.ALOAD_POLARITY)), AD = chunkExprs(C.AD);
        if (act !== '0') asyncStmts.push(`if (${act}) { ${AD.map((e, k) => `{ const v = ${e}; if (V[${n.base + k}] !== v) { V[${n.base + k}] = v; ch = 1; } }`).join(' ')} }`);
      }
      if (C.SET) {
        const S = chunkExprs(C.SET), R = chunkExprs(C.CLR);
        for (let k = 0; k < nw; k++) {
          const M = hex(MASK(Math.min(32, n.width - 32 * k)));
          const s = pnum(P.SET_POLARITY) ? S[k] : `(~${S[k]} & ${M})`, r = pnum(P.CLR_POLARITY) ? R[k] : `(~${R[k]} & ${M})`;
          asyncStmts.push(`{ const v = ${fit(`(V[${n.base + k}] | ${s}) & ~${r}`, 32)}; if (v !== V[${n.base + k}]) { V[${n.base + k}] = v; ch = 1; } }`);
        }
      }
    }
    for (const m of mems) for (const rp of m.rd) {
      if (!rp.sync || typeof rp.arst !== 'number') continue;
      const act = nar([rp.arst]);
      asyncStmts.push(`if (${act}) { ${rp.arstV.map((v, k) => `if (V[${rp.node.base + k}] !== ${hex(v)}) { V[${rp.node.base + k}] = ${hex(v)}; ch = 1; }`).join(' ')} }`);
    }

    // ---------- amostragem / commit de cada domínio ----------
    function ffSample(n, enOv) {
      const c = n.cell, C = c.connections, P = c.parameters, t = c.type, nw = words(n.width);
      const D = chunkExprs(C.D);
      // enOv: '1'/'0' quando o enable já foi testado por fora (avaliação com guarda)
      const en = C.EN ? (enOv || bitAct(C.EN[0], pnum(P.EN_POLARITY))) : null;
      const srst = C.SRST ? bitAct(C.SRST[0], pnum(P.SRST_POLARITY)) : null;
      const arst = C.ARST ? bitAct(C.ARST[0], pnum(P.ARST_POLARITY)) : null;
      const aload = C.ALOAD ? bitAct(C.ALOAD[0], pnum(P.ALOAD_POLARITY)) : null;
      const AD = C.AD ? chunkExprs(C.AD) : null;
      const Ks = C.SRST ? constWords(String(P.SRST_VALUE), n.width) : null;
      const Ka = C.ARST ? constWords(String(P.ARST_VALUE), n.width) : null;
      const S = C.SET ? chunkExprs(C.SET) : null, R = C.CLR ? chunkExprs(C.CLR) : null;
      const out = [];
      for (let k = 0; k < nw; k++) {
        const q = `V[${n.base + k}]`, kw = Math.min(32, n.width - 32 * k), M = hex(MASK(kw));
        let e = D[k];
        if (t === '$sdffce') e = en === '0' ? q : en === '1' ? `(${srst} ? ${hex(Ks[k])} : ${e})` : `(${en} ? (${srst} ? ${hex(Ks[k])} : ${e}) : ${q})`;
        else {
          if (en && en !== '1') e = en === '0' ? q : `(${en} ? ${e} : ${q})`;
          if (srst && srst !== '0') e = `(${srst} ? ${hex(Ks[k])} : ${e})`;
        }
        if (arst && arst !== '0') e = `(${arst} ? ${hex(Ka[k])} : ${e})`;
        if (aload && aload !== '0') e = `(${aload} ? ${AD[k]} : ${e})`;
        if (S) {
          const s = pnum(P.SET_POLARITY) ? S[k] : `(~${S[k]} & ${M})`, r = pnum(P.CLR_POLARITY) ? R[k] : `(~${R[k]} & ${M})`;
          e = fit(`((${e}) | ${s}) & ~${r}`, kw);
        }
        out.push(`N[${n.base + k}] = ${e};`);
      }
      return out.join(' ');
    }
    const ffCommit = n => Array.from({ length: words(n.width) }, (_, k) => `V[${n.base + k}] = N[${n.base + k}];`).join(' ');

    function wrSample({ m, wp }, enOv) {
      const s = wp.slot, wpe = m.wpe;
      if (enOv === '0') return Array.from({ length: wpe }, (_, k) => `N[${s + 1 + k}] = 0;`).join(' ');
      const addr = m.OFF ? `((${nar(wp.addr)}) - ${m.OFF}) >>> 0` : nar(wp.addr);
      const same = wp.en.every(b => b === wp.en[0]);
      const D = chunkExprs(wp.data);
      let code = `N[${s}] = ${addr}; `;
      if (same) {
        const e = enOv || nar([wp.en[0]]);
        for (let k = 0; k < wpe; k++) code += `N[${s + 1 + k}] = ${e} ? ${hex(MASK(Math.min(32, m.W - 32 * k)))} : 0; `;
      } else {
        const E = chunkExprs(wp.en);
        for (let k = 0; k < wpe; k++) code += `N[${s + 1 + k}] = ${E[k]}; `;
      }
      for (let k = 0; k < wpe; k++) code += `N[${s + 1 + wpe + k}] = ${D[k]}; `;
      return code;
    }
    function wrCommit({ m, wp }) {
      const s = wp.slot, wpe = m.wpe, mm = `MEM[${m.index}]`;
      let code = `{ const a = N[${s}]; if (a < ${m.SIZE}) { const b = a * ${wpe}; `;
      for (let k = 0; k < wpe; k++) code += `{ const mk = N[${s + 1 + k}]; if (mk) ${mm}[b + ${k}] = (${mm}[b + ${k}] & ~mk) | (N[${s + 1 + wpe + k}] & mk); } `;
      return code + '} }';
    }
    function rdSample({ m, rp }, dom, enOv) {
      const n = rp.node, wpe = m.wpe, mm = `MEM[${m.index}]`;
      const en = enOv || nar([rp.en]), srst = nar([rp.srst]), arst = typeof rp.arst === 'number' ? nar([rp.arst]) : '0';
      if (en === '0') { // habilitação desligada: só reset síncrono/assíncrono ou mantém
        return Array.from({ length: wpe }, (_, k) => {
          const q = `V[${n.base + k}]`;
          let e = rp.ceOverSrst ? q : `(${srst} ? ${hex(rp.srstV[k])} : ${q})`;
          if (arst !== '0') e = `(${arst} ? ${hex(rp.arstV[k])} : ${e})`;
          return `N[${n.base + k}] = ${e};`;
        }).join(' ');
      }
      const addr = m.OFF ? `((${nar(rp.addr)}) - ${m.OFF}) >>> 0` : nar(rp.addr);
      let code = `{ const a = ${addr}; const ok = a < ${m.SIZE}; `;
      for (let k = 0; k < wpe; k++) code += `let v${k} = ok ? ${mm}[a * ${wpe} + ${k}] : 0; `;
      for (const w of dom.wrs) {
        if (w.m !== m || !rp.transp[w.wp.j]) continue;
        const s = w.wp.slot;
        code += `if (N[${s}] === a) { ${Array.from({ length: wpe }, (_, k) => `{ const mk = N[${s + 1 + k}]; v${k} = (v${k} & ~mk) | (N[${s + 1 + wpe + k}] & mk); }`).join(' ')} } `;
      }
      for (let k = 0; k < wpe; k++) {
        const q = `V[${n.base + k}]`;
        let e = rp.ceOverSrst ? `(${en} ? (${srst} ? ${hex(rp.srstV[k])} : v${k}) : ${q})` : `(${srst} ? ${hex(rp.srstV[k])} : (${en} ? v${k} : ${q}))`;
        if (arst !== '0') e = `(${arst} ? ${hex(rp.arstV[k])} : ${e})`;
        code += `N[${n.base + k}] = ${e}; `;
      }
      return code + '}';
    }

    // ---------- geração das funções ----------
    const fnDefs = [];
    function emit(stmts, retCh) {
      // trechos pequenos vão direto no lugar (chamar função custaria mais que o corpo)
      if (!retCh) { const total = stmts.reduce((s, x) => s + x.length, 0); if (total <= 600) return stmts.join('\n'); }
      const calls = [];
      let cur = [], len = 0;
      const flush = () => {
        if (!cur.length) return;
        const name = 'f' + fnDefs.length;
        fnDefs.push(retCh ? `function ${name}() { let ch = 0;\n${cur.join('\n')}\nreturn ch; }` : `function ${name}() {\n${cur.join('\n')}\n}`);
        calls.push(retCh ? `ch |= ${name}();` : `${name}();`);
        cur = []; len = 0;
      };
      for (const s of stmts) { if (len + s.length > FN_CHARS) flush(); cur.push(s); len += s.length; }
      flush();
      return calls.join(' ');
    }
    const coneStmts = cn => cn.sccs.map(k => sccCode(sccs[k]));

    const clockConeCall = emit(coneStmts(clockCone));
    const asyncCall = emit(asyncStmts, true);
    const domList = Array.from(domains.values());
    const clk50 = inputs[clockName] && inputs[clockName].width >= 1 ? inputs[clockName].bits[0] : null;
    /*
     * Avaliação com "guarda" por habilitação: a lógica que só alimenta o D de
     * registradores (ou portas de memória) com o mesmo enable vai para dentro de
     * "if (enable) { ... }". O que é usado por mais de um grupo, ou sempre, é
     * avaliado antes. Ex.: num processador multiciclo, a ALU e o próximo PC só
     * são calculados no estado em que o PC/registradores são escritos.
     */
    const lit = e => e === '0' || e === '1';
    function planDomain(d, allow) {
      const gates = new Map();
      const gate = e => { if (!gates.has(e)) gates.set(e, { expr: e, ffs: [], rds: [], wrs: [], bits: [] }); return gates.get(e); };
      const alwaysBits = [], alwaysFfs = [], alwaysRds = [], alwaysWrs = [];
      const transpWr = new Set();
      for (const r of d.rds) d.wrs.forEach(w => { if (w.m === r.m && r.rp.transp[w.wp.j]) { transpWr.add(w); transpWr.add(r); } });
      for (const f of d.ffs) {
        const C = f.cell.connections, P = f.cell.parameters;
        const en = C.EN ? bitAct(C.EN[0], pnum(P.EN_POLARITY)) : null;
        const others = ['EN', 'SRST', 'ARST', 'ALOAD', 'AD', 'SET', 'CLR'].filter(k => C[k]).map(k => C[k]);
        if (allow && en && !lit(en)) { const g = gate(en); g.ffs.push(f); g.bits.push(C.D); alwaysBits.push(...others); }
        else { alwaysFfs.push(f); alwaysBits.push(C.D, ...others); }
      }
      for (const r of d.rds) {
        const en = nar([r.rp.en]);
        const ctl = [[r.rp.en], [r.rp.srst], [r.rp.arst]];
        if (allow && !lit(en) && !transpWr.has(r)) { const g = gate(en); g.rds.push(r); g.bits.push(r.rp.addr); alwaysBits.push(...ctl); }
        else { alwaysRds.push(r); alwaysBits.push(r.rp.addr, ...ctl); }
      }
      for (const w of d.wrs) {
        const same = w.wp.en.every(b => b === w.wp.en[0]);
        const en = same ? nar([w.wp.en[0]]) : null;
        if (allow && en && !lit(en) && !transpWr.has(w)) { const g = gate(en); g.wrs.push(w); g.bits.push(w.wp.addr, w.wp.data); alwaysBits.push([w.wp.en[0]]); }
        else { alwaysWrs.push(w); alwaysBits.push(w.wp.en, w.wp.addr, w.wp.data); }
      }
      for (const pr of d.prs) alwaysBits.push(pr.cell.connections.EN, pr.cell.connections.ARGS);
      // cones: comum (sempre) e exclusivo de cada grupo
      const base = cone(alwaysBits, clockCone.nodes);
      const excl = new Set([...clockCone.nodes, ...base.nodes]);
      const gl = Array.from(gates.values());
      // para cada SCC, o conjunto de grupos que precisam dela
      const need = new Map();
      gl.forEach((g, gi) => { g.cn = cone(g.bits, excl); for (const k of g.cn.sccs) { if (!need.has(k)) need.set(k, []); need.get(k).push(gi); } });
      const groups = new Map();
      for (const [k, gis] of need) { const key = gis.join(','); if (!groups.has(key)) groups.set(key, { gis, ks: [] }); groups.get(key).ks.push(k); }
      // conjuntos maiores primeiro: se Y depende de X, os grupos de Y estão contidos nos de X
      const ordered = Array.from(groups.values()).sort((x, y) => y.gis.length - x.gis.length);
      return { base, gl, ordered, alwaysFfs, alwaysRds, alwaysWrs, gatedSccs: need.size };
    }
    domList.forEach((d, i) => {
      d.idx = i;
      // a guarda só compensa se houver lógica suficiente para pular
      let pl = planDomain(d, opts.gating !== false);
      if (pl.gatedSccs < 4) pl = planDomain(d, false);
      const { base, gl, ordered, alwaysFfs, alwaysRds, alwaysWrs } = pl;
      const stmts = base.sccs.map(k => sccCode(sccs[k]));
      for (const w of alwaysWrs) stmts.push(wrSample(w));
      for (const f of alwaysFfs) stmts.push(ffSample(f));
      for (const r of alwaysRds) stmts.push(rdSample(r, d));
      for (const pr of d.prs) {
        const C = pr.cell.connections;
        const en = bitAct(C.EN[0], 1);
        if (en !== '0') stmts.push(`if (${en}) ctx.print(${pr.id}, [${C.ARGS.length ? chunkExprs(C.ARGS).join(', ') : ''}]);`);
      }
      let gatedCells = 0;
      for (const grp of ordered) {
        grp.ks.sort((x, y) => x - y);
        gatedCells += grp.ks.length;
        const cond = grp.gis.map(gi => gl[gi].expr).join(' || ');
        stmts.push(`if (${cond}) { ${emit(grp.ks.map(k => sccCode(sccs[k])))} }`);
      }
      for (const g of gl) {
        const on = [...g.wrs.map(w => wrSample(w, '1')), ...g.ffs.map(f => ffSample(f, '1')), ...g.rds.map(r => rdSample(r, d, '1'))];
        const off = [...g.wrs.map(w => wrSample(w, '0')), ...g.ffs.map(f => ffSample(f, '0')), ...g.rds.map(r => rdSample(r, d, '0'))];
        stmts.push(`if (${g.expr}) { ${emit(on)} } else { ${emit(off)} }`);
      }
      d.sampleCall = emit(stmts);
      d.gated = gatedCells;
      const cn = { nodes: new Set([...base.nodes, ...gl.flatMap(g => [...g.cn.nodes])]) };
      const commits = [];
      for (const f of d.ffs) commits.push(ffCommit(f));
      for (const r of d.rds) commits.push(ffCommit(r.rp.node));
      for (const w of d.wrs) commits.push(wrCommit(w));
      d.commitCall = emit(commits);
      d.size = cn.nodes.size + d.ffs.length + d.rds.length + d.wrs.length;
    });

    // Precisa avaliar a borda de descida do CLOCK_50?
    const clkIsDirect50 = ci => clk50 !== null && clocks[ci].bit === clk50;
    // Só se algum domínio usa a descida do próprio CLOCK_50, ou se algum clock /
    // controle assíncrono é calculado combinacionalmente a partir do CLOCK_50
    // (ex.: clk = SW[9] ? CLOCK_50 : lento). Registradores não mudam na descida.
    const touches50 = Array.from(clockCone.nodes).some(n => inPorts(n).some(bits => bits.includes(clk50)));
    const needNeg = domList.some(d => !d.pol && clkIsDirect50(d.ci)) || (clk50 !== null && touches50);

    let settle = 'function settle() {\n  for (let d = 0; d < ' + MAXDELTA + '; d++) {\n';
    settle += `    ${clockConeCall}\n`;
    if (asyncStmts.length) settle += `    let ch = 0; ${asyncCall}\n    if (ch) continue;\n`;
    clocks.forEach((c, i) => { settle += `    const c${i} = ${c.expr}, e${i} = c${i} !== P[${i}]; P[${i}] = c${i};\n`; });
    domList.forEach(d => { settle += `    const t${d.idx} = e${d.ci} && c${d.ci} === ${d.pol ? 1 : 0};\n`; });
    settle += `    if (!(${domList.map(d => 't' + d.idx).join(' || ') || 'false'})) return d;\n`;
    domList.forEach(d => { settle += `    if (t${d.idx}) { ${d.sampleCall} }\n`; });
    domList.forEach(d => { settle += `    if (t${d.idx}) { ${d.commitCall} }\n`; });
    settle += '  }\n  ctx.oscHits++;\n  return -1;\n}\n';

    const clkSlot = clk50 !== null ? inputs[clockName].base : -1;
    const clk50ci = clk50 !== null && clockIdx.has(clk50) ? clockIdx.get(clk50) : -1;
    let run = 'function run(n) {\n';
    if (clkSlot < 0) run += '  return;\n';
    else {
      run += `  for (let i = 0; i < n; i++) {\n    ${prints.length ? 'ctx.cyc++; ' : ''}V[${clkSlot}] = 1; settle();\n    V[${clkSlot}] = 0; `;
      run += needNeg ? 'settle();\n' : (clk50ci >= 0 ? `P[${clk50ci}] = 0;\n` : '\n');
      run += '  }\n';
    }
    run += '}\n';
    // um ciclo completo (usado pelos amostradores, ex.: monitor VGA)
    let cycle = 'function cycle() {\n';
    if (clkSlot >= 0) cycle += `  ${prints.length ? 'ctx.cyc++; ' : ''}V[${clkSlot}] = 1; settle(); V[${clkSlot}] = 0; ${needNeg ? 'settle();' : (clk50ci >= 0 ? `P[${clk50ci}] = 0;` : '')}\n`;
    cycle += '}\n';
    // meio ciclo: usado no passo a passo e nos testes
    let half = 'function half(level) {\n';
    half += clkSlot < 0 ? '  settle();\n' : `  ${prints.length ? 'if (level) ctx.cyc++; ' : ''}V[${clkSlot}] = level; settle();\n`;
    half += '}\n';

    // estado inicial
    const ffInit = [];
    for (const n of ffs) {
      const initBits = new Array(n.width).fill('0');
      let any = false;
      for (const [, nn] of Object.entries(mod.netnames)) {
        const ia = nn.attributes && nn.attributes.init;
        if (ia === undefined) continue;
        const s = String(ia);
        nn.bits.forEach((b, i) => {
          const so = typeof b === 'number' ? bitSrc.get(b) : null;
          if (so && so.node === n && s[s.length - 1 - i] === '1') { initBits[so.off] = '1'; any = true; }
        });
      }
      if (any) constWords(initBits.slice().reverse().join(''), n.width).forEach((v, k) => { if (v) ffInit.push(`V[${n.base + k}] = ${hex(v)};`); });
    }
    for (const m of mems) for (const rp of m.rd) if (rp.sync) rp.initV.forEach((v, k) => { if (v) ffInit.push(`V[${rp.node.base + k}] = ${hex(v)};`); });

    const inputSlots = [];
    for (const k of Object.keys(inputs)) for (let i = 0; i < words(inputs[k].width); i++) inputSlots.push(inputs[k].base + i);
    let init = 'function init() {\n';
    init += `  const keep = [${inputSlots.map(s => `V[${s}]`).join(', ')}];\n`;
    init += '  V.fill(0); N.fill(0); P.fill(0);\n';
    init += `  [${inputSlots.join(', ')}].forEach((s, i) => { V[s] = keep[i]; });\n`;
    if (clkSlot >= 0) init += `  V[${clkSlot}] = 0;\n`;
    init += '  for (let i = 0; i < MEM.length; i++) MEM[i].set(ctx.memInit[i]);\n';
    init += `  ${emit(constInit)}\n  ${emit(ffInit)}\n`;
    init += `  ${clockConeCall}\n`;
    clocks.forEach((c, i) => { init += `  P[${i}] = ${c.expr};\n`; });
    init += '  settle();\n}\n';

    // ---------- monta ----------
    const V = new Uint32Array(Math.max(1, nslots));
    const ctx = {
      V, N: new Uint32Array(V.length), P: new Uint32Array(Math.max(1, clocks.length)),
      mems: mems.map(m => new Uint32Array(Math.max(1, m.SIZE * m.wpe))), memInit: mems.map(m => m.init),
      bigop, oscHits: 0, loopHits: 0, cyc: 0, printBuf: [], printDropped: 0,
      print(id, args) { if (this.printBuf.length < 20000) this.printBuf.push(id, this.cyc, args); else this.printDropped++; },
    };
    const code = PRELUDE + fnDefs.join('\n') + '\n' + settle + run + cycle + half + init + 'return { settle, run, cycle, half, init };';
    let api;
    try { api = new Function('ctx', uniq() + code)(ctx); }
    catch (e) { const err = new Error('Erro interno ao gerar o código do simulador: ' + e.message); err.code = code; throw err; }
    ctx.api = api;

    // ---------- sondas (saídas, sinais internos) ----------
    // agrupa comandos em funções pequenas (código gerado à parte: sondas, amostradores)
    function chunked(stmts, prefix) {
      const defs = [], calls = [];
      let cur = [], len = 0;
      const flush = () => { if (!cur.length) return; const nm = prefix + defs.length; defs.push(`function ${nm}() {\n${cur.join('\n')}\n}`); calls.push(nm + '();'); cur = []; len = 0; };
      for (const st of stmts) { if (len + st.length > FN_CHARS) flush(); cur.push(st); len += st.length; }
      flush();
      return { defs: defs.join('\n'), calls: calls.join(' ') };
    }
    function makeProbe(bitsLists) {
      const cn = cone(bitsLists, null);
      const ch0 = chunked(coneStmts(cn), 'p');
      const localDefs = [ch0.defs];
      const calls = [ch0.calls];
      const layout = [];
      let o = 0;
      const outs = [];
      for (const bits of bitsLists) {
        const ch = chunkExprs(bits);
        layout.push({ off: o, width: bits.length, words: ch.length });
        ch.forEach((e, k) => outs.push(`O[${o + k}] = ${e};`));
        o += ch.length;
      }
      const out = new Uint32Array(Math.max(1, o));
      const pcode = PRELUDE + localDefs.join('\n') + `\nreturn function probe(O) { ${calls.join(' ')} ${outs.join(' ')} return O; };`;
      const fn = new Function('ctx', uniq() + pcode)(ctx);
      return { read: () => fn(out), out, layout, size: cn.nodes.size };
    }
    /*
     * Amostrador: roda n ciclos do CLOCK_50 e, a cada amostra, avalia os sinais
     * de bitsLists e grava pack(exprs, larguras) em buf. Sem edgeBits, amostra a
     * cada 2 ciclos (25 MHz); com edgeBits, na borda de subida desse sinal.
     * Retorna o número de amostras gravadas (no máximo n).
     */
    function makeSampler(bitsLists, edgeBits, pack) {
      const sc = chunked(coneStmts(cone(bitsLists, null)), 's');
      const ec = edgeBits ? chunked(coneStmts(cone([edgeBits], null)), 'e') : { defs: '', calls: '' };
      const exprs = bitsLists.map(b => (b && b.length ? chunkExprs(b)[0] : '0'));
      const widths = bitsLists.map(b => (b ? b.length : 0));
      const packed = pack(exprs, widths);
      const body = edgeBits
        ? `${ec.calls} const e = ${nar([edgeBits[0]])}; if (e && !S.prev) { ${sc.calls} buf[k++] = ${packed}; } S.prev = e;`
        : `if ((S.phase ^= 1) === 1) { ${sc.calls} buf[k++] = ${packed}; }`;
      const scode = PRELUDE + sc.defs + '\n' + ec.defs + `
const S = { prev: 0, phase: 0 };
const cycle = ctx.api.cycle;
function sample(n, buf) { let k = 0; for (let i = 0; i < n; i++) { cycle(); ${body} } return k; }
return { S, sample };`;
      const r = new Function('ctx', uniq() + scode)(ctx);
      return { sample: r.sample, state: r.S, mode: edgeBits ? 'edge' : 'clk2' };
    }
    const nameOf = s => s.replace(/^\\/, '');
    const signals = [];
    for (const [name, nn] of Object.entries(mod.netnames)) {
      if (nn.hide_name) continue;
      signals.push({ name: nameOf(name), width: nn.bits.length, bits: nn.bits, signed: !!nn.signed });
    }
    signals.sort((x, y) => x.name.localeCompare(y.name));

    function setInput(name, value) {
      const inp = inputs[name];
      if (!inp) return;
      if (inp.width <= 32) { V[inp.base] = inp.width >= 32 ? value >>> 0 : value & MASK(inp.width); return; }
      let v = BigInt(value);
      for (let k = 0; k < words(inp.width); k++) { V[inp.base + k] = Number(v & 0xFFFFFFFFn); v >>= 32n; }
    }

    const sim = {
      top: nameOf(topName), ctx, V, code, combCode: () => combs.map(n => n.code).join('\n'),
      init: api.init, run: api.run, half: api.half, settle: api.settle,
      setInput, inputs, outputs, signals, makeProbe, makeSampler, warnings, cycle: api.cycle,
      // bits de estado (entrada, registrador ou leitura síncrona de memória): podem ser escritos por fora
      isStateBit(b) { const s = bitSrc.get(b); return !!s && (s.node.kind === 'input' || s.node.kind === 'ff' || s.node.kind === 'memrd'); },
      // escreve "words" (LSB primeiro) nos bits dados, direto no estado
      poke(bits, wordsIn) {
        for (let i = 0; i < bits.length; i++) {
          const s = typeof bits[i] === 'number' ? bitSrc.get(bits[i]) : null;
          if (!s) continue;
          const w = s.node.base + (s.off >>> 5), m = 1 << (s.off & 31);
          if ((wordsIn[i >>> 5] >>> (i & 31)) & 1) V[w] |= m; else V[w] &= ~m;
        }
      },
      memories: mems.map(m => ({ name: m.memid, width: m.W, size: m.SIZE, data: ctx.mems[m.index] })),
      // $display: formatos por id; drainPrints() devolve [{cycle, text}] desde a última chamada
      printFormats: prints.slice().sort((a, b) => a.id - b.id).map(p => p.format),
      drainPrints() {
        const b = ctx.printBuf, out = [];
        for (let i = 0; i < b.length; i += 3) out.push({ cycle: b[i + 1], text: formatPrint(sim.printFormats[b[i]], b[i + 2], b[i + 1]) });
        ctx.printBuf = [];
        const dropped = ctx.printDropped; ctx.printDropped = 0;
        return { lines: out, dropped };
      },
      stats: {
        cells: Object.keys(mod.cells).length, comb: combs.length, ffs: ffs.length, mems: mems.length,
        domains: domList.map(d => ({ clock: describeBit(clocks[d.ci].bit), edge: d.pol ? 'subida' : 'descida', size: d.size, gated: d.gated })),
        clockCone: clockCone.nodes.size, needNeg, codeBytes: code.length, loops: loops.length,
      },
    };
    function describeBit(bit) {
      for (const [name, nn] of Object.entries(mod.netnames)) {
        if (nn.hide_name) continue;
        const i = nn.bits.indexOf(bit);
        if (i >= 0) return nameOf(name) + (nn.bits.length > 1 ? `[${i}]` : '');
      }
      return String(bit);
    }
    api.init();
    return sim;
  }

  /*
   * Chamadas de sistema só de simulação que o Yosys rejeita (o Quartus as
   * ignora na síntese): viram um comando vazio ";", mantendo as linhas.
   * Comentários e strings não são tocados. Devolve { text, removed: [{task, line}] }.
   */
  const SIM_ONLY = /^\$(finish|stop|writememh|writememb|fwrite[bho]?|fdisplay[bho]?|fstrobe[bho]?|fmonitor[bho]?|fclose|fflush|timeformat|printtimescale|info|warning|error|fatal)$/;
  function prepareSource(text) {
    const n = text.length;
    const mask = new Uint8Array(n); // 1 = comentário ou string
    for (let i = 0; i < n;) {
      const c = text[i], d = text[i + 1];
      if (c === '/' && d === '/') { while (i < n && text[i] !== '\n') mask[i++] = 1; }
      else if (c === '/' && d === '*') { const e = text.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; while (i < end) mask[i++] = 1; }
      else if (c === '"') { mask[i++] = 1; while (i < n && text[i] !== '"' && text[i] !== '\n') { if (text[i] === '\\') mask[i++] = 1; mask[i++] = 1; } if (i < n) mask[i++] = 1; }
      else i++;
    }
    const removed = [];
    let out = '', last = 0;
    const re = /\$[A-Za-z_]\w*/g;
    let m;
    while ((m = re.exec(text))) {
      if (mask[m.index] || !SIM_ONLY.test(m[0])) continue;
      if (m.index > 0 && /[\w$]/.test(text[m.index - 1])) continue;
      let j = m.index + m[0].length;
      while (j < n && /\s/.test(text[j])) j++;
      if (text[j] === '(') { // argumentos com parênteses balanceados
        let depth = 0;
        for (; j < n; j++) {
          if (mask[j]) continue;
          if (text[j] === '(') depth++;
          else if (text[j] === ')' && --depth === 0) { j++; break; }
        }
      } else j = m.index + m[0].length;
      const line = text.slice(0, m.index).split('\n').length;
      removed.push({ task: m[0], line });
      out += text.slice(last, m.index) + text.slice(m.index, j).replace(/[^\n]/g, ' ');
      last = j;
      re.lastIndex = j;
    }
    return { text: removed.length ? out + text.slice(last) : text, removed };
  }

  /*
   * Formato do $print do Yosys: texto com campos "{tamanho:espec}", ex. "{8:> 3d-u}"
   * (8 bits, alinhado à direita com espaços, largura 3, decimal, sem sinal).
   * espec = [<>=][preenchimento][largura][base: b o d h c][+|-][u|s]; "{{" e "}}" são chaves.
   */
  function parseFormat(fmt) {
    const parts = [];
    let lit = '', i = 0;
    while (i < fmt.length) {
      const c = fmt[i];
      if (c === '{' && fmt[i + 1] === '{') { lit += '{'; i += 2; continue; }
      if (c === '}' && fmt[i + 1] === '}') { lit += '}'; i += 2; continue; }
      if (c === '{') {
        const j = fmt.indexOf('}', i);
        const body = fmt.slice(i + 1, j < 0 ? fmt.length : j);
        i = j < 0 ? fmt.length : j + 1;
        if (lit) { parts.push({ lit }); lit = ''; }
        const m = body.match(/^(\d+):([<>=]?)([ 0]?)(\d*)([bodhcBODHC])([+-]?)([us]?)$/);
        if (!m) { parts.push(/^[TR]/.test(body) ? { time: true } : { lit: '{' + body + '}' }); continue; }
        parts.push({ size: +m[1], just: m[2] || '>', pad: m[3] || ' ', width: m[4] ? +m[4] : 0, base: m[5], plus: m[6] === '+', signed: m[7] === 's' });
        continue;
      }
      lit += c; i++;
    }
    if (lit) parts.push({ lit });
    return parts;
  }
  function formatPrint(parts, args, cycle) {
    let out = '', off = 0;
    const bit = k => (args[k >>> 5] >>> (k & 31)) & 1;
    for (const p of parts) {
      if (p.lit !== undefined) { out += p.lit; continue; }
      if (p.time) { out += String(cycle * 20).padStart(20, ' '); continue; }
      let v = 0n;
      for (let k = p.size - 1; k >= 0; k--) v = (v << 1n) | BigInt(bit(off + k));
      off += p.size;
      const b = p.base.toLowerCase();
      if (b === 'c') { // %s / %c: bytes do mais significativo ao menos; nulos viram espaço (como no iverilog)
        let t = '';
        for (let k = Math.ceil(p.size / 8) - 1; k >= 0; k--) { const ch = Number((v >> BigInt(8 * k)) & 255n); t += ch ? String.fromCharCode(ch) : ' '; }
        out += p.width && t.length < p.width ? (p.just === '<' ? t.padEnd(p.width) : t.padStart(p.width)) : t;
        continue;
      }
      let neg = false;
      if (p.signed && p.size > 0 && (v >> BigInt(p.size - 1)) & 1n) { v -= 1n << BigInt(p.size); }
      if (b === 'd' && v < 0n) { neg = true; v = -v; }
      let digits = b === 'd' ? v.toString(10) : b === 'h' ? BigInt.asUintN(p.size, v).toString(16) : b === 'o' ? BigInt.asUintN(p.size, v).toString(8) : BigInt.asUintN(p.size, v).toString(2);
      if (p.base === 'H') digits = digits.toUpperCase();
      const sign = neg ? '-' : p.plus ? '+' : '';
      const len = sign.length + digits.length;
      if (p.width > len) {
        const n = p.width - len;
        if (p.just === '<') out += sign + digits + ' '.repeat(n);
        else if (p.just === '=' || p.pad === '0') out += sign + p.pad.repeat(n) + digits;
        else out += p.pad.repeat(n) + sign + digits;
      } else out += sign + digits;
    }
    return out;
  }

  /*
   * Reprodução de um módulo (para o esquemático): o módulo "name" do JSON sem
   * flatten é compilado sozinho; entradas, registradores, memórias e saídas dos
   * submódulos são copiados da simulação principal "main" (nomes com "prefix"), e
   * a lógica combinacional dá o valor de todos os fios "wires" (listas de bits).
   * readWatch(names) -> { cur, items } lê sinais da simulação principal.
   */
  function makeReplay(main, name, module, subPorts, prefix, wires, readWatch) {
    const pre = prefix ? prefix + '.' : '';
    const mod = { ports: Object.assign({}, module.ports), cells: {}, netnames: module.netnames, attributes: { top: 1 } };
    const pokes = [];
    for (const [cn, c] of Object.entries(module.cells)) {
      const sub = subPorts[c.type];
      if (!sub) { mod.cells[cn] = c; continue; }
      const inst = cn.replace(/^\\/, '');
      for (const [pn, bits] of Object.entries(c.connections)) {
        if (sub[pn] !== 'output') continue;
        mod.ports[`__caixa_${inst}_${pn}`] = { direction: 'input', bits };
        pokes.push({ bits, name: pre + inst + '.' + pn });
      }
    }
    const rs = compile({ modules: { [name]: mod } }, { top: name, gating: false });
    for (const [n, nn] of Object.entries(mod.netnames)) {
      if (nn.hide_name) continue;
      if (!nn.bits.some(b => typeof b === 'number') || !nn.bits.every(b => typeof b !== 'number' || rs.isStateBit(b))) continue;
      pokes.push({ bits: nn.bits, name: pre + n.replace(/^\\/, '') });
    }
    const w = readWatch(Array.from(new Set(pokes.map(p => p.name))));
    const byName = new Map(w.items.map(it => [it.name, it]));
    const live = pokes.filter(p => byName.has(p.name)).map(p => ({ bits: p.bits, it: byName.get(p.name) }));
    const mems = rs.memories.map(x => ({ dst: x.data, src: main.memories.find(y => y.name === pre + x.name) })).filter(p => p.src && p.src.data.length === p.dst.length);
    const probe = rs.makeProbe(wires.map(k => k.map(b => (typeof b === 'string' && /^\d+$/.test(b) ? +b : b))));
    return {
      pokes: live.length, total: pokes.length, layout: probe.layout,
      read() {
        w.refresh();
        for (const p of live) rs.poke(p.bits, w.cur.subarray(p.it.off, p.it.off + p.it.words));
        for (const x of mems) x.dst.set(x.src.data);
        return probe.read();
      },
    };
  }

  // Script do Yosys usado no navegador e nos testes.
  // schematic: mantém a hierarquia (para desenhar o circuito módulo a módulo)
  function yosysScript({ files, top, defines, includeDirs, schematic, estimate }) {
    const defs = (defines || []).map(d => ` -D${d}`).join('');
    const incs = (includeDirs || []).map(d => ` -I${d || '.'}`).join('');
    const q = f => (/[\s"]/.test(f) ? `"${f}"` : f);
    if (estimate) { // estimativa de recursos: memórias preservadas, lógica em portas de 2 entradas
      return [`read_verilog -sv${defs}${incs} ${files.map(q).join(' ')}`, `hierarchy -check -top ${top}`,
        'proc', 'flatten', 'opt', 'wreduce', 'memory -nomap', 'opt_clean', 'write_json out.json', 'tee -q -o coarse.stat stat -json',
        'techmap', 'opt -fast', 'opt_clean', 'tee -q -o fine.stat stat -json'].join('; ');
    }
    const flow = schematic
      ? ['proc', 'opt', 'memory -nomap', 'opt_clean']
      : ['proc', 'flatten', 'opt_expr', 'opt_clean', 'opt', 'wreduce', 'memory -nomap', 'opt_clean'];
    return [`read_verilog -sv${defs}${incs} ${files.map(q).join(' ')}`, `hierarchy -check -top ${top}`, ...flow, 'write_json out.json'].join('; ');
  }

  return { compile, makeReplay, yosysScript, prepareSource, parseFormat, formatPrint, pnum };
}

if (typeof module !== 'undefined' && module.exports) module.exports = DE0SimCore;
