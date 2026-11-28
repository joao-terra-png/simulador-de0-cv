/*
 * Estimativa de recursos na FPGA da DE0-CV (Cyclone V 5CEBA4F23C7), a partir de
 * uma síntese genérica do Yosys. Registradores, pinos, bits e blocos de memória e
 * multiplicadores são contados; a lógica é dada em portas de 2 entradas porque o
 * mapeamento em ALMs (feito pelo Quartus) não está disponível no navegador.
 */
(function () {
  'use strict';
  const DEV = { name: 'Cyclone V 5CEBA4F23C7', alms: 18480, regs: 73920, bits: 3153920, m10k: 308, dsp: 66, pins: 224 };
  // configurações do bloco M10K (profundidade x largura)
  const M10K = [[256, 40], [512, 20], [1024, 10], [2048, 5], [4096, 2], [8192, 1]];
  const pn = p => (typeof p === 'number' ? p : parseInt(String(p || '0').replace(/[^01]/g, '0'), 2) || 0);
  const fmt = n => n.toLocaleString('pt-BR');
  // "$flatten\hex0.$auto$proc_rom..." -> "hex0: ROM do case"
  const memName = s => {
    s = String(s || '').replace(/^\\/, '');
    if (!s.includes('$')) return s || 'memória';
    const inst = (s.match(/\\([^.$\\]+)\.\$/) || [])[1];
    return (inst ? inst + ': ' : '') + (/proc_rom/.test(s) ? 'ROM do case' : 'memória');
  };

  function estimate(json, coarseStat, fineStat, top) {
    const mod = json.modules[top] || Object.values(json.modules)[0];
    const pick = s => { const j = JSON.parse(s); return j.modules['\\' + top] || j.modules[top] || Object.values(j.modules)[0]; };
    const coarse = pick(coarseStat).num_cells_by_type || {}, fine = pick(fineStat).num_cells_by_type || {};
    let regs = 0, gates = 0;
    for (const [t, n] of Object.entries(fine)) {
      if (/DFF|DLATCH|_SR_/.test(t)) regs += n;
      else if (/^\$_/.test(t)) gates += n;
    }
    const mems = [];
    let bits = 0, blocks = 0;
    for (const c of Object.values(mod.cells)) {
      if (c.type !== '$mem_v2') continue;
      const P = c.parameters, depth = pn(P.SIZE), width = pn(P.WIDTH), rd = pn(P.RD_PORTS), wr = pn(P.WR_PORTS);
      const b = depth * width;
      // memórias pequenas (ROMs de case) costumam virar lógica no Quartus
      if (b < 1024) { mems.push({ name: memName(P.MEMID), depth, width, bits: b, blocks: 0 }); continue; }
      const per = Math.min(...M10K.map(([d, w]) => Math.ceil(depth / d) * Math.ceil(width / w)));
      const copies = Math.max(1, wr ? rd : Math.ceil(rd / 2)); // um bloco tem 1 escrita + 1 leitura (ou 2 leituras)
      bits += b * copies; blocks += per * copies;
      mems.push({ name: memName(P.MEMID), depth, width, bits: b, blocks: per * copies });
    }
    let pins = 0;
    for (const p of Object.values(mod.ports)) pins += p.bits.length;
    const dsp = coarse.$mul || 0;
    return { regs, gates, bits, blocks, pins, dsp, mems };
  }

  function render(host, r) {
    const pct = (a, b) => (b ? `${(100 * a / b).toLocaleString('pt-BR', { maximumFractionDigits: a / b < 0.01 ? 2 : 1 })}%` : '');
    const rows = [
      ['Registradores (flip-flops)', fmt(r.regs), fmt(DEV.regs), pct(r.regs, DEV.regs)],
      ['Bits de memória (blocos M10K)', fmt(r.bits), fmt(DEV.bits), pct(r.bits, DEV.bits)],
      ['Blocos de memória M10K', fmt(r.blocks), fmt(DEV.m10k), pct(r.blocks, DEV.m10k)],
      ['Pinos', fmt(r.pins), fmt(DEV.pins), pct(r.pins, DEV.pins)],
      ['Multiplicadores (DSP)', fmt(r.dsp), fmt(DEV.dsp), pct(r.dsp, DEV.dsp)],
      ['Lógica: portas de 2 entradas', fmt(r.gates), '—', ''],
    ];
    host.innerHTML = `<table class="res-table"><caption class="visually-hidden">Recursos estimados</caption>
      <thead><tr><th scope="col">Recurso</th><th scope="col">Usado</th><th scope="col">DE0-CV</th><th scope="col">Uso</th></tr></thead>
      <tbody>${rows.map(r2 => `<tr><th scope="row">${r2[0]}</th><td>${r2[1]}</td><td>${r2[2]}</td><td>${r2[3]}</td></tr>`).join('')}</tbody></table>
      ${r.mems.length ? `<p class="small muted">Memórias: ${r.mems.map(m => `${m.name} ${m.depth}×${m.width}${m.blocks ? ` (${m.blocks} M10K)` : ' (pequena: deve virar lógica)'}`).join(' · ')}</p>` : ''}
      <p class="small muted">Estimativa feita com o Yosys, não com o Quartus. Registradores, memória e pinos costumam bater com o
      relatório do Quartus; a lógica é contada em portas de 2 entradas porque o agrupamento em ALMs (${fmt(DEV.alms)} na DE0-CV)
      só o Quartus faz. Como regra grosseira, cada ALM equivale a algumas portas.</p>`;
  }

  window.DE0Resources = { estimate, render, DEV };
})();
