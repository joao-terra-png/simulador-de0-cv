/*
 * Painel de sinais: escolher sinais internos (e palavras de memórias, como os
 * registradores do RISC-V), ver o valor atual e uma forma de onda dos últimos
 * N ciclos do CLOCK_50.
 */
(function () {
  'use strict';
  const MAX_LIST = 60;

  function fmtValue(words, off, nw, width, fmt) {
    if (width <= 32) {
      const v = words[off] >>> 0;
      switch (fmt) {
        case 'dec': return String(v);
        case 'sdec': return String(width === 32 ? v | 0 : (v & (2 ** (width - 1))) ? v - 2 ** width : v);
        case 'bin': return v.toString(2).padStart(width, '0');
        default: return '0x' + v.toString(16).toUpperCase().padStart(Math.ceil(width / 4), '0');
      }
    }
    let big = 0n;
    for (let k = nw - 1; k >= 0; k--) big = (big << 32n) | BigInt(words[off + k] >>> 0);
    switch (fmt) {
      case 'dec': return big.toString();
      case 'sdec': return ((big >> BigInt(width - 1)) & 1n ? big - (1n << BigInt(width)) : big).toString();
      case 'bin': return big.toString(2).padStart(width, '0');
      default: return '0x' + big.toString(16).toUpperCase().padStart(Math.ceil(width / 4), '0');
    }
  }

  function createSignals(host, send, hooks = {}) {
    host.innerHTML = `
      <details class="signals" id="sig-details">
        <summary><h2>Sinais internos e forma de onda</h2></summary>
        <div class="sig-body">
          <div class="sig-pick">
            <label for="sig-search">Procurar sinal</label>
            <input id="sig-search" type="search" placeholder="ex.: cpu.PC, state, RegisterBank[10]" autocomplete="off" spellcheck="false">
            <ul id="sig-list" class="sig-list" aria-label="Sinais encontrados"></ul>
            <p id="sig-count" class="muted small"></p>
          </div>
          <div class="sig-watch">
            <table class="sig-table">
              <caption class="visually-hidden">Sinais observados</caption>
              <thead><tr><th scope="col">Sinal</th><th scope="col">Valor</th><th scope="col">Formato</th><th scope="col"><span class="visually-hidden">Remover</span></th></tr></thead>
              <tbody id="sig-rows"></tbody>
            </table>
            <p id="sig-empty" class="muted small">Nenhum sinal escolhido. Procure à esquerda e clique para adicionar.</p>
            <div class="wave-ctl">
              <label class="check"><input type="checkbox" id="wave-on"> Gravar forma de onda</label>
              <label for="wave-depth" class="visually-hidden">Ciclos guardados</label>
              <select id="wave-depth">
                <option value="64">últimos 64 ciclos</option>
                <option value="256" selected>últimos 256 ciclos</option>
                <option value="1024">últimos 1.024 ciclos</option>
                <option value="4096">últimos 4.096 ciclos</option>
                <option value="16384">últimos 16.384 ciclos</option>
                <option value="65536">últimos 65.536 ciclos</option>
              </select>
              <button type="button" id="wave-vcd" class="btn small" disabled title="Arquivo .vcd para abrir no GTKWave ou no Surfer">Baixar VCD</button>
              <span class="muted small">Gravar deixa a simulação mais lenta (um valor por ciclo do CLOCK_50).</span>
            </div>
            <div class="wave-wrap" id="wave-wrap" hidden>
              <canvas id="wave" class="wave" role="img" aria-label="Forma de onda"></canvas>
              <p id="wave-cursor" class="muted small wave-cursor" aria-live="polite"></p>
            </div>
          </div>
        </div>
      </details>`;
    const $ = id => host.querySelector('#' + id);
    const search = $('sig-search'), list = $('sig-list'), rows = $('sig-rows');
    const canvas = $('wave'), ctx2 = canvas.getContext('2d');
    let all = [];           // [{name, width}]
    let watched = [];       // [{name, width, fmt}]
    let storageKey = null;
    let last = null;        // última mensagem 'watch'
    let lastWave = null;
    let hoverX = null;

    function save() {
      if (!storageKey) return;
      try { localStorage.setItem(storageKey, JSON.stringify(watched.map(w => ({ name: w.name, fmt: w.fmt })))); } catch (_) { /* privado */ }
    }
    function sendWatch() { lastWave = null; send({ type: 'watch', names: watched.map(w => w.name) }); save(); renderRows(); if (hooks.onRows) hooks.onRows(); }

    function configure(signals, memories, key) {
      all = signals.slice();
      for (const m of memories || []) {
        if (m.size <= 64) for (let i = 0; i < m.size; i++) all.push({ name: `${m.name}[${i}]`, width: m.width, mem: true });
        else all.push({ name: `${m.name}[0..${m.size - 1}]`, width: m.width, mem: true, range: m });
      }
      storageKey = key;
      watched = [];
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { saved = null; }
      for (const s of saved || []) {
        const f = findSignal(s.name);
        if (f) watched.push({ name: s.name, width: f.width, fmt: s.fmt || 'hex' });
      }
      last = null; lastWave = null;
      renderList();
      sendWatch();
      send({ type: 'wave', on: $('wave-on').checked, depth: +$('wave-depth').value });
    }
    // aceita "ram.RAM[130]" mesmo que a memória grande não esteja listada palavra a palavra
    function findSignal(name) {
      const s = all.find(x => x.name === name && !x.range);
      if (s) return s;
      const m = name.match(/^(.*)\[(\d+)\]$/);
      if (!m) return null;
      const r = all.find(x => x.range && x.range.name === m[1]);
      return r && +m[2] < r.range.size ? { name, width: r.width } : null;
    }

    function renderList() {
      const q = search.value.trim().toLowerCase();
      const words = q.split(/\s+/).filter(Boolean);
      let found = all.filter(s => words.every(w => s.name.toLowerCase().includes(w)));
      const exact = findSignal(search.value.trim());
      if (exact && !found.some(f => f.name === exact.name)) found.unshift(exact);
      list.innerHTML = '';
      for (const s of found.slice(0, MAX_LIST)) {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sig-add';
        const isW = watched.some(w => w.name === s.name);
        b.disabled = isW || !!s.range;
        b.innerHTML = '';
        const n = document.createElement('code'); n.textContent = s.name;
        const w = document.createElement('span'); w.className = 'muted'; w.textContent = s.range ? ` ${s.width} bits — digite o índice, ex.: ${s.range.name}[0]` : ` [${s.width}]`;
        b.append(isW ? '✓ ' : '+ ', n, w);
        b.setAttribute('aria-label', `${isW ? 'Já observado' : 'Observar'} ${s.name}, ${s.width} bits`);
        b.addEventListener('click', () => { if (!watched.some(x => x.name === s.name)) { watched.push({ name: s.name, width: s.width, fmt: s.width === 1 ? 'bin' : 'hex' }); sendWatch(); renderList(); } });
        li.appendChild(b);
        list.appendChild(li);
      }
      $('sig-count').textContent = all.length ? `${found.length} de ${all.length} sinais${found.length > MAX_LIST ? ` (mostrando ${MAX_LIST}; refine a busca)` : ''}.` : 'Sintetize um projeto para ver os sinais.';
    }

    function renderRows() {
      rows.innerHTML = '';
      $('sig-empty').hidden = watched.length > 0;
      watched.forEach((w, i) => {
        const tr = document.createElement('tr');
        const th = document.createElement('th'); th.scope = 'row';
        const c = document.createElement('code'); c.textContent = w.name; th.appendChild(c);
        const sp = document.createElement('span'); sp.className = 'muted small'; sp.textContent = ` [${w.width}]`; th.appendChild(sp);
        const td = document.createElement('td'); td.className = 'sig-val'; td.dataset.i = i; td.textContent = '—';
        const tf = document.createElement('td');
        const sel = document.createElement('select');
        sel.setAttribute('aria-label', `Formato de ${w.name}`);
        for (const [v, t] of [['hex', 'hex'], ['dec', 'decimal'], ['sdec', 'com sinal'], ['bin', 'binário']]) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
        sel.value = w.fmt;
        sel.addEventListener('change', () => { w.fmt = sel.value; save(); paintValues(); drawWave(); });
        tf.appendChild(sel);
        const tr2 = document.createElement('td');
        const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'sig-rm'; rm.textContent = '✕';
        rm.setAttribute('aria-label', `Parar de observar ${w.name}`);
        rm.addEventListener('click', () => { watched.splice(i, 1); sendWatch(); renderList(); });
        tr2.appendChild(rm);
        tr.append(th, td, tf, tr2);
        rows.appendChild(tr);
      });
      paintValues();
    }

    function itemFor(w) { return last && last.items.find(it => it.name === w.name); }
    function waveItem(w) { return lastWave && lastWave.items && lastWave.items.find(it => it.name === w.name); }
    function paintValues() {
      if (!last) return;
      rows.querySelectorAll('.sig-val').forEach(td => {
        const w = watched[+td.dataset.i];
        const it = w && itemFor(w);
        td.textContent = it ? fmtValue(last.values, it.off, it.words, it.width, w.fmt) : '—';
      });
    }

    // ---------- forma de onda ----------
    function drawWave() {
      const wrap = $('wave-wrap');
      const wv = lastWave;
      wrap.hidden = !($('wave-on').checked && watched.length);
      if (wrap.hidden) return;
      const dpr = window.devicePixelRatio || 1;
      const rowH = 26, top = 22, labelW = Math.min(170, Math.max(90, wrap.clientWidth * 0.28));
      const W = Math.max(200, wrap.clientWidth), H = top + rowH * watched.length + 6;
      canvas.width = W * dpr; canvas.height = H * dpr;
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
      const c = ctx2;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.fillStyle = '#0b0f14'; c.fillRect(0, 0, W, H);
      c.font = '11px ui-monospace, Consolas, monospace';
      c.textBaseline = 'middle';
      const n = wv ? wv.count : 0;
      const plotW = W - labelW - 8;
      const xOf = i => labelW + (n ? (i / n) * plotW : 0);
      // eixo de ciclos
      c.fillStyle = '#a9b4c0';
      if (n) {
        const first = wv.endCycle - n + 1;
        const ticks = 5;
        for (let t = 0; t <= ticks; t++) {
          const i = Math.round((n - 1) * t / ticks), x = xOf(i);
          c.fillRect(x, top - 6, 1, 4);
          const lbl = (first + i).toLocaleString('pt-BR');
          c.textAlign = t === ticks ? 'right' : t === 0 ? 'left' : 'center';
          c.fillText(lbl, Math.min(x, W - 2), 8);
        }
      } else { c.textAlign = 'left'; c.fillText('aguardando ciclos…', labelW, 8); }
      watched.forEach((w, r) => {
        const y0 = top + r * rowH, mid = y0 + rowH / 2, hi = y0 + 5, lo = y0 + rowH - 5;
        c.fillStyle = r % 2 ? '#121821' : '#0e141b'; c.fillRect(0, y0, W, rowH);
        c.fillStyle = '#e8edf2'; c.textAlign = 'left';
        const short = w.name.length > 22 ? '…' + w.name.slice(-21) : w.name;
        c.fillText(short, 6, mid);
        if (!n) return;
        const it = waveItem(w);
        if (!it) return;
        const st = wv.stride;
        const val = i => { let v = 0; for (let k = it.words - 1; k >= 0; k--) v = v * 4294967296 + (wv.data[i * st + it.off + k] >>> 0); return v; };
        c.strokeStyle = it.width === 1 ? '#6fdc8c' : '#5aa9ff';
        c.lineWidth = 1.5;
        if (it.width === 1) {
          c.beginPath();
          let prev = val(0);
          c.moveTo(xOf(0), prev ? hi : lo);
          for (let i = 1; i < n; i++) { const v = val(i); if (v !== prev) { const x = xOf(i); c.lineTo(x, prev ? hi : lo); c.lineTo(x, v ? hi : lo); prev = v; } }
          c.lineTo(xOf(n), prev ? hi : lo);
          c.stroke();
        } else {
          let s0 = 0;
          for (let i = 1; i <= n; i++) {
            if (i < n && val(i) === val(s0)) continue;
            const xa = xOf(s0), xb = xOf(i), e = Math.min(3, (xb - xa) / 2);
            c.beginPath();
            c.moveTo(xa, mid); c.lineTo(xa + e, hi); c.lineTo(xb - e, hi); c.lineTo(xb, mid); c.lineTo(xb - e, lo); c.lineTo(xa + e, lo); c.closePath();
            c.stroke();
            const txt = fmtValue(wv.data, s0 * st + it.off, it.words, it.width, w.fmt === 'bin' && it.width > 8 ? 'hex' : w.fmt);
            if (c.measureText(txt).width + 8 < xb - xa) { c.fillStyle = '#e8edf2'; c.textAlign = 'center'; c.fillText(txt, (xa + xb) / 2, mid); }
            s0 = i;
          }
        }
      });
      // cursor
      if (hoverX !== null && n) {
        const i = Math.max(0, Math.min(n - 1, Math.floor((hoverX - labelW) / plotW * n)));
        const x = xOf(i) + Math.max(0.5, plotW / n / 2);
        c.fillStyle = 'rgba(255, 213, 74, .8)'; c.fillRect(x, top - 2, 1, H - top);
        const cyc = wv.endCycle - n + 1 + i;
        const parts = watched.map(w => { const it = waveItem(w); return it ? `${w.name} = ${fmtValue(wv.data, i * wv.stride + it.off, it.words, it.width, w.fmt)}` : null; }).filter(Boolean);
        $('wave-cursor').textContent = `Ciclo ${cyc.toLocaleString('pt-BR')}: ${parts.join(' · ')}`;
      } else $('wave-cursor').textContent = n ? `Ciclos ${(wv.endCycle - n + 1).toLocaleString('pt-BR')} a ${wv.endCycle.toLocaleString('pt-BR')}. Passe o mouse (ou toque) para ver os valores.` : '';
      canvas.setAttribute('aria-label', `Forma de onda de ${watched.length} sinal(is) nos últimos ${n} ciclos. Os valores atuais estão na tabela acima.`);
    }
    const setHover = ev => { const r = canvas.getBoundingClientRect(); hoverX = ev.clientX - r.left; drawWave(); };
    canvas.addEventListener('pointermove', setHover);
    canvas.addEventListener('pointerdown', setHover);
    canvas.addEventListener('pointerleave', () => { hoverX = null; drawWave(); });

    function update(m) {
      last = m;
      if (m.wave) { lastWave = Object.assign(m.wave, { items: m.items, stride: m.stride }); if (hooks.onWave) hooks.onWave(); }
      $('wave-vcd').disabled = !(lastWave && lastWave.count && $('wave-on').checked);
      paintValues();
      if (m.wave || !$('wave-on').checked) drawWave();
    }

    search.addEventListener('input', renderList);
    search.addEventListener('keydown', e => {
      if (e.key === 'Enter') { const f = findSignal(search.value.trim()); if (f && !watched.some(w => w.name === f.name)) { watched.push({ name: f.name, width: f.width, fmt: 'hex' }); sendWatch(); renderList(); } }
    });
    $('wave-on').addEventListener('change', () => { lastWave = null; send({ type: 'wave', on: $('wave-on').checked, depth: +$('wave-depth').value }); drawWave(); if (hooks.onWave) hooks.onWave(); });
    $('wave-depth').addEventListener('change', () => { lastWave = null; send({ type: 'wave', on: $('wave-on').checked, depth: +$('wave-depth').value }); if (hooks.onWave) hooks.onWave(); });
    window.addEventListener('resize', () => drawWave());

    // VCD (Value Change Dump): cada amostra é o fim de um ciclo do CLOCK_50 (20 ns)
    function toVcd() {
      const wv = lastWave;
      if (!wv || !wv.count) return null;
      const st = wv.stride, n = wv.count, first = wv.endCycle - n + 1;
      const vars = watched.map((w, i) => ({ w, it: waveItem(w), id: vcdId(i) })).filter(v => v.it);
      const bits = (v, i) => {
        let s = '';
        for (let b = v.it.width - 1; b >= 0; b--) s += (wv.data[i * st + v.it.off + (b >>> 5)] >>> (b & 31)) & 1;
        return s;
      };
      const val = (v, i) => (v.it.width === 1 ? bits(v, i) + v.id : `b${bits(v, i).replace(/^0+(?=.)/, '')} ${v.id}`);
      let out = `$date ${new Date().toISOString()} $end\n$version Simulador DE0-CV $end\n$timescale 1ns $end\n$scope module simulador $end\n`;
      for (const v of vars) out += `$var wire ${v.it.width} ${v.id} ${v.w.name.replace(/[\s[\]]/g, '_')} $end\n`;
      out += '$upscope $end\n$enddefinitions $end\n';
      let prev = [];
      for (let i = 0; i < n; i++) {
        const cur = vars.map(v => val(v, i));
        const ch = cur.filter((c, k) => c !== prev[k]);
        if (i === 0) out += `#${first * 20}\n$dumpvars\n${cur.join('\n')}\n$end\n`;
        else if (ch.length) out += `#${(first + i) * 20}\n${ch.join('\n')}\n`;
        prev = cur;
      }
      return out + `#${(first + n) * 20}\n`;
    }
    function vcdId(i) { let s = ''; do { s += String.fromCharCode(33 + (i % 94)); i = Math.floor(i / 94) - 1; } while (i >= 0); return s; }
    function downloadVcd() {
      const text = toVcd();
      if (!text) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      a.download = 'forma-de-onda.vcd';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
    $('wave-vcd').addEventListener('click', downloadVcd);

    // gravação no formato do visualizador da aba Ondas (sim/vcd.js)
    let traceCache = null;
    function trace() {
      const wv = lastWave;
      if (!wv || !wv.count || !wv.items || !window.DE0Vcd) return null;
      if (traceCache && traceCache.src === wv) return traceCache.tr;
      const items = watched.map(w => waveItem(w)).filter(Boolean);
      const tr = window.DE0Vcd.fromSamples({ items, data: wv.data, stride: wv.stride, count: wv.count, firstCycle: wv.endCycle - wv.count + 1 });
      traceCache = { src: wv, tr };
      return tr;
    }
    function addWatch(name) {
      const f = findSignal(name);
      if (f && !watched.some(w => w.name === name)) { watched.push({ name, width: f.width, fmt: f.width === 1 ? 'bin' : 'hex' }); sendWatch(); renderList(); }
      return !!f;
    }
    function removeWatch(name) { const i = watched.findIndex(w => w.name === name); if (i >= 0) { watched.splice(i, 1); sendWatch(); renderList(); } }
    function moveWatch(i, j) { if (i === j || !watched[i] || j < 0 || j >= watched.length) return; const [w] = watched.splice(i, 1); watched.splice(j, 0, w); sendWatch(); }
    function setFmt(name, fmt) { const w = watched.find(x => x.name === name); if (w) { w.fmt = fmt; save(); renderRows(); drawWave(); } }
    function recording() { return { on: $('wave-on').checked, depth: +$('wave-depth').value }; }
    function setRecording(on, depth) {
      $('wave-on').checked = !!on;
      if (depth) $('wave-depth').value = String(depth);
      lastWave = null;
      send({ type: 'wave', on: !!on, depth: +$('wave-depth').value });
      drawWave();
      if (hooks.onWave) hooks.onWave();
    }

    return { configure, update, toVcd, downloadVcd, trace, recording, setRecording, add: addWatch, remove: removeWatch, move: moveWatch, setFmt, findSignal, get all() { return all; }, get watched() { return watched; }, get snapshot() { return { last, wave: lastWave }; } };
  }

  window.DE0Signals = { createSignals, fmtValue };
})();
