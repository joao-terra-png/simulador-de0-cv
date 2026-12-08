/*
 * Desenho da placa DE0-CV: HEX5..HEX0, LEDR9..0, SW9..0, KEY3..0.
 * Os componentes cujas portas não existem no módulo top ficam ocultos.
 */
(function () {
  'use strict';
  const SVGNS = 'http://www.w3.org/2000/svg';
  // segmentos a..g (bit 0 = a ... bit 6 = g), ativos em 0
  const SEGS = [
    '11,4 39,4 43,8 39,12 11,12 7,8',      // a
    '42,11 46,15 46,36 42,40 38,36 38,15', // b
    '42,42 46,46 46,67 42,71 38,67 38,46', // c
    '11,70 39,70 43,74 39,78 11,78 7,74',  // d
    '8,42 12,46 12,67 8,71 4,67 4,46',     // e
    '8,11 12,15 12,36 8,40 4,36 4,15',     // f
    '11,37 39,37 43,41 39,45 11,45 7,41',  // g
  ];
  // padrão (1 = segmento aceso, bits gfedcba) -> caractere, para leitores de tela
  const CHARS = { 0x3F: '0', 0x06: '1', 0x5B: '2', 0x4F: '3', 0x66: '4', 0x6D: '5', 0x7D: '6', 0x07: '7', 0x27: '7', 0x7F: '8', 0x6F: '9', 0x67: '9',
    0x77: 'A', 0x7C: 'b', 0x39: 'C', 0x58: 'c', 0x5E: 'd', 0x79: 'E', 0x71: 'F', 0x76: 'H', 0x74: 'h', 0x38: 'L', 0x54: 'n', 0x5C: 'o', 0x73: 'P', 0x50: 'r', 0x3E: 'U', 0x1C: 'u', 0x6E: 'y', 0x40: '-', 0x00: 'apagado' };
  const KEY_SHORTCUTS = ['r', 'e', 'w', 'q']; // KEY0..KEY3 (da direita para a esquerda, como na placa)

  function el(tag, attrs, children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
    }
    for (const c of children || []) e.appendChild(c);
    return e;
  }

  function createBoard(root, handlers) {
    const state = { sw: 0, keyPressed: 0, ports: {}, groups: [], latch: 0 };
    root.innerHTML = '';
    const board = el('div', { class: 'board', role: 'group', 'aria-label': 'Placa DE0-CV' });
    const title = el('div', { class: 'silk title', text: 'DE0-CV' });
    const noPorts = el('p', { class: 'board-empty', text: 'Sintetize um projeto para ver a placa funcionando.' });

    // displays
    const hexRow = el('div', { class: 'hex-row', role: 'group', 'aria-label': 'Displays de 7 segmentos' });
    const hex = [];
    for (let d = 5; d >= 0; d--) {
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('viewBox', '0 0 50 82');
      svg.setAttribute('class', 'hex-svg');
      svg.setAttribute('aria-hidden', 'true');
      const g = document.createElementNS(SVGNS, 'g');
      g.setAttribute('transform', 'skewX(-6) translate(5 0)');
      const segs = SEGS.map(pts => { const p = document.createElementNS(SVGNS, 'polygon'); p.setAttribute('points', pts); p.setAttribute('class', 'seg'); g.appendChild(p); return p; });
      svg.appendChild(g);
      const wrap = el('div', { class: 'hex', role: 'img', 'aria-label': `HEX${d}: apagado` }, [svg, el('span', { class: 'silk', text: `HEX${d}` })]);
      hexRow.appendChild(wrap);
      hex[d] = { wrap, segs, label: '' };
    }

    // LEDs
    const ledRow = el('div', { class: 'led-row', role: 'group', 'aria-label': 'LEDs vermelhos LEDR' });
    const leds = [];
    for (let i = 9; i >= 0; i--) {
      const dot = el('span', { class: 'led-dot' });
      const w = el('div', { class: 'led', role: 'img', 'aria-label': `LEDR${i} apagado` }, [dot, el('span', { class: 'silk', text: `LEDR${i}` })]);
      ledRow.appendChild(w);
      leds[i] = { wrap: w, dot, on: -1 };
    }

    // chaves
    const swRow = el('div', { class: 'sw-row', role: 'group', 'aria-label': 'Chaves SW' });
    const sws = [];
    for (let i = 9; i >= 0; i--) {
      const b = el('button', { type: 'button', class: 'sw', role: 'switch', 'aria-checked': 'false', 'aria-label': `SW${i}`, title: `SW${i} (atalho: tecla ${i})` },
        [el('span', { class: 'sw-track' }, [el('span', { class: 'sw-knob' })])]);
      b.addEventListener('click', () => toggleSw(i));
      const w = el('div', { class: 'sw-wrap' }, [b, el('span', { class: 'silk', text: `SW${i}` })]);
      swRow.appendChild(w);
      sws[i] = { wrap: w, btn: b };
    }

    // botões
    const keyRow = el('div', { class: 'key-row', role: 'group', 'aria-label': 'Botões KEY (ativos em 0)' });
    const keys = [];
    for (let i = 3; i >= 0; i--) {
      const sc = KEY_SHORTCUTS[i].toUpperCase();
      const b = el('button', { type: 'button', class: 'key', 'aria-pressed': 'false', 'aria-label': `KEY${i}, segure para apertar (atalho: ${sc}; Shift+clique trava)`, title: `KEY${i} — segure (atalho ${sc}); Shift+clique trava apertado` },
        [el('span', { class: 'key-cap' }), el('span', { class: 'key-sc', text: sc })]);
      const press = ev => {
        if (ev.button !== undefined && ev.button !== 0) return;
        if (ev.shiftKey) { setKey(i, !(state.latch & (1 << i)), true); return; }
        if (b.setPointerCapture && ev.pointerId !== undefined) try { b.setPointerCapture(ev.pointerId); } catch (_) { /* ok */ }
        setKey(i, true);
        ev.preventDefault();
      };
      const release = () => { if (!(state.latch & (1 << i))) setKey(i, false); };
      b.addEventListener('pointerdown', press);
      b.addEventListener('pointerup', release);
      b.addEventListener('pointercancel', release);
      b.addEventListener('lostpointercapture', release);
      b.addEventListener('keydown', ev => { if ((ev.key === ' ' || ev.key === 'Enter') && !ev.repeat) { setKey(i, true); ev.preventDefault(); } });
      b.addEventListener('keyup', ev => { if (ev.key === ' ' || ev.key === 'Enter') { release(); ev.preventDefault(); } });
      b.addEventListener('contextmenu', ev => ev.preventDefault());
      const w = el('div', { class: 'key-wrap' }, [b, el('span', { class: 'silk', text: `KEY${i}` })]);
      keyRow.appendChild(w);
      keys[i] = { wrap: w, btn: b };
    }

    const top = el('div', { class: 'board-top' }, [hexRow]);
    const bottom = el('div', { class: 'board-bottom' }, [el('div', { class: 'io-left' }, [ledRow, swRow]), keyRow]);
    board.append(title, noPorts, top, bottom);
    root.appendChild(board);

    function toggleSw(i) {
      state.sw ^= 1 << i;
      renderSw();
      send('SW');
    }
    function setKey(i, down, latch) {
      if (latch !== undefined) state.latch = down ? state.latch | (1 << i) : state.latch & ~(1 << i);
      const before = state.keyPressed;
      state.keyPressed = down ? state.keyPressed | (1 << i) : state.keyPressed & ~(1 << i);
      keys[i].btn.setAttribute('aria-pressed', String(!!down));
      keys[i].btn.classList.toggle('down', !!down);
      keys[i].btn.classList.toggle('latched', !!(state.latch & (1 << i)));
      if (before !== state.keyPressed) send('KEY');
    }
    function renderSw() {
      for (let i = 0; i < 10; i++) {
        const on = !!(state.sw & (1 << i));
        sws[i].btn.setAttribute('aria-checked', String(on));
        sws[i].btn.classList.toggle('on', on);
      }
    }
    function inputValues() { return { SW: state.sw, KEY: ~state.keyPressed & 0xF }; }
    function send(name) {
      if (!state.ports[name]) return;
      handlers.onInput(name, inputValues()[name]);
    }

    function configure(ports, groups) {
      state.ports = ports || {};
      state.groups = groups || [];
      const has = n => !!state.ports[n];
      const w = n => (state.ports[n] ? state.ports[n].width : 0);
      for (let d = 0; d < 6; d++) hex[d].wrap.hidden = !has('HEX' + d);
      for (let i = 0; i < 10; i++) {
        leds[i].wrap.hidden = !(has('LEDR') && i < w('LEDR'));
        sws[i].wrap.hidden = !(has('SW') && i < w('SW'));
      }
      for (let i = 0; i < 4; i++) keys[i].wrap.hidden = !(has('KEY') && i < w('KEY'));
      hexRow.hidden = ![0, 1, 2, 3, 4, 5].some(d => has('HEX' + d));
      ledRow.hidden = !has('LEDR');
      swRow.hidden = !has('SW');
      keyRow.hidden = !has('KEY');
      const any = ['LEDR', 'SW', 'KEY', 'HEX0', 'HEX1', 'HEX2', 'HEX3', 'HEX4', 'HEX5', 'VGA_R', 'VGA_HS'].some(has);
      noPorts.hidden = any;
      noPorts.textContent = ports ? 'Nenhuma porta da DE0-CV (CLOCK_50, KEY, SW, LEDR, HEX0..HEX5, VGA_*) no módulo top.' : 'Sintetize um projeto para ver a placa funcionando.';
      for (const l of leds) l.on = -1;
    }

    let lastAria = 0;
    function update(levels, running) {
      const now = performance.now();
      const aria = !running || now - lastAria > 500;
      if (aria) lastAria = now;
      for (const g of state.groups) {
        if (g.name === 'LEDR') {
          for (let i = 0; i < Math.min(10, g.width); i++) {
            const v = levels[g.start + i];
            const q = Math.round(v * 20);
            if (leds[i].on !== q) {
              leds[i].on = q;
              leds[i].dot.style.setProperty('--b', (q / 20).toFixed(2));
              leds[i].dot.classList.toggle('lit', q > 0);
            }
            if (aria) leds[i].wrap.setAttribute('aria-label', `LEDR${i} ${v > 0.5 ? 'aceso' : v > 0.05 ? 'piscando' : 'apagado'}`);
          }
        } else if (/^HEX\d$/.test(g.name)) {
          const d = +g.name[3], h = hex[d];
          let pat = 0;
          for (let s = 0; s < 7; s++) {
            const on = s < g.width ? 1 - levels[g.start + s] : 0; // ativo em 0
            const q = Math.round(on * 20) / 20;
            const seg = h.segs[s];
            if (seg._q !== q) { seg._q = q; seg.style.setProperty('--b', q.toFixed(2)); seg.classList.toggle('lit', q > 0); }
            if (on > 0.5) pat |= 1 << s;
          }
          if (aria) {
            const label = `HEX${d}: ${CHARS[pat] !== undefined ? CHARS[pat] : 'segmentos ' + ['a', 'b', 'c', 'd', 'e', 'f', 'g'].filter((_, s) => pat & (1 << s)).join('')}`;
            if (label !== h.label) { h.label = label; h.wrap.setAttribute('aria-label', label); }
          }
        }
      }
    }

    function releaseAll() { for (let i = 0; i < 4; i++) if (!(state.latch & (1 << i))) setKey(i, false); }

    return {
      configure, update, inputValues, toggleSw, setKey, releaseAll,
      keyShortcut: k => KEY_SHORTCUTS.indexOf(k.toLowerCase()),
      setSwitches(v) { state.sw = v & 0x3FF; renderSw(); },
      // modo embutido: define SW e KEY (KEY ativo em 0, como na placa). Botões apertados por
      // aqui ficam travados, para não soltarem quando a página perde o foco.
      setInputs({ SW, KEY } = {}, send = true) {
        if (SW !== undefined) { state.sw = SW & 0x3FF; renderSw(); if (send) this.sendInput('SW'); }
        if (KEY !== undefined) {
          const pressed = ~KEY & 0xF;
          state.keyPressed = pressed; state.latch = pressed;
          for (let i = 0; i < 4; i++) {
            const down = !!(pressed & (1 << i));
            keys[i].btn.setAttribute('aria-pressed', String(down));
            keys[i].btn.classList.toggle('down', down);
            keys[i].btn.classList.toggle('latched', down);
          }
          if (send) this.sendInput('KEY');
        }
        return inputValues();
      },
      sendInput: name => send(name),
    };
  }

  window.DE0Board = { createBoard };
})();
