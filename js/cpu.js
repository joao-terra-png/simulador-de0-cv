/*
 * Painel do processador RISC-V: aparece quando o projeto tem um banco de
 * registradores (memória 32 x 32 bits) e um sinal PC. Mostra os registradores com
 * os nomes ABI e o programa desmontado em volta do PC.
 */
(function () {
  'use strict';
  const Dis = DE0RvDis();
  const ABI = Dis.ABI;
  const WIN = 10; // instruções antes e depois do PC

  function createCpu(send) {
    const $ = id => document.getElementById(id);
    const box = $('cpu-panel'), regsEl = $('cpu-regs'), disEl = $('cpu-dis'), selMem = $('cpu-mem'), selPc = $('cpu-pc'), info = $('cpu-info');
    let cfg = null, prev = null, changed = new Map();

    function detect(signals, memories) {
      const rfs = memories.filter(m => m.size === 32 && m.width === 32);
      rfs.sort((a, b) => (/reg/i.test(b.name) - /reg/i.test(a.name)) || a.name.length - b.name.length);
      const pcs = signals.filter(s => s.width === 32 && /(^|\.)pc$/i.test(s.name)).sort((a, b) => a.name.length - b.name.length);
      const mems = memories.filter(m => m.width === 32 && !rfs.includes(m));
      mems.sort((a, b) => (/rom|imem|instr/i.test(b.name) - /rom|imem|instr/i.test(a.name)) || b.size - a.size);
      return rfs.length && pcs.length ? { rf: rfs[0], pcs, mems } : null;
    }
    function fill(sel, items, label) {
      sel.innerHTML = '';
      for (const it of items) { const o = document.createElement('option'); o.value = it.name; o.textContent = label(it); sel.appendChild(o); }
    }
    function configure(signals, memories) {
      cfg = detect(signals || [], memories || []);
      box.hidden = !cfg;
      prev = null; changed = new Map();
      regsEl.innerHTML = ''; disEl.innerHTML = '';
      if (!cfg) { send({ type: 'watchSet', set: 'cpu', names: [] }); return; }
      fill(selPc, cfg.pcs, s => s.name);
      fill(selMem, cfg.mems, m => `${m.name} (${m.size} palavras)`);
      selMem.disabled = cfg.mems.length < 2; selPc.disabled = cfg.pcs.length < 2;
      $('cpu-mem-field').hidden = !cfg.mems.length;
      info.textContent = `Banco de registradores: ${cfg.rf.name}.`;
      subscribe();
    }
    function names() {
      const out = [selPc.value];
      for (let i = 0; i < 32; i++) out.push(`${cfg.rf.name}[${i}]`);
      const m = cfg.mems.find(x => x.name === selMem.value);
      if (m) for (let i = 0; i < Math.min(m.size, 1024); i++) out.push(`${m.name}[${i}]`);
      return out;
    }
    function subscribe() { send({ type: 'watchSet', set: 'cpu', names: cfg && box.open ? names() : [] }); }

    function update(m) {
      if (!cfg || m.set !== 'cpu') return;
      const v = m.values, it = m.items;
      const pcIt = it[0];
      const pc = pcIt ? v[pcIt.off] >>> 0 : 0;
      const regs = [];
      for (let i = 0; i < 32; i++) regs.push(it[1 + i] ? v[it[1 + i].off] >>> 0 : 0);
      const code = it.slice(33).map(x => v[x.off] >>> 0);
      const now = performance.now();
      if (prev) regs.forEach((r, i) => { if (r !== prev[i]) changed.set(i, now); });
      prev = regs;
      // registradores
      let h = '';
      for (let i = 0; i < 32; i++) {
        const recent = changed.has(i) && now - changed.get(i) < 1200;
        const r = regs[i];
        h += `<div class="reg${recent ? ' reg-new' : ''}" title="x${i} = ${r} (com sinal: ${r | 0})"><span class="reg-n">x${i}</span><span class="reg-abi">${ABI[i]}</span><span class="reg-v">${r.toString(16).padStart(8, '0')}</span></div>`;
      }
      regsEl.innerHTML = h;
      // programa em volta do PC
      if (!code.length) { disEl.innerHTML = '<li class="muted">Escolha a memória de instruções.</li>'; return; }
      const at = pc >>> 2;
      const lo = Math.max(0, at - WIN), hi = Math.min(code.length - 1, at + WIN);
      let d = '';
      for (let i = lo; i <= hi; i++) {
        const addr = i * 4, w = code[i], x = Dis.disasm(w, addr);
        const cur = i === at;
        d += `<li class="${cur ? 'dis-cur' : ''}${x.bad ? ' dis-bad' : ''}"${cur ? ' aria-current="step"' : ''}><span class="dis-a">${addr.toString(16).padStart(4, '0')}</span><span class="dis-w">${w.toString(16).padStart(8, '0')}</span><span class="dis-t">${x.text}</span></li>`;
      }
      disEl.innerHTML = d;
      $('cpu-pc-val').textContent = `PC = 0x${pc.toString(16).padStart(8, '0')}`;
    }

    box.addEventListener('toggle', subscribe);
    selMem.addEventListener('change', subscribe);
    selPc.addEventListener('change', subscribe);
    return { configure, update, get detected() { return cfg; } };
  }

  window.DE0Cpu = { createCpu };
})();
