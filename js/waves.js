/*
 * Aba Ondas: visualizador de formas de onda (no estilo do Surfer/GTKWave).
 *
 * Mostra a gravação da simulação ou arquivos .vcd abertos (por exemplo, gerados por
 * um testbench no iverilog). Cada "fonte" fornece a lista de sinais, as linhas
 * mostradas e o trace (formato de sim/vcd.js).
 *
 * Mouse: clique = cursor, Shift+clique = marcador, arrastar = mover no tempo,
 * Ctrl+roda = zoom. Teclado (com o gráfico em foco): ←/→ próxima transição do sinal
 * selecionado, ↑/↓ troca de sinal, +/− zoom, F ajusta, M marcador, Delete remove.
 */
(function () {
  'use strict';
  const V = window.DE0Vcd;
  const RH = 26;          // altura de cada linha
  const RULER = 28;       // altura da régua
  const MAX_SEARCH = 200;
  const FMTS = [['hex', 'hex'], ['dec', 'decimal'], ['sdec', 'com sinal'], ['bin', 'binário'], ['ascii', 'ASCII']];
  const C = {
    bg: '#0b0f14', rowA: '#0e141b', rowB: '#121821', sel: '#1b2836', grid: '#1c2530',
    hi: '#6fdc8c', bus: '#5aa9ff', x: '#ff7a7a', z: '#ffc857', text: '#e8edf2', muted: '#a9b4c0',
    cursor: '#ffd54a', marker: '#4dd0e1', busy: '#3d6b52', end: 'rgba(255,255,255,.04)',
  };

  // "cpu.alu.y" -> escopo "cpu.alu", nome "y"; nomes internos do Yosys ("x$func$top.sv:4$1.v")
  // só são divididos antes do primeiro "$"
  function splitPath(path) {
    const d = path.indexOf('$');
    const head = d < 0 ? path : path.slice(0, d);
    const dot = head.lastIndexOf('.');
    return dot < 0 ? { scope: '', name: path } : { scope: path.slice(0, dot), name: path.slice(dot + 1) };
  }

  // fonte de dados de um arquivo .vcd: as linhas ficam guardadas aqui
  function fileSource(name, trace) {
    const byPath = new Map(trace.vars.map(v => [v.path, v]));
    const rows = [];
    // começa com os sinais do primeiro escopo que tiver sinais (até 12)
    const firstScope = trace.vars.length ? trace.vars[0].scope : '';
    for (const v of trace.vars) if (v.scope === firstScope && rows.length < 12) rows.push({ path: v.path, fmt: v.width === 1 ? 'bin' : 'hex', width: v.width });
    return {
      id: 'arquivo:' + name + ':' + Date.now(), title: name, live: false,
      tree: () => trace.vars.map(v => ({ path: v.path, width: v.width })),
      rows: () => rows,
      add(path) { const v = byPath.get(path); if (v && !rows.some(r => r.path === path)) rows.push({ path, fmt: v.width === 1 ? 'bin' : 'hex', width: v.width }); },
      remove(path) { const i = rows.findIndex(r => r.path === path); if (i >= 0) rows.splice(i, 1); },
      move(i, j) { const [r] = rows.splice(i, 1); rows.splice(j, 0, r); },
      setFmt(path, fmt) { const r = rows.find(x => x.path === path); if (r) r.fmt = fmt; },
      trace: () => trace,
    };
  }

  function createViewer(host, opts) {
    host.innerHTML = `
      <div class="wv">
        <div class="wv-bar">
          <label class="wv-src-l">Mostrar <select id="wv-src"></select></label>
          <button type="button" id="wv-open" class="btn small">Abrir VCD…</button>
          <input type="file" id="wv-file" accept=".vcd,text/plain" hidden>
          <span class="wv-live" id="wv-live">
            <label class="check"><input type="checkbox" id="wv-rec"> Gravar</label>
            <label class="visually-hidden" for="wv-depth">Ciclos guardados</label>
            <select id="wv-depth"></select>
            <label class="check"><input type="checkbox" id="wv-follow" checked> Acompanhar</label>
            <button type="button" id="wv-vcd" class="btn small" title="Arquivo .vcd para abrir no GTKWave ou no Surfer">Baixar VCD</button>
          </span>
          <span class="wv-zoom">
            <button type="button" id="wv-zout" class="btn small" aria-label="Diminuir zoom">−</button>
            <button type="button" id="wv-zin" class="btn small" aria-label="Aumentar zoom">+</button>
            <button type="button" id="wv-fit" class="btn small">Ajustar</button>
          </span>
        </div>
        <p id="wv-info" class="wv-info small" aria-live="polite"></p>
        <div class="wv-body">
          <aside class="wv-side">
            <label for="wv-search">Procurar sinal</label>
            <input id="wv-search" type="search" placeholder="ex.: PC, state, cnt" autocomplete="off" spellcheck="false">
            <div id="wv-tree" class="wv-tree" aria-label="Sinais disponíveis"></div>
          </aside>
          <div class="wv-main" id="wv-main">
            <div class="wv-names">
              <div class="wv-hd"><span>Sinal</span><span>Valor no cursor</span></div>
              <ol id="wv-rows" class="wv-rows" aria-label="Sinais na forma de onda"></ol>
            </div>
            <div class="wv-plot" id="wv-plot">
              <canvas id="wv-ruler" class="wv-ruler" aria-hidden="true"></canvas>
              <canvas id="wv-canvas" class="wv-canvas" tabindex="0" role="img" aria-label="Formas de onda"></canvas>
            </div>
          </div>
        </div>
        <p class="muted small wv-help">Clique: cursor · <kbd>Shift</kbd>+clique: marcador · arrastar ou <kbd>Shift</kbd>+roda: mover · <kbd>Ctrl</kbd>+roda ou <kbd>+</kbd>/<kbd>−</kbd>: zoom ·
          com o gráfico em foco, <kbd>←</kbd>/<kbd>→</kbd> vão para a transição anterior/seguinte do sinal selecionado, <kbd>↑</kbd>/<kbd>↓</kbd> trocam de sinal, <kbd>F</kbd> ajusta, <kbd>M</kbd> põe o marcador no cursor.
          Arraste os nomes para reordenar. Também dá para soltar um arquivo .vcd aqui.</p>
      </div>`;
    const $ = id => host.querySelector('#' + id);
    const canvas = $('wv-canvas'), ruler = $('wv-ruler'), plot = $('wv-plot'), rowsEl = $('wv-rows');
    const sources = [opts.liveSource];
    let src = opts.liveSource;
    let tr = null;                     // trace atual
    let view = null;                   // { t0, tpp } tempo à esquerda e tempo por pixel
    let cursor = null, marker = null;  // tempos
    let selected = 0;
    let follow = true;
    let visible = false;
    let raf = 0;
    const views = new Map();           // estado de cada fonte

    for (const d of opts.depths || []) { const o = document.createElement('option'); o.value = d; o.textContent = `últimos ${d.toLocaleString('pt-BR')} ciclos`; $('wv-depth').appendChild(o); }

    function renderSources() {
      const sel = $('wv-src');
      sel.innerHTML = '';
      for (const s of sources) { const o = document.createElement('option'); o.value = s.id; o.textContent = s.title; sel.appendChild(o); }
      sel.value = src.id;
      $('wv-live').hidden = !src.live;
    }
    function switchTo(s) {
      views.set(src.id, { view, cursor, marker, selected, follow });
      src = s;
      const st = views.get(s.id) || {};
      view = st.view || null; cursor = st.cursor ?? null; marker = st.marker ?? null; selected = st.selected || 0; follow = st.follow ?? true;
      $('wv-follow').checked = follow;
      renderSources(); renderTree(); refresh();
    }
    $('wv-src').addEventListener('change', () => { const s = sources.find(x => x.id === $('wv-src').value); if (s) switchTo(s); });

    // ---------- abrir .vcd ----------
    function openText(name, text) {
      let t;
      try { t = V.parse(text); } catch (e) { info(`Não foi possível ler ${name}: ${e.message}`); return null; }
      if (!t.vars.length) { info(`${name} não tem sinais ($var).`); return null; }
      const s = fileSource(name, t);
      sources.push(s);
      switchTo(s);
      return s;
    }
    async function openFile(f) {
      if (f.size > 200e6) { info('Arquivo grande demais (mais de 200 MB).'); return; }
      info(`Lendo ${f.name}…`);
      openText(f.name, await f.text());
    }
    $('wv-open').addEventListener('click', () => $('wv-file').click());
    $('wv-file').addEventListener('change', () => { const f = $('wv-file').files[0]; if (f) openFile(f); $('wv-file').value = ''; });
    host.addEventListener('dragover', e => { if ([...e.dataTransfer.items].some(i => i.kind === 'file')) { e.preventDefault(); e.stopPropagation(); } });
    host.addEventListener('drop', e => {
      const f = [...e.dataTransfer.files].find(x => /\.vcd$/i.test(x.name));
      if (!f) return;
      e.preventDefault(); e.stopPropagation();
      openFile(f);
    });

    // ---------- gravação (fonte ao vivo) ----------
    function syncLive() {
      const r = opts.recording();
      $('wv-rec').checked = r.on;
      $('wv-depth').value = String(r.depth);
      $('wv-vcd').disabled = !(tr && tr.end > tr.start);
    }
    $('wv-rec').addEventListener('change', () => { opts.setRecording($('wv-rec').checked, +$('wv-depth').value); refresh(); });
    $('wv-depth').addEventListener('change', () => opts.setRecording($('wv-rec').checked, +$('wv-depth').value));
    $('wv-follow').addEventListener('change', () => { follow = $('wv-follow').checked; if (follow) applyFollow(); draw(); });
    $('wv-vcd').addEventListener('click', () => opts.downloadVcd && opts.downloadVcd());

    // ---------- lista de sinais (árvore) ----------
    function buildTree(list) {
      const root = { kids: new Map(), leaves: [] };
      for (const s of list) {
        const sp = splitPath(s.path);
        let n = root;
        for (const p of sp.scope ? sp.scope.split('.') : []) { if (!n.kids.has(p)) n.kids.set(p, { kids: new Map(), leaves: [], name: p }); n = n.kids.get(p); }
        n.leaves.push(s);
      }
      return root;
    }
    function leafButton(s, label) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'wv-leaf';
      const on = src.rows().some(r => r.path === s.path);
      b.disabled = on;
      const c = document.createElement('code'); c.textContent = label;
      const w = document.createElement('span'); w.className = 'muted'; w.textContent = s.width > 1 ? ` [${s.width}]` : '';
      b.append(on ? '✓ ' : '+ ', c, w);
      b.setAttribute('aria-label', `${on ? 'Já na forma de onda' : 'Adicionar'} ${s.path}${s.width > 1 ? ', ' + s.width + ' bits' : ''}`);
      b.addEventListener('click', () => { src.add(s.path); afterRowsChange(); });
      return b;
    }
    function scopeNode(name, node, depth) {
      const d = document.createElement('details');
      d.className = 'wv-scope';
      const sum = document.createElement('summary');
      const nm = document.createElement('span'); nm.textContent = name;
      const all = document.createElement('button');
      all.type = 'button'; all.className = 'wv-all'; all.textContent = '+ todos';
      all.setAttribute('aria-label', `Adicionar todos os sinais de ${name}`);
      all.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); for (const s of node.leaves) src.add(s.path); afterRowsChange(); });
      sum.append(nm, ' ', all);
      d.appendChild(sum);
      let done = false;
      const fill = () => {
        if (done) return; done = true;
        for (const [k, kid] of node.kids) d.appendChild(scopeNode(k, kid, depth + 1));
        for (const s of node.leaves) d.appendChild(leafButton(s, splitPath(s.path).name));
      };
      d.addEventListener('toggle', () => { if (d.open) fill(); });
      if (depth === 0) { d.open = true; fill(); }
      return d;
    }
    function renderTree() {
      const host2 = $('wv-tree');
      host2.innerHTML = '';
      const list = src.tree();
      const q = $('wv-search').value.trim().toLowerCase();
      if (!list.length) { const p = document.createElement('p'); p.className = 'muted small'; p.textContent = src.live ? 'Sintetize um projeto para ver os sinais.' : 'Nenhum sinal.'; host2.appendChild(p); return; }
      if (q) {
        const words = q.split(/\s+/);
        const found = list.filter(s => words.every(w => s.path.toLowerCase().includes(w)));
        for (const s of found.slice(0, MAX_SEARCH)) host2.appendChild(leafButton(s, s.path));
        const p = document.createElement('p'); p.className = 'muted small';
        p.textContent = `${found.length} de ${list.length} sinais${found.length > MAX_SEARCH ? ` (mostrando ${MAX_SEARCH})` : ''}.`;
        host2.appendChild(p);
        return;
      }
      // nomes internos do Yosys (com "$") só aparecem na busca
      const root = buildTree(list.filter(s => !s.path.includes('$')));
      for (const s of root.leaves) host2.appendChild(leafButton(s, s.path));
      for (const [k, kid] of root.kids) host2.appendChild(scopeNode(k, kid, root.kids.size > 3 ? 1 : 0));
    }
    $('wv-search').addEventListener('input', renderTree);
    $('wv-search').addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      const p = $('wv-search').value.trim();
      if (src.add(p) !== false && src.rows().some(r => r.path === p)) afterRowsChange();
    });

    // ---------- linhas (nomes e valores) ----------
    function varOf(path) { return tr ? tr.byPath.get(path) : null; }
    function afterRowsChange() {
      const n = src.rows().length;
      if (selected >= n) selected = Math.max(0, n - 1);
      renderTree(); renderRows(); draw();
    }
    let dragFrom = null;
    function renderRows() {
      rowsEl.innerHTML = '';
      const rows = src.rows();
      rows.forEach((r, i) => {
        const li = document.createElement('li');
        li.className = 'wv-row' + (i === selected ? ' sel' : '');
        li.draggable = true;
        li.tabIndex = -1;
        li.setAttribute('aria-selected', String(i === selected));
        const nm = document.createElement('span'); nm.className = 'wv-name'; nm.title = r.path;
        const sp = splitPath(r.path);
        if (sp.scope) { const sc = document.createElement('span'); sc.className = 'muted'; sc.textContent = sp.scope + '.'; nm.appendChild(sc); }
        nm.append(sp.name);
        const val = document.createElement('code'); val.className = 'wv-val'; val.dataset.i = i;
        const sel = document.createElement('select');
        sel.setAttribute('aria-label', `Formato de ${r.path}`);
        for (const [v, t] of FMTS) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
        sel.value = r.fmt || 'hex';
        sel.addEventListener('change', () => { src.setFmt(r.path, sel.value); paintValues(); draw(); });
        const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'wv-rm'; rm.textContent = '✕';
        rm.setAttribute('aria-label', `Tirar ${r.path} da forma de onda`);
        rm.addEventListener('click', e => { e.stopPropagation(); src.remove(r.path); afterRowsChange(); });
        li.append(nm, val, sel, rm);
        li.addEventListener('click', e => { if (e.target === sel) return; selected = i; markSelected(); draw(); });
        li.addEventListener('keydown', e => {
          if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            const j = i + (e.key === 'ArrowUp' ? -1 : 1);
            if (j < 0 || j >= rows.length) return;
            e.preventDefault(); src.move(i, j); selected = j; afterRowsChange(); rowsEl.children[j].focus();
          }
        });
        li.addEventListener('dragstart', e => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.path); });
        li.addEventListener('dragover', e => { if (dragFrom !== null) { e.preventDefault(); li.classList.add('over'); } });
        li.addEventListener('dragleave', () => li.classList.remove('over'));
        li.addEventListener('drop', e => {
          li.classList.remove('over');
          if (dragFrom === null || dragFrom === i) return;
          e.preventDefault(); e.stopPropagation();
          src.move(dragFrom, i); selected = i; dragFrom = null; afterRowsChange();
        });
        li.addEventListener('dragend', () => { dragFrom = null; });
        rowsEl.appendChild(li);
      });
      if (!rows.length) {
        const li = document.createElement('li'); li.className = 'wv-empty muted small';
        li.textContent = src.live ? 'Nenhum sinal. Escolha na lista ao lado (os mesmos do painel Sinais internos).' : 'Nenhum sinal. Escolha na lista ao lado.';
        rowsEl.appendChild(li);
      }
      paintValues();
    }
    function markSelected() {
      [...rowsEl.children].forEach((li, i) => { li.classList.toggle('sel', i === selected); li.setAttribute('aria-selected', String(i === selected)); });
    }
    function paintValues() {
      const rows = src.rows();
      const t = cursor !== null ? cursor : tr ? tr.end : null;
      rowsEl.querySelectorAll('.wv-val').forEach(el => {
        const r = rows[+el.dataset.i], v = r && varOf(r.path);
        if (!v || t === null) { el.textContent = '—'; return; }
        const sig = tr.sigs[v.sig];
        el.textContent = V.format(V.valueAt(sig, t), v.width, r.fmt, sig.real);
      });
    }

    // ---------- tempo e zoom ----------
    const W = () => Math.max(60, plot.clientWidth);
    function fit() {
      if (!tr) { view = null; return; }
      const span = Math.max(tr.end - tr.start, 1e-9);
      view = { t0: tr.start, tpp: span / W() };
    }
    function minTpp() { return tr ? Math.max((tr.end - tr.start) / 1e7, (tr.cycle || 1) / 200) : 1e-3; }
    function maxTpp() { return tr ? Math.max(tr.end - tr.start, 1) / W() * 1.5 : 1; }
    function clampView() {
      if (!view || !tr) return;
      view.tpp = Math.min(maxTpp(), Math.max(minTpp(), view.tpp));
      const span = W() * view.tpp;
      const lo = tr.start - span * 0.05, hi = tr.end - span * 0.95;
      view.t0 = Math.min(Math.max(view.t0, lo), Math.max(lo, hi));
    }
    function zoom(f, x) {
      if (!view) return;
      if (x === undefined) x = cursor !== null && xOf(cursor) >= 0 && xOf(cursor) <= W() ? xOf(cursor) : W() / 2;
      const t = view.t0 + x * view.tpp;
      view.tpp *= f;
      clampView();
      view.t0 = t - x * view.tpp;
      clampView();
      draw();
    }
    function applyFollow() {
      if (!tr || !view) return;
      const span = W() * view.tpp;
      view.t0 = tr.end - span < tr.start ? tr.start : tr.end - span;
    }
    const xOf = t => (t - view.t0) / view.tpp;
    $('wv-zin').addEventListener('click', () => zoom(1 / 2));
    $('wv-zout').addEventListener('click', () => zoom(2));
    $('wv-fit').addEventListener('click', () => { fit(); follow = false; $('wv-follow').checked = false; draw(); });

    // ---------- desenho ----------
    function setupCanvas(cv, w, h) {
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
        cv.style.width = w + 'px'; cv.style.height = h + 'px';
      }
      const c = cv.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      return c;
    }
    function niceStep(raw) {
      const p = 10 ** Math.floor(Math.log10(raw)), m = raw / p;
      return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
    }
    function drawRuler(w) {
      const c = setupCanvas(ruler, w, RULER);
      c.fillStyle = C.bg; c.fillRect(0, 0, w, RULER);
      c.fillStyle = C.grid; c.fillRect(0, RULER - 1, w, 1);
      if (!tr || !view) return null;
      // com gravação da simulação, as marcas caem em ciclos inteiros
      const base = tr.cycle || 0;
      let step = niceStep(view.tpp * 90);
      if (base && step < base) step = base;
      else if (base) step = niceStep(step / base) * base;
      c.font = '11px ui-monospace, Consolas, monospace'; c.textBaseline = 'middle'; c.textAlign = 'left';
      const first = Math.ceil(view.t0 / step) * step;
      const ticks = [];
      for (let t = first; t <= view.t0 + w * view.tpp; t += step) {
        const x = Math.round(xOf(t)) + 0.5;
        ticks.push(x);
        c.fillStyle = C.muted; c.fillRect(x, RULER - 8, 1, 7);
        const lbl = base ? `${(t / base).toLocaleString('pt-BR')}` : V.fmtTime(t, tr.unit);
        if (x + 3 + c.measureText(lbl).width < w - (base ? 48 : 2)) c.fillText(lbl, x + 3, 10);
      }
      if (base) { c.fillStyle = C.muted; c.textAlign = 'right'; c.fillText('ciclos', w - 4, RULER - 9); }
      // cursor e marcador na régua
      for (const [t, col] of [[marker, C.marker], [cursor, C.cursor]]) {
        if (t === null) continue;
        const x = xOf(t);
        if (x < -2 || x > w + 2) continue;
        c.fillStyle = col; c.beginPath(); c.moveTo(x - 5, RULER - 9); c.lineTo(x + 5, RULER - 9); c.lineTo(x, RULER - 2); c.closePath(); c.fill();
      }
      return ticks;
    }
    function drawRow(c, r, i, w) {
      const y0 = i * RH, hi = y0 + 5, lo = y0 + RH - 5, mid = y0 + RH / 2;
      const v = varOf(r.path);
      if (!v) { c.fillStyle = C.muted; c.textAlign = 'left'; c.fillText(src.live ? 'aguardando dados (deixe a simulação rodar)' : 'sem dados', 6, mid); return; }
      const sig = tr.sigs[v.sig];
      const bit = v.width === 1 && !sig.real;
      const tL = view.t0, tR = view.t0 + w * view.tpp;
      let k = Math.max(0, V.indexAt(sig, tL));
      let busyFrom = null, busyTo = 0;
      const flushBusy = () => {
        if (busyFrom === null) return;
        c.fillStyle = C.busy; c.fillRect(busyFrom, hi, Math.max(1, busyTo - busyFrom), lo - hi);
        busyFrom = null;
      };
      const n = sig.t.length;
      let prevVal = null;
      while (k < n) {
        const ta = Math.max(sig.t[k], tr.start), tb = k + 1 < n ? sig.t[k + 1] : tr.end;
        if (ta > tR) break;
        if (tb <= tL) { k++; continue; }
        const xa = Math.max(-2, xOf(ta)), xb = Math.min(w + 2, xOf(tb));
        const val = sig.v[k];
        if (xb - xa < 1.5 && k + 1 < n) {
          if (busyFrom === null) busyFrom = xa;
          busyTo = xb;
          // pula as mudanças que caem no mesmo pixel
          const k2 = V.indexAt(sig, view.t0 + (Math.floor(xa) + 1) * view.tpp);
          k = Math.max(k + 1, k2);
          prevVal = null;
          continue;
        }
        flushBusy();
        if (bit) {
          if (val === 'x') { c.fillStyle = 'rgba(255,122,122,.35)'; c.fillRect(xa, hi, xb - xa, lo - hi); c.strokeStyle = C.x; c.beginPath(); c.moveTo(xa, mid); c.lineTo(xb, mid); c.stroke(); }
          else if (val === 'z') { c.strokeStyle = C.z; c.beginPath(); c.moveTo(xa, mid); c.lineTo(xb, mid); c.stroke(); }
          else {
            const y = val === '1' ? hi : lo;
            if (val === '1') { c.fillStyle = 'rgba(111,220,140,.12)'; c.fillRect(xa, hi, xb - xa, lo - hi); }
            c.strokeStyle = C.hi; c.beginPath();
            if (prevVal !== null && prevVal !== val) { c.moveTo(xa, prevVal === '1' ? hi : prevVal === '0' ? lo : mid); c.lineTo(xa, y); } else c.moveTo(xa, y);
            c.lineTo(xb, y); c.stroke();
          }
        } else {
          const unk = !sig.real && /x/.test(val), hz = !sig.real && /^z+$/.test(val);
          const e = Math.min(4, (xb - xa) / 2);
          c.beginPath();
          if (hz) { c.moveTo(xa, mid); c.lineTo(xb, mid); c.strokeStyle = C.z; c.stroke(); }
          else {
            c.moveTo(xa, mid); c.lineTo(xa + e, hi); c.lineTo(xb - e, hi); c.lineTo(xb, mid); c.lineTo(xb - e, lo); c.lineTo(xa + e, lo); c.closePath();
            if (unk) { c.fillStyle = 'rgba(255,122,122,.25)'; c.fill(); }
            c.strokeStyle = unk ? C.x : C.bus; c.stroke();
            const txt = V.format(val, v.width, r.fmt, sig.real);
            const vis0 = Math.max(xa + e, 0), vis1 = Math.min(xb - e, w);
            const tw = c.measureText(txt).width;
            if (vis1 - vis0 > 10) {
              c.save(); c.beginPath(); c.rect(vis0, y0, vis1 - vis0, RH); c.clip();
              c.fillStyle = C.text;
              if (tw + 6 < vis1 - vis0) { c.textAlign = 'center'; c.fillText(txt, (vis0 + vis1) / 2, mid); }
              else { c.textAlign = 'left'; c.fillText(txt, vis0 + 3, mid); }
              c.restore();
            }
          }
        }
        prevVal = val;
        k++;
      }
      flushBusy();
    }
    function draw() {
      cancelAnimationFrame(raf); raf = 0;
      if (!visible) return;
      const w = W();
      const rows = src.rows();
      const h = Math.max(RH * 3, rows.length * RH);
      const ticks = drawRuler(w);
      const c = setupCanvas(canvas, w, h);
      c.fillStyle = C.bg; c.fillRect(0, 0, w, h);
      c.font = '12px ui-monospace, Consolas, monospace'; c.textBaseline = 'middle'; c.lineWidth = 1.5;
      rows.forEach((r, i) => { c.fillStyle = i === selected ? C.sel : i % 2 ? C.rowB : C.rowA; c.fillRect(0, i * RH, w, RH); });
      if (ticks) { c.fillStyle = C.grid; for (const x of ticks) c.fillRect(x, 0, 1, h); }
      if (!tr || !view) {
        c.fillStyle = C.muted; c.textAlign = 'left';
        const msg = src.live
          ? (!opts.recording().on ? 'Marque "Gravar" para registrar as formas de onda da simulação.' : !rows.length ? 'Escolha os sinais na lista ao lado.' : 'Aguardando a simulação (rode ou avance alguns ciclos)…')
          : 'Sem dados.';
        c.fillText(msg, 10, RH / 2);
        canvas.setAttribute('aria-label', msg);
        info(msg);
        return;
      }
      // região fora da gravação
      const xs = xOf(tr.start), xe = xOf(tr.end);
      c.fillStyle = C.end;
      if (xs > 0) c.fillRect(0, 0, xs, h);
      if (xe < w) c.fillRect(xe, 0, w - xe, h);
      rows.forEach((r, i) => drawRow(c, r, i, w));
      for (const [t, col] of [[marker, C.marker], [cursor, C.cursor]]) {
        if (t === null) continue;
        const x = Math.round(xOf(t)) + 0.5;
        if (x < 0 || x > w) continue;
        c.fillStyle = col; c.fillRect(x - 0.5, 0, 1.5, h);
      }
      paintValues();
      writeInfo();
    }
    function schedule() { if (!raf) raf = requestAnimationFrame(draw); }
    function tLabel(t) {
      let s = V.fmtTime(t, tr.unit);
      if (tr.cycle) s = `ciclo ${(Math.floor(t / tr.cycle)).toLocaleString('pt-BR')} (${s})`;
      return s;
    }
    function writeInfo() {
      const parts = [];
      parts.push(tr.cycle
        ? `${tr.vars.length} sinais · ciclos ${(tr.start / tr.cycle).toLocaleString('pt-BR')} a ${(tr.end / tr.cycle - 1).toLocaleString('pt-BR')}`
        : `${tr.vars.length.toLocaleString('pt-BR')} sinais · ${V.fmtTime(tr.start, tr.unit)} a ${V.fmtTime(tr.end, tr.unit)}`);
      if (cursor !== null) parts.push(`Cursor: ${tLabel(cursor)}`);
      if (marker !== null) parts.push(`Marcador: ${tLabel(marker)}`);
      if (cursor !== null && marker !== null) {
        const d = Math.abs(cursor - marker);
        parts.push(`Δ = ${V.fmtTime(d, tr.unit)}${tr.cycle ? ` = ${(d / tr.cycle).toLocaleString('pt-BR')} ciclo(s)` : ''}`);
      }
      info(parts.join(' · '));
      const rows = src.rows();
      canvas.setAttribute('aria-label', `Formas de onda de ${rows.length} sinal(is). ${cursor !== null ? 'Valores no cursor na lista de sinais.' : ''}`);
    }
    function info(t) { $('wv-info').textContent = t; }

    // ---------- interação ----------
    let drag = null;
    function rowAt(y) { const i = Math.floor(y / RH); return i >= 0 && i < src.rows().length ? i : -1; }
    // tempo clicado, encostando na transição mais próxima (até 6 px) do sinal da linha
    function snap(x, row) {
      let t = view.t0 + x * view.tpp;
      const r = src.rows()[row], v = r && varOf(r.path);
      if (v) {
        const sig = tr.sigs[v.sig], k = V.indexAt(sig, t);
        for (const kk of [k, k + 1]) if (kk >= 0 && kk < sig.t.length && Math.abs(xOf(sig.t[kk]) - x) <= 6) { t = sig.t[kk]; break; }
      }
      return Math.max(tr.start, Math.min(tr.end, t));
    }
    canvas.addEventListener('pointerdown', e => {
      if (!tr || !view) return;
      canvas.focus({ preventScroll: true });
      const r = canvas.getBoundingClientRect();
      drag = { x0: e.clientX, t0: view.t0, moved: false, x: e.clientX - r.left, y: e.clientY - r.top, shift: e.shiftKey, id: e.pointerId };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x0;
      if (!drag.moved && Math.abs(dx) < 4) return;
      drag.moved = true;
      follow = false; $('wv-follow').checked = false;
      view.t0 = drag.t0 - dx * view.tpp;
      clampView();
      schedule();
    });
    canvas.addEventListener('pointerup', () => {
      if (!drag) return;
      const d = drag; drag = null;
      if (d.moved) return;
      const row = rowAt(d.y);
      if (row >= 0) { selected = row; markSelected(); }
      const t = snap(d.x, row);
      if (d.shift) marker = t; else cursor = t;
      // com o cursor posto, a tela para de acompanhar a simulação
      if (src.live && follow) { follow = false; $('wv-follow').checked = false; }
      draw();
    });
    canvas.addEventListener('pointercancel', () => { drag = null; });
    plot.addEventListener('wheel', e => {
      if (!view) return;
      const r = canvas.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoom(Math.exp(e.deltaY * 0.002), e.clientX - r.left);
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        follow = false; $('wv-follow').checked = false;
        view.t0 += (e.shiftKey ? e.deltaY || e.deltaX : e.deltaX) * view.tpp;
        clampView(); schedule();
      }
    }, { passive: false });
    function jump(dir) {
      const r = src.rows()[selected], v = r && varOf(r.path);
      if (!v || !tr) return;
      const sig = tr.sigs[v.sig];
      const t = cursor !== null ? cursor : dir > 0 ? tr.start : tr.end;
      let k = V.indexAt(sig, t);
      let nt = null;
      if (dir > 0) { if (k + 1 < sig.t.length) nt = sig.t[k + 1]; }
      else { if (k >= 0 && sig.t[k] < t) nt = sig.t[k]; else if (k > 0) nt = sig.t[k - 1]; }
      if (nt === null || nt < tr.start) return;
      cursor = nt;
      // mantém o cursor visível
      const x = xOf(cursor), w = W();
      if (x < 20 || x > w - 20) { view.t0 = cursor - w * view.tpp / 2; clampView(); follow = false; $('wv-follow').checked = false; }
      draw();
    }
    canvas.addEventListener('keydown', e => {
      if (!tr || !view) return;
      const k = e.key;
      let used = true;
      if (k === 'ArrowRight' && !e.shiftKey) jump(1);
      else if (k === 'ArrowLeft' && !e.shiftKey) jump(-1);
      else if (k === 'ArrowRight' || k === 'ArrowLeft') { view.t0 += (k === 'ArrowRight' ? 1 : -1) * W() * view.tpp / 4; clampView(); follow = false; $('wv-follow').checked = false; draw(); }
      else if (k === 'ArrowDown' || k === 'ArrowUp') { const n = src.rows().length; if (n) { selected = (selected + (k === 'ArrowDown' ? 1 : n - 1)) % n; markSelected(); draw(); } }
      else if (k === '+' || k === '=') zoom(1 / 2);
      else if (k === '-' || k === '_') zoom(2);
      else if (k === 'f' || k === 'F') { fit(); follow = false; $('wv-follow').checked = false; draw(); }
      else if ((k === 'm' || k === 'M') && cursor !== null) { marker = cursor; draw(); }
      else if (k === 'Home') { cursor = tr.start; view.t0 = tr.start; clampView(); draw(); }
      else if (k === 'End') { cursor = tr.end; applyFollow(); draw(); }
      else if (k === 'Delete' || k === 'Backspace') { const r = src.rows()[selected]; if (r) { src.remove(r.path); afterRowsChange(); } }
      else if (k === 'Escape') { cursor = null; marker = null; draw(); }
      else used = false;
      if (used) { e.preventDefault(); e.stopPropagation(); }
    });
    new ResizeObserver(() => { if (visible) { if (view && follow && src.live) applyFollow(); schedule(); } }).observe(plot);

    // ---------- atualização ----------
    function loadTrace() {
      const t = src.trace();
      if (t && !t.byPath) t.byPath = new Map(t.vars.map(v => [v.path, v]));
      const fresh = t && (!tr || tr !== t);
      const firstData = t && !view;
      tr = t;
      if (!tr) { view = null; return; }
      if (firstData) {
        if (src.live) { view = { t0: tr.start, tpp: (tr.cycle || 1) / 8 }; clampView(); }
        else fit();
      }
      if (fresh && src.live && follow) applyFollow();
      clampView();
    }
    function refresh() {
      loadTrace();
      if (src.live) syncLive();
      if (!visible) return;
      renderRows();
      draw();
    }
    // chamado a cada nova gravação vinda da simulação
    function liveData() {
      if (!src.live) return;
      loadTrace();
      syncLive();
      if (visible) schedule();
    }
    let autoRec = false;
    function show(on) {
      visible = on;
      if (!on) return;
      // na primeira visita à aba, liga a gravação (dá para desligar depois)
      if (src.live && !autoRec && !opts.recording().on) { autoRec = true; opts.setRecording(true, opts.recording().depth < 1024 ? 4096 : opts.recording().depth); }
      renderSources(); renderTree(); refresh();
    }
    function rowsChanged() { if (visible) { renderTree(); refresh(); } }

    renderSources();
    return {
      show, refresh, liveData, rowsChanged, openText,
      get state() { return { source: src.id, live: src.live, rows: src.rows().map(r => r.path), view: view && { ...view }, cursor, marker, selected, follow, trace: tr && { start: tr.start, end: tr.end, vars: tr.vars.length } }; },
      setCursor(t) { cursor = t; draw(); }, setMarker(t) { marker = t; draw(); },
      jump, zoom, fit() { fit(); draw(); },
      valueText(i) { const el = rowsEl.querySelector(`.wv-val[data-i="${i}"]`); return el ? el.textContent : null; },
    };
  }

  window.DE0Waves = { createViewer, fileSource };
})();
