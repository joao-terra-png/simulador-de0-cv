/*
 * Aba "Circuito": esquemático gerado a partir do JSON do Yosys (sem achatar a
 * hierarquia) pelo netlistsvg. Os fios ganham cor conforme o valor na simulação:
 * verde = 1, azul = 0, roxo = barramento (passe o mouse para ver o valor).
 */
(function () {
  'use strict';
  const BIG = 1500; // células: acima disso, pergunta antes de desenhar

  function createSchematic(host, opts) {
    host.innerHTML = `
      <div class="sch">
        <div class="sch-bar" role="toolbar" aria-label="Circuito">
          <nav class="sch-crumbs" aria-label="Hierarquia"></nav>
          <span class="sch-gap"></span>
          <button type="button" class="btn small" data-z="out" aria-label="Diminuir zoom">−</button>
          <button type="button" class="btn small" data-z="in" aria-label="Aumentar zoom">+</button>
          <button type="button" class="btn small" data-z="fit">Ajustar</button>
          <label class="check small"><input type="checkbox" class="sch-live" checked> Valores ao vivo</label>
        </div>
        <div class="sch-insts" aria-label="Submódulos"></div>
        <div class="sch-view" tabindex="0" aria-label="Desenho do circuito. Use os botões de zoom ou arraste para mover.">
          <div class="sch-canvas"></div>
          <div class="sch-tip" role="tooltip" hidden></div>
          <p class="sch-msg"></p>
        </div>
        <p class="sch-legend small muted">
          <span class="lg lg-1"></span> 1 · <span class="lg lg-0"></span> 0 · <span class="lg lg-bus"></span> barramento (passe o mouse ou toque) ·
          <span class="lg lg-na"></span> sem valor. Clique num submódulo para entrar nele.
        </p>
      </div>`;
    const q = s => host.querySelector(s);
    const view = q('.sch-view'), canvas = q('.sch-canvas'), tip = q('.sch-tip'), msg = q('.sch-msg');
    let json = null, top = null, path = [], visible = false, dirty = true, renderId = 0;
    let nets = [], values = new Map(), z = { s: 1, x: 0, y: 0 }, svgSize = { w: 1, h: 1 };

    const say = t => { msg.textContent = t || ''; msg.hidden = !t; };
    const curModule = () => (path.length ? path[path.length - 1].module : top);
    const prefix = () => path.map(p => p.inst).join('.');

    function setNetlist(j, topName) {
      json = j; top = topName; path = []; dirty = true; cache.clear();
      if (visible) render();
    }
    function show(v) {
      visible = v;
      if (v && json && dirty) render();
      if (v) startLive(); else opts.sendWatch([]);
    }

    // ---------- trilha e submódulos ----------
    function renderNav() {
      const crumbs = q('.sch-crumbs');
      crumbs.innerHTML = '';
      const levels = [{ label: top, depth: 0 }, ...path.map((p, i) => ({ label: `${p.inst} (${p.module})`, depth: i + 1 }))];
      levels.forEach((l, i) => {
        if (i) crumbs.append(' › ');
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'crumb'; b.textContent = l.label;
        if (i === levels.length - 1) b.setAttribute('aria-current', 'page');
        b.addEventListener('click', () => { path = path.slice(0, l.depth); dirty = true; render(); });
        crumbs.appendChild(b);
      });
      const insts = q('.sch-insts');
      insts.innerHTML = '';
      const mod = json && json.modules[curModule()];
      const subs = mod ? Object.entries(mod.cells).filter(([, c]) => json.modules[c.type]) : [];
      if (subs.length) {
        insts.append('Entrar em: ');
        for (const [name, c] of subs) {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'btn small';
          b.textContent = `${clean(name)} (${clean(c.type)})`;
          b.addEventListener('click', () => enter(clean(name), clean(c.type)));
          insts.appendChild(b);
        }
      }
    }
    const clean = s => String(s).replace(/^\\/, '');
    function enter(inst, module) { path.push({ inst, module }); dirty = true; render(); }

    // ---------- desenho ----------
    function render() {
      if (!json) return;
      dirty = false;
      renderNav();
      const name = curModule(), mod = json.modules[name];
      if (!mod) { say('Módulo não encontrado.'); return; }
      const ncells = Object.keys(mod.cells).length;
      canvas.innerHTML = '';
      nets = [];
      if (ncells > BIG && !mod._force) {
        say(`O módulo ${name} tem ${ncells} células; o desenho pode demorar.`);
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn'; b.textContent = 'Desenhar mesmo assim';
        b.addEventListener('click', () => { mod._force = true; render(); });
        canvas.appendChild(b);
        return;
      }
      say(`Desenhando ${name} (${ncells} células)…`);
      const modules = {};
      for (const [n, m] of Object.entries(json.modules)) modules[n] = { ports: m.ports, cells: m.cells, netnames: m.netnames, attributes: { top: n === name ? 1 : 0 } };
      const id = ++renderId;
      const key = prefix() + '|' + name;
      (async () => {
        try {
          let svg = cache.get(key);
          const t0 = performance.now();
          if (!svg) {
            const lib = await loadLib();
            await new Promise(r => setTimeout(r, 30)); // deixa o "Desenhando…" aparecer
            if (id !== renderId) return;
            svg = await lib.render(skin, { modules });
            cache.set(key, svg);
          }
          if (id !== renderId) return;
          place(svg, mod);
          say('');
          if (opts.onRendered) opts.onRendered({ module: name, ms: performance.now() - t0 });
        } catch (e) {
          if (id === renderId) say('Não foi possível desenhar o circuito: ' + ((e && e.message) || e));
        }
      })();
    }
    // netlistsvg + ELK (layout), baixados do jsDelivr na primeira vez
    const LIBS = ['https://cdn.jsdelivr.net/npm/elkjs@0.3.0/lib/elk.bundled.js', 'https://cdn.jsdelivr.net/npm/netlistsvg@1.0.2/built/netlistsvg.bundle.js'];
    const SKIN = 'https://cdn.jsdelivr.net/npm/netlistsvg@1.0.2/lib/default.svg';
    let libPromise = null, skin = null;
    const cache = new Map();
    function loadLib() {
      if (!libPromise) {
        const load = src => new Promise((res, rej) => {
          const s = document.createElement('script');
          s.src = src; s.async = false;
          s.onload = res; s.onerror = () => rej(new Error('não foi possível baixar ' + src.replace(/^.*\/npm\//, '') + ' (sem internet?)'));
          document.head.appendChild(s);
        });
        libPromise = (async () => {
          if (!window.netlistsvg) { await load(LIBS[0]); await load(LIBS[1]); }
          skin = await (await fetch(SKIN)).text();
          return window.netlistsvg;
        })();
        libPromise.catch(() => { libPromise = null; });
      }
      return libPromise;
    }

    function place(svgText, mod) {
      canvas.innerHTML = svgText;
      const svg = canvas.querySelector('svg');
      if (!svg) return;
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', `Esquemático do módulo ${curModule()}`);
      svgSize = { w: parseFloat(svg.getAttribute('width')) || 800, h: parseFloat(svg.getAttribute('height')) || 600 };
      // fios: classe net_<bits do Yosys separados por vírgula>
      const byKey = new Map();
      for (const el of svg.querySelectorAll('[class^="net_"]')) {
        const key = el.getAttribute('class').split(' ')[0].slice(4);
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push(el);
      }
      const resolve = netIndex(mod);
      const pre = prefix();
      nets = [];
      for (const [key, els] of byKey) {
        const bits = key.split(',');
        const r = resolve(bits);
        const full = r ? (pre ? `${pre}.${r.name}` : r.name) : null;
        nets.push({ key, els, bits, name: full, named: !!r, lo: r ? r.lo : 0, width: bits.length,
          label: r ? (r.width === r.total ? full : `${full}[${r.lo + r.width - 1}${r.width > 1 ? ':' + r.lo : ''}]`) : 'fio interno (sem nome)' });
      }
      // submódulos clicáveis
      const subs = new Map(Object.entries(mod.cells).filter(([, c]) => json.modules[c.type]).map(([n, c]) => [clean(n), clean(c.type)]));
      for (const el of svg.querySelectorAll('[class^="cell_"]')) {
        const n = clean(el.getAttribute('class').split(' ')[0].slice(5));
        if (!subs.has(n)) continue;
        el.classList.add('sch-inst');
        el.addEventListener('click', ev => { if (!dragMoved) { ev.stopPropagation(); enter(n, subs.get(n)); } });
        if (el.tagName === 'rect') { const t = document.createElementNS('http://www.w3.org/2000/svg', 'title'); t.textContent = `Entrar em ${n} (${subs.get(n)})`; el.appendChild(t); }
      }
      fit();
      paint();
      startLive();
    }

    // bits -> nome do sinal (inteiro ou fatia contígua)
    function netIndex(mod) {
      const exact = new Map(), perBit = new Map();
      for (const [n, nn] of Object.entries(mod.netnames)) {
        const name = clean(n);
        const hidden = nn.hide_name || name.includes('$');
        const key = nn.bits.join(',');
        const prev = exact.get(key);
        if (!prev || (prev.hidden && !hidden) || (prev.hidden === hidden && name.length < prev.name.length)) exact.set(key, { name, hidden, total: nn.bits.length });
        if (!hidden) nn.bits.forEach((b, i) => { if (typeof b === 'number' && !perBit.has(b)) perBit.set(b, { name, i, total: nn.bits.length }); });
      }
      return bits => {
        const e = exact.get(bits.join(','));
        if (e && !e.hidden) return { name: e.name, lo: 0, width: bits.length, total: e.total };
        const f = perBit.get(+bits[0]);
        if (!f) return null;
        for (let k = 1; k < bits.length; k++) { const g = perBit.get(+bits[k]); if (!g || g.name !== f.name || g.i !== f.i + k) return null; }
        return { name: f.name, lo: f.i, width: bits.length, total: f.total };
      };
    }
    const watchNames = () => Array.from(new Set(nets.filter(n => n.named).map(n => n.name)));
    // valores ao vivo: primeiro tenta a "reprodução" do módulo (todos os fios); se falhar, só os fios com nome
    let mode = 'replay';
    function startLive() {
      if (!visible || !q('.sch-live').checked || !json || !nets.length) { opts.sendWatch([]); return; }
      if (mode === 'replay' && opts.sendReplay) {
        const subPorts = {};
        for (const [t, m] of Object.entries(json.modules)) { subPorts[t] = {}; for (const [pn, p] of Object.entries(m.ports)) subPorts[t][pn] = p.direction; }
        opts.sendReplay({ name: curModule(), module: json.modules[curModule()], subPorts, prefix: prefix(), wires: nets.map(n => n.bits) });
      } else opts.sendWatch(watchNames());
    }
    function updateReplay(m) {
      m.layout.forEach((l, i) => {
        const n = nets[i];
        if (!n) return;
        if (l.width <= 32) n.val = l.width >= 32 ? m.values[l.off] >>> 0 : m.values[l.off] & (2 ** l.width - 1);
        else { let b = 0n; for (let k = l.words - 1; k >= 0; k--) b = (b << 32n) | BigInt(m.values[l.off + k] >>> 0); n.val = b; }
      });
      paintVals();
    }
    function replayFailed(msg) { mode = 'names'; q('.sch-legend').dataset.modo = 'nomes'; startLive(); if (opts.onReplayError) opts.onReplayError(msg); }

    // ---------- valores ao vivo ----------
    function update(m) {
      values = new Map();
      for (const it of m.items) values.set(it.name, { it, v: m.values });
      paint();
    }
    function sliceVal(n) {
      const x = values.get(n.name);
      if (!x) return null;
      const { it, v } = x;
      if (it.width <= 32 && n.width + n.lo <= 32) return n.width >= 32 ? v[it.off] >>> 0 : (v[it.off] >>> n.lo) & (2 ** n.width - 1);
      let big = 0n;
      for (let k = it.words - 1; k >= 0; k--) big = (big << 32n) | BigInt(v[it.off + k] >>> 0);
      return (big >> BigInt(n.lo)) & ((1n << BigInt(n.width)) - 1n);
    }
    function paint() {
      const live = q('.sch-live').checked;
      for (const n of nets) n.val = live && n.named ? sliceVal(n) : null;
      paintVals();
    }
    function paintVals() {
      const live = q('.sch-live').checked;
      for (const n of nets) {
        const val = live && n.val !== undefined ? n.val : null;
        for (const e of n.els) {
          e.classList.toggle('sv-1', val !== null && n.width === 1 && Number(val) === 1);
          e.classList.toggle('sv-0', val !== null && n.width === 1 && Number(val) === 0);
          e.classList.toggle('sv-bus', val !== null && n.width > 1);
          e.classList.toggle('sv-na', val === null && live);
        }
      }
    }
    const fmtVal = (n) => {
      if (n.val === null || n.val === undefined) return 'sem valor na simulação';
      if (n.width === 1) return String(n.val);
      const hex = n.val.toString(16).toUpperCase().padStart(Math.ceil(n.width / 4), '0');
      return `0x${hex} (${n.val.toString()})`;
    };

    // ---------- dica ao passar o mouse ----------
    let tipNet = null;
    view.addEventListener('pointermove', ev => {
      if (dragging) return;
      const el = ev.target.closest && ev.target.closest('[class^="net_"]');
      const key = el && el.getAttribute('class').split(' ')[0].slice(4);
      const n = key && nets.find(x => x.key === key);
      if (!n) { tip.hidden = true; tipNet = null; return; }
      tipNet = n;
      tip.textContent = `${n.label} = ${fmtVal(n)}`;
      const r = view.getBoundingClientRect();
      tip.style.left = Math.min(r.width - 220, ev.clientX - r.left + 12) + 'px';
      tip.style.top = (ev.clientY - r.top + 12) + 'px';
      tip.hidden = false;
    });
    view.addEventListener('pointerleave', () => { tip.hidden = true; });

    // ---------- zoom e arrastar ----------
    const apply = () => { canvas.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.s})`; };
    function fit() {
      const W = view.clientWidth || 600, H = view.clientHeight || 400;
      z.s = Math.min(1.5, Math.max(0.05, Math.min((W - 20) / svgSize.w, (H - 20) / svgSize.h)));
      z.x = (W - svgSize.w * z.s) / 2; z.y = (H - svgSize.h * z.s) / 2;
      apply();
    }
    function zoomAt(f, cx, cy) {
      const s = Math.min(6, Math.max(0.05, z.s * f));
      z.x = cx - (cx - z.x) * (s / z.s); z.y = cy - (cy - z.y) * (s / z.s); z.s = s;
      apply();
    }
    view.addEventListener('wheel', ev => {
      ev.preventDefault();
      const r = view.getBoundingClientRect();
      zoomAt(ev.deltaY < 0 ? 1.15 : 1 / 1.15, ev.clientX - r.left, ev.clientY - r.top);
    }, { passive: false });
    let dragging = false, dragMoved = false, last = null;
    view.addEventListener('pointerdown', ev => { dragging = true; dragMoved = false; last = { x: ev.clientX, y: ev.clientY }; });
    window.addEventListener('pointermove', ev => {
      if (!dragging) return;
      const dx = ev.clientX - last.x, dy = ev.clientY - last.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) dragMoved = true;
      if (dragMoved) { z.x += dx; z.y += dy; last = { x: ev.clientX, y: ev.clientY }; apply(); tip.hidden = true; }
    });
    window.addEventListener('pointerup', () => { dragging = false; setTimeout(() => { dragMoved = false; }, 0); });
    view.addEventListener('keydown', ev => {
      const step = 40;
      if (ev.key === '+' || ev.key === '=') zoomAt(1.2, view.clientWidth / 2, view.clientHeight / 2);
      else if (ev.key === '-') zoomAt(1 / 1.2, view.clientWidth / 2, view.clientHeight / 2);
      else if (ev.key === 'ArrowLeft') { z.x += step; apply(); } else if (ev.key === 'ArrowRight') { z.x -= step; apply(); }
      else if (ev.key === 'ArrowUp') { z.y += step; apply(); } else if (ev.key === 'ArrowDown') { z.y -= step; apply(); }
      else return;
      ev.preventDefault();
    });
    host.querySelectorAll('[data-z]').forEach(b => b.addEventListener('click', () => {
      const W = view.clientWidth / 2, H = view.clientHeight / 2;
      if (b.dataset.z === 'in') zoomAt(1.25, W, H); else if (b.dataset.z === 'out') zoomAt(1 / 1.25, W, H); else fit();
    }));
    q('.sch-live').addEventListener('change', () => { if (!q('.sch-live').checked) nets.forEach(n => { n.val = null; }); paintVals(); startLive(); });

    return { setNetlist, show, update, updateReplay, replayFailed, get mode() { return mode; }, get nets() { return nets; }, get path() { return path.slice(); }, enter, render };
  }

  window.DE0Schematic = { createSchematic };
})();
