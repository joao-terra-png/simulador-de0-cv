/* Guia rápido: aparece na primeira visita (e pelo botão "Guia"). Não bloqueia a página. */
(function () {
  'use strict';
  const KEY = 'de0cv.guia';
  const STEPS = [
    { sel: '.project', title: '1. Abra o seu lab', text: 'Clique em "Abrir pasta do lab" ou arraste a pasta para a página. Sem lab à mão? Abra um exemplo (eles vêm em ordem de dificuldade, com enunciado) ou comece um "Novo projeto".' },
    { sel: '.controls', title: '2. Controle o tempo', text: 'Rode, pause, avance 1 ciclo (ou 1 quadro VGA) e reinicie. Ao lado aparece a velocidade real da simulação.' },
    { sel: '#placa', title: '3. Use a placa', text: 'Clique nas chaves e segure os botões KEY (ativos em 0). Pelo teclado: 0–9 alternam as chaves e Q W E R seguram KEY3…KEY0.' },
    { sel: '#tab-codigo', title: '4. Edite o código', text: 'Na aba Código você edita os arquivos do projeto. Ctrl+S salva e sintetiza de novo; as linhas com erro ficam marcadas.' },
    { sel: '#tab-circuito', title: '5. Veja o circuito', text: 'A aba Circuito desenha o circuito gerado a partir do Verilog, com os fios coloridos pelo valor durante a simulação.' },
    { sel: '#tab-ondas', title: '6. Veja as formas de onda', text: 'A aba Ondas mostra os sinais ciclo a ciclo, como no GTKWave ou no Surfer: zoom, cursor, marcador e pulo entre transições. Ela também abre arquivos .vcd do iverilog.' },
    { sel: '#messages', title: '7. Leia as mensagens', text: 'Erros e avisos da síntese aparecem aqui, com o arquivo, a linha e uma dica. Clique numa mensagem para ir direto à linha no editor.' },
  ];
  let i = 0, box = null, ring = null, lastFocus = null;

  function close(done) {
    if (box) { box.remove(); ring.remove(); box = ring = null; }
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', place);
    if (done) try { localStorage.setItem(KEY, 'visto'); } catch (_) { /* privado */ }
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function onKey(e) {
    if (!box) return;
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(i - 1); }
  }
  function place() {
    const s = STEPS[i], el = document.querySelector(s.sel);
    if (!el || !box) return;
    el.scrollIntoView({ block: 'nearest', behavior: 'instant' in document.documentElement.style ? 'instant' : 'auto' });
    const r = el.getBoundingClientRect(), pad = 6;
    Object.assign(ring.style, { left: (r.left - pad + scrollX) + 'px', top: (r.top - pad + scrollY) + 'px', width: (r.width + 2 * pad) + 'px', height: (r.height + 2 * pad) + 'px' });
    const bw = Math.min(340, innerWidth - 24);
    let x = r.left + scrollX, y = r.bottom + scrollY + 14;
    if (r.bottom + 220 > innerHeight && r.top > 240) y = r.top + scrollY - 14 - box.offsetHeight;
    x = Math.max(12 + scrollX, Math.min(x, scrollX + innerWidth - bw - 12));
    Object.assign(box.style, { left: x + 'px', top: Math.max(scrollY + 8, y) + 'px', width: bw + 'px' });
  }
  function go(n) {
    if (n < 0) return;
    if (n >= STEPS.length) { close(true); return; }
    i = n;
    const s = STEPS[i];
    box.querySelector('.tour-title').textContent = s.title;
    box.querySelector('.tour-text').textContent = s.text;
    box.querySelector('.tour-count').textContent = `${i + 1} de ${STEPS.length}`;
    box.querySelector('[data-t=prev]').disabled = i === 0;
    box.querySelector('[data-t=next]').textContent = i === STEPS.length - 1 ? 'Concluir' : 'Próximo';
    place();
    box.querySelector('[data-t=next]').focus();
  }
  function start() {
    close(false);
    lastFocus = document.activeElement;
    ring = document.createElement('div');
    ring.className = 'tour-ring';
    ring.setAttribute('aria-hidden', 'true');
    box = document.createElement('div');
    box.className = 'tour';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'false');
    box.setAttribute('aria-labelledby', 'tour-title');
    box.innerHTML = `<p class="tour-count small muted"></p><h2 class="tour-title" id="tour-title"></h2><p class="tour-text"></p>
      <div class="tour-btns"><button type="button" class="btn small" data-t="skip">Pular guia</button><span></span>
      <button type="button" class="btn small" data-t="prev">Anterior</button><button type="button" class="btn small primary" data-t="next">Próximo</button></div>`;
    document.body.append(ring, box);
    box.querySelector('[data-t=skip]').addEventListener('click', () => close(true));
    box.querySelector('[data-t=prev]').addEventListener('click', () => go(i - 1));
    box.querySelector('[data-t=next]').addEventListener('click', () => go(i + 1));
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place);
    go(0);
  }
  function seen() { try { return !!localStorage.getItem(KEY); } catch (_) { return true; } }

  window.DE0Tour = { start, close: () => close(true), get open() { return !!box; }, seen };
})();
