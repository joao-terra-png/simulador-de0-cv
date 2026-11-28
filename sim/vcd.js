/*
 * Formas de onda: leitura de arquivos VCD (Value Change Dump) e o formato comum
 * usado pelo visualizador da aba Ondas.
 *
 * trace = {
 *   unit: segundos por unidade de tempo (ex.: 1e-9 para 1ns),
 *   start, end: tempos (na unidade),
 *   vars: [{ path, name, scope, width, kind, sig }],   // sig: índice em sigs
 *   sigs: [{ width, real, t: [tempos], v: [valores] }],
 *   cycle?: unidades por ciclo do CLOCK_50 (só na gravação da simulação)
 * }
 * Valores são texto em binário, do bit mais significativo para o menos, com o
 * tamanho exato do sinal ('0', '1', 'x', 'z'). Sinais "real" guardam o número em texto.
 */
function DE0Vcd() {
  'use strict';
  const UNITS = { s: 1, ms: 1e-3, us: 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 };

  function normVec(s, width) {
    s = s.toLowerCase();
    if (s.length > width) return s.slice(s.length - width);
    if (s.length < width) { const p = s[0] === 'x' || s[0] === 'z' ? s[0] : '0'; return p.repeat(width - s.length) + s; }
    return s;
  }

  function push(sig, t, v) {
    const n = sig.t.length;
    if (n && sig.t[n - 1] === t) {
      // várias mudanças no mesmo instante: vale a última
      if (n > 1 && sig.v[n - 2] === v) { sig.t.pop(); sig.v.pop(); } else sig.v[n - 1] = v;
      return;
    }
    if (n && sig.v[n - 1] === v) return;
    sig.t.push(t); sig.v.push(v);
  }

  function parse(text) {
    const tok = text.split(/\s+/);
    let i = 0;
    const next = () => { while (i < tok.length && tok[i] === '') i++; return i < tok.length ? tok[i++] : null; };
    const untilEnd = () => { const out = []; let t; while ((t = next()) !== null && t !== '$end') out.push(t); return out; };
    let unit = 1e-9;
    const scope = [];
    const vars = [], sigs = [], byId = new Map();
    // ---- cabeçalho ----
    for (;;) {
      const t = next();
      if (t === null) throw new Error('arquivo VCD sem $enddefinitions');
      if (t === '$enddefinitions') { untilEnd(); break; }
      if (t === '$timescale') {
        const m = untilEnd().join('').match(/^(\d+)\s*(s|ms|us|ns|ps|fs)$/i);
        if (m) unit = +m[1] * UNITS[m[2].toLowerCase()];
      } else if (t === '$scope') {
        const a = untilEnd(); scope.push(a[1] || a[0] || '?');
      } else if (t === '$upscope') {
        untilEnd(); scope.pop();
      } else if (t === '$var') {
        const a = untilEnd();
        if (a.length < 4) continue;
        const [kind, size, id] = a;
        let name = a.slice(3).join('');
        // "data [7:0]" -> "data[7:0]"; tira o intervalo quando ele cobre o vetor todo
        const rng = name.match(/^(.*?)\[(\d+):(\d+)\]$/);
        const width = Math.max(1, parseInt(size, 10) || 1);
        if (rng && Math.abs(+rng[2] - +rng[3]) + 1 === width) name = rng[1];
        const real = /^real/i.test(kind);
        let s = byId.get(id);
        if (s === undefined) { s = sigs.length; sigs.push({ width, real, t: [], v: [] }); byId.set(id, s); }
        const sc = scope.join('.');
        vars.push({ path: sc ? sc + '.' + name : name, name, scope: sc, width, kind, sig: s });
      } else if (t[0] === '$') untilEnd(); // $date, $version, $comment...
    }
    // ---- mudanças de valor ----
    let time = 0, start = null;
    for (;;) {
      const t = next();
      if (t === null) break;
      const c = t[0];
      if (c === '#') { time = Number(t.slice(1)); if (start === null) start = time; continue; }
      if (c === '$') { if (t === '$comment') untilEnd(); continue; } // $dumpvars, $end...
      if (c === 'b' || c === 'B') {
        const id = next(); const s = byId.get(id);
        if (s !== undefined) push(sigs[s], time, normVec(t.slice(1), sigs[s].width));
      } else if (c === 'r' || c === 'R') {
        const id = next(); const s = byId.get(id);
        if (s !== undefined) push(sigs[s], time, String(Number(t.slice(1))));
      } else if (c === 's' || c === 'S') {
        const id = next(); const s = byId.get(id);
        if (s !== undefined) push(sigs[s], time, t.slice(1));
      } else if ('01xzXZuUwW-'.includes(c)) {
        const s = byId.get(t.slice(1));
        if (s !== undefined) { const v = 'xX-uUwW'.includes(c) ? 'x' : c.toLowerCase(); push(sigs[s], time, sigs[s].width > 1 ? normVec(v, sigs[s].width) : v); }
      }
    }
    return { unit, start: start === null ? 0 : start, end: time, vars, sigs };
  }

  /*
   * Gravação da simulação -> trace. Cada amostra é o valor no fim de um ciclo do
   * CLOCK_50 (20 ns). items: [{ name, width, off, words }], data: amostras
   * (stride palavras de 32 bits cada), firstCycle: ciclo da primeira amostra.
   */
  function fromSamples({ items, data, stride, count, firstCycle, period = 20, clock = 'CLOCK_50' }) {
    const vars = [], sigs = [];
    items.forEach((it, k) => {
      const sig = { width: it.width, real: false, t: [], v: [] };
      const dot0 = it.name.lastIndexOf('.');
      const v0 = { path: it.name, name: dot0 < 0 ? it.name : it.name.slice(dot0 + 1), scope: dot0 < 0 ? '' : it.name.slice(0, dot0), width: it.width, kind: 'wire', sig: k };
      if (it.name === clock && it.width === 1) {
        // o clock é amostrado sempre no mesmo ponto do ciclo: desenha a onda quadrada (sobe no início do ciclo)
        for (let i = 0; i < count; i++) { const t = (firstCycle + i) * period; sig.t.push(t, t + period / 2); sig.v.push('1', '0'); }
        sigs.push(sig); vars.push(v0);
        return;
      }
      let prevKey = null;
      for (let i = 0; i < count; i++) {
        const base = i * stride + it.off;
        let key = '';
        for (let w = 0; w < it.words; w++) key += (data[base + w] >>> 0) + ',';
        if (key === prevKey) continue;
        prevKey = key;
        let bits = '';
        for (let w = it.words - 1; w >= 0; w--) bits += (data[base + w] >>> 0).toString(2).padStart(32, '0');
        sig.t.push((firstCycle + i) * period);
        sig.v.push(bits.slice(bits.length - it.width));
      }
      sigs.push(sig);
      const dot = it.name.lastIndexOf('.');
      vars.push({ path: it.name, name: dot < 0 ? it.name : it.name.slice(dot + 1), scope: dot < 0 ? '' : it.name.slice(0, dot), width: it.width, kind: 'wire', sig: k });
    });
    return { unit: 1e-9, start: firstCycle * period, end: (firstCycle + count) * period, vars, sigs, cycle: period };
  }

  // índice da última mudança com tempo <= t (-1 se nenhuma)
  function indexAt(sig, t) {
    let lo = 0, hi = sig.t.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (sig.t[m] <= t) { r = m; lo = m + 1; } else hi = m - 1; }
    return r;
  }
  function valueAt(sig, t) { const k = indexAt(sig, t); return k < 0 ? (sig.real ? '' : 'x'.repeat(sig.width)) : sig.v[k]; }

  // formata um valor binário ('0101', com x/z) em hex, decimal, com sinal, binário ou ASCII
  function format(v, width, fmt, real) {
    if (real) return v;
    if (v === '' || v === undefined) return '';
    const unk = /[xz]/.test(v);
    if (width === 1 && fmt !== 'hex' && fmt !== 'dec' && fmt !== 'sdec') return v;
    switch (fmt) {
      case 'bin': return v;
      case 'dec':
      case 'sdec': {
        if (unk) return /^z+$/.test(v) ? 'Z' : 'X';
        let b = BigInt('0b' + v);
        if (fmt === 'sdec' && v[0] === '1') b -= 1n << BigInt(width);
        return b.toString();
      }
      case 'ascii': {
        if (unk) return 'X';
        let s = '';
        const pad = (8 - (v.length % 8)) % 8, p = '0'.repeat(pad) + v;
        for (let k = 0; k < p.length; k += 8) { const c = parseInt(p.slice(k, k + 8), 2); if (c) s += c >= 32 && c < 127 ? String.fromCharCode(c) : '·'; }
        return '"' + s + '"';
      }
      default: {
        const pad = (4 - (v.length % 4)) % 4, p = (v[0] === 'x' || v[0] === 'z' ? v[0] : '0').repeat(pad) + v;
        let s = '';
        for (let k = 0; k < p.length; k += 4) {
          const n = p.slice(k, k + 4);
          s += /x/.test(n) ? 'X' : /z/.test(n) ? (/^z+$/.test(n) ? 'Z' : 'X') : parseInt(n, 2).toString(16).toUpperCase();
        }
        return s;
      }
    }
  }

  // tempo em texto com a unidade adequada (t em unidades de "unit" segundos)
  function fmtTime(t, unit) {
    const sec = t * unit;
    const a = Math.abs(sec);
    const [div, name] = a === 0 ? [1e-9, 'ns'] : a >= 1 ? [1, 's'] : a >= 1e-3 ? [1e-3, 'ms'] : a >= 1e-6 ? [1e-6, 'µs'] : a >= 1e-9 ? [1e-9, 'ns'] : a >= 1e-12 ? [1e-12, 'ps'] : [1e-15, 'fs'];
    const n = sec / div;
    return (Math.round(n * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) + ' ' + name;
  }

  return { parse, fromSamples, indexAt, valueAt, format, fmtTime, normVec };
}
if (typeof window !== 'undefined') window.DE0Vcd = DE0Vcd();
