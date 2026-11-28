/*
 * Monitor VGA genérico: recebe amostras (uma por pixel) com R, G, B, HS e VS,
 * detecta a polaridade dos sincronismos, mede a temporização e desenha a imagem
 * 640x480 como um monitor esperando o modo 640x480@60 (pórtico traseiro de
 * 48 pixels e 33 linhas).
 *
 * Fica dentro da função DE0Vga para ir ao Web Worker como texto.
 */
function DE0Vga() {
  'use strict';
  const W = 640, H = 480;
  const HBP = 48, VBP = 33;

  // Empacota as amostras: R[7:0] | G[7:0]<<8 | B[7:0]<<16 | HS<<24 | VS<<25
  function pack(exprs, widths) {
    const col = (e, w) => (w === 0 ? '0' : w > 8 ? `((${e}) >>> ${w - 8})` : `(${e})`);
    const bit = (e, w) => (w === 0 ? '0' : `((${e}) & 1)`);
    return `(${col(exprs[0], widths[0])} | (${col(exprs[1], widths[1])} << 8) | (${col(exprs[2], widths[2])} << 16) | (${bit(exprs[3], widths[3])} << 24) | (${bit(exprs[4], widths[4])} << 25))`;
  }

  function createDecoder(widths) {
    const fb = new Uint8ClampedArray(W * H * 4);
    const lut = [0, 1, 2].map(i => {
      const w = Math.min(8, widths[i] || 0), max = (1 << w) - 1, t = new Uint8Array(256);
      for (let v = 0; v < 256; v++) t[v] = w ? Math.round(((v & max) * 255) / max) : 0;
      return t;
    });
    const s = {};
    function reset() {
      for (let i = 0; i < fb.length; i += 4) { fb[i] = fb[i + 1] = fb[i + 2] = 0; fb[i + 3] = 255; }
      Object.assign(s, {
        t: 0, col: -1e9, row: -1e9, prevHs: 0, prevVs: 0,
        hsOnes: 0, hsN: 0, vsOnes: 0, vsN: 0,
        lastHsStart: -1, lineLen: 0, hsWidth: 0, linesSinceVs: 0, frameLines: 0,
        lastVsStart: -1, frameLen: 0, vsWidth: 0, frames: 0, synced: false,
        lastHsT: -1e9, lastVsT: -1e9, dirty: true, everSignal: false,
      });
    }
    reset();

    function push(buf, k) {
      let { t, col, row, prevHs, prevVs, hsOnes, hsN, vsOnes, vsN } = s;
      const lr = lut[0], lg = lut[1], lb = lut[2];
      for (let i = 0; i < k; i++) {
        const v = buf[i];
        const hs = (v >>> 24) & 1, vs = (v >>> 25) & 1;
        hsOnes += hs; hsN++; vsOnes += vs; vsN++;
        if (hsN >= 1 << 20) { hsOnes *= 0.5; hsN *= 0.5; }
        if (vsN >= 1 << 22) { vsOnes *= 0.5; vsN *= 0.5; }
        // nível ativo = o nível menos frequente (pulso curto)
        const hsA = (hsOnes * 2 > hsN ? hs ^ 1 : hs), vsA = (vsOnes * 2 > vsN ? vs ^ 1 : vs);
        if (hsA && !prevHs) { // início do pulso HS
          if (s.lastHsStart >= 0) s.lineLen = t - s.lastHsStart;
          s.lastHsStart = t; s.lastHsT = t; s.linesSinceVs++;
        } else if (!hsA && prevHs) { // fim do pulso HS: começa o pórtico traseiro
          s.hsWidth = t - s.lastHsStart;
          col = -HBP; row++;
        }
        if (vsA && !prevVs) { // início do pulso VS: quadro terminou
          if (s.lastVsStart >= 0) { s.frameLen = t - s.lastVsStart; s.frameLines = s.linesSinceVs; }
          s.lastVsStart = t; s.lastVsT = t; s.linesSinceVs = 0; s.frames++; s.dirty = true;
        } else if (!vsA && prevVs) {
          s.vsWidth = t - s.lastVsStart;
          row = -VBP; s.synced = true;
        }
        prevHs = hsA; prevVs = vsA;
        if (col >= 0 && col < W && row >= 0 && row < H) {
          const o = (row * W + col) << 2;
          fb[o] = lr[v & 255]; fb[o + 1] = lg[(v >>> 8) & 255]; fb[o + 2] = lb[(v >>> 16) & 255];
          s.dirty = true;
        }
        col++; t++;
      }
      Object.assign(s, { t, col, row, prevHs, prevVs, hsOnes, hsN, vsOnes, vsN });
    }

    // Situação do sinal para a interface
    function info() {
      const noH = s.t - s.lastHsT > 5000, noV = s.t - s.lastVsT > 2000000;
      // só considera "com sinal" depois de medir um quadro inteiro (2 pulsos de VS)
      const signal = s.synced && s.frameLines > 0 && !noH && !noV;
      if (!signal && s.everSignal && (noH || noV)) {
        // perdeu o sinal: apaga a tela, como um monitor
        for (let i = 0; i < fb.length; i += 4) fb[i] = fb[i + 1] = fb[i + 2] = 0;
        s.everSignal = false; s.dirty = true;
      }
      if (signal) s.everSignal = true;
      // Monitores aceitam pequenas diferenças (ex.: contador que vai até 800 -> 801x526)
      const std = Math.abs(s.lineLen - 800) <= 16 && Math.abs(s.frameLines - 525) <= 10;
      const exact = s.lineLen === 800 && s.frameLines === 525;
      return {
        signal, waiting: !signal && !noH && s.lastHsStart >= 0 && (!s.synced || s.frameLines === 0),
        hTotal: s.lineLen, vTotal: s.frameLines, hsWidth: s.hsWidth, vsLines: s.lineLen ? Math.round(s.vsWidth / s.lineLen) : 0,
        hsPol: s.hsOnes * 2 > s.hsN ? 'negativa' : 'positiva', vsPol: s.vsOnes * 2 > s.vsN ? 'negativa' : 'positiva',
        frames: s.frames, hz: s.frameLen ? 25e6 / s.frameLen : 0, standard: std, exact, samples: s.t,
      };
    }
    return { fb, push, reset, info, state: s, get dirty() { return s.dirty; }, clean() { s.dirty = false; } };
  }

  // Procura o clock de pixel: porta VGA_CLK ou sinal chamado vga_clk/clk25/pixel_clk.
  function findPixelClock(outputs, signals) {
    if (outputs.VGA_CLK && outputs.VGA_CLK.length === 1) return { name: 'VGA_CLK', bits: outputs.VGA_CLK };
    const re = /^(vga_clk|clk_?25(_?mhz)?|pixel_clk|pix_clk|clk_vga|clk_pixel|clock_25)$/i;
    const cands = signals.filter(s => s.width === 1 && re.test(s.name.split('.').pop()));
    cands.sort((a, b) => a.name.split('.').length - b.name.split('.').length);
    return cands[0] ? { name: cands[0].name, bits: cands[0].bits } : null;
  }

  return { W, H, pack, createDecoder, findPixelClock };
}

if (typeof module !== 'undefined' && module.exports) module.exports = DE0Vga;
