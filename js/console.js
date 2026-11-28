/* Console do $display/$write: mostra as linhas impressas pelo design, com o ciclo. */
(function () {
  'use strict';
  const MAX = 1000;
  const esc = s => s.replace(/[&<>]/g, c => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));

  function createConsole() {
    const $ = id => document.getElementById(id);
    const box = $('console'), out = $('console-out'), count = $('console-count');
    let lines = [];      // [{cycle, text}] — linhas completas
    let open = null;     // linha em andamento ($write sem quebra)
    let total = 0, dropped = 0, raf = 0;

    function render() {
      raf = 0;
      const cyc = $('console-cycle').checked;
      const all = open ? lines.concat([open]) : lines;
      const html = all.map(l => (cyc ? `<span class="cy">[ciclo ${l.cycle.toLocaleString('pt-BR')}]</span> ` : '') + esc(l.text)).join('\n');
      const stick = out.scrollTop + out.clientHeight >= out.scrollHeight - 8;
      out.innerHTML = html + (dropped ? `\n<span class="warn">… ${dropped.toLocaleString('pt-BR')} impressão(ões) descartada(s): o design imprime rápido demais.</span>` : '');
      if (stick) out.scrollTop = out.scrollHeight;
      count.textContent = total ? `${total.toLocaleString('pt-BR')} linha(s)` : '';
    }
    // setTimeout em vez de requestAnimationFrame: funciona mesmo com a aba em segundo plano
    const schedule = () => { if (!raf) raf = setTimeout(render, 50); };

    function configure(n) {
      box.hidden = !n;
      lines = []; open = null; total = 0; dropped = 0;
      out.textContent = '';
      count.textContent = '';
    }
    function add(items, drop) {
      dropped += drop || 0;
      for (const it of items) {
        const parts = it.text.split('\n');
        parts.forEach((p, i) => {
          if (i === parts.length - 1 && p === '') return; // terminou com \n: a próxima linha começa na próxima impressão
          if (!open) open = { cycle: it.cycle, text: '' };
          open.text += p;
          if (i < parts.length - 1) { lines.push(open); total++; open = null; }
        });
      }
      if (lines.length > MAX) lines = lines.slice(-MAX);
      if (items.length && !box.open) box.open = true;
      schedule();
    }
    $('console-clear').addEventListener('click', () => { lines = []; open = null; dropped = 0; total = 0; render(); });
    $('console-cycle').addEventListener('change', render);
    return { configure, add, get text() { return lines.map(l => l.text).join('\n'); } };
  }

  window.DE0Console = { createConsole };
})();
