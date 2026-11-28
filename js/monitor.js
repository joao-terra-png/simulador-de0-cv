/* Monitor VGA: desenha a imagem 640x480 recebida do worker e mostra o estado do sinal. */
(function () {
  'use strict';
  const fmt = (n, d) => n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });

  function createMonitor(host) {
    host.innerHTML = '';
    const fig = document.createElement('figure');
    fig.className = 'monitor';
    fig.hidden = true;
    host.hidden = true;
    fig.innerHTML = `
      <div class="monitor-bezel">
        <div class="screen">
          <canvas width="640" height="480" role="img" aria-label="Imagem do monitor VGA"></canvas>
          <div class="overlay" aria-hidden="true"><span>Sem sinal</span></div>
        </div>
        <div class="monitor-brand" aria-hidden="true"><span class="power"></span>VGA</div>
      </div>
      <figcaption class="monitor-info" aria-live="off"></figcaption>`;
    host.appendChild(fig);
    const canvas = fig.querySelector('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    const overlay = fig.querySelector('.overlay');
    const overlayText = overlay.querySelector('span');
    const cap = fig.querySelector('figcaption');
    const power = fig.querySelector('.power');
    const img = ctx.createImageData(640, 480);
    let shown = 0, lastFrames = 0, lastT = 0, fpsReal = 0, lastCap = 0, lastInfo = null;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 640, 480);

    function configure(vga) {
      fig.hidden = !vga;
      host.hidden = !vga;
      lastInfo = null; lastFrames = 0; fpsReal = 0;
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 640, 480);
      setInfo({ signal: false, waiting: true, frames: 0 }, true);
    }

    function draw(pixels) {
      img.data.set(pixels);
      ctx.putImageData(img, 0, 0);
      shown++;
    }

    function setInfo(i, force) {
      if (!i) return;
      lastInfo = i;
      const now = performance.now();
      if (lastT && now - lastT > 900) { fpsReal = (i.frames - lastFrames) * 1000 / (now - lastT); lastT = now; lastFrames = i.frames; }
      if (!lastT) { lastT = now; lastFrames = i.frames; }
      const noSig = !i.signal;
      overlay.hidden = !noSig;
      overlayText.textContent = i.waiting ? 'Sincronizando…' : 'Sem sinal';
      power.classList.toggle('on', !!i.signal);
      if (!force && now - lastCap < 400) return;
      lastCap = now;
      let t;
      if (i.signal) {
        const modo = i.exact ? '640x480' : i.standard ? `640x480 (total ${i.hTotal}x${i.vTotal}; o padrão é 800x525)` : `modo diferente do padrão: total ${i.hTotal}x${i.vTotal} (esperado 800x525)`;
        t = `${modo} · ${fmt(i.hz, 1)} Hz no tempo simulado · HS ${i.hsPol}, VS ${i.vsPol}` +
          ` · ${fmt(Math.max(0, fpsReal), fpsReal < 10 ? 1 : 0)} quadro(s)/s na tela · amostragem ${i.pclk ? 'na subida de ' + i.pclk : 'a 25 MHz'}`;
        if (!i.standard) t += '. A imagem pode aparecer deslocada ou cortada, como num monitor real.';
      } else if (i.waiting) {
        t = 'Sincronizando: recebendo HS, esperando o pulso de VS. Com a simulação lenta, um quadro pode levar alguns segundos.';
      } else {
        t = 'Sem sinal: nenhum pulso de sincronismo em VGA_HS/VGA_VS.';
      }
      cap.textContent = t;
      canvas.setAttribute('aria-label', 'Imagem do monitor VGA. ' + t);
    }

    return { configure, draw, setInfo, canvas, get info() { return lastInfo; } };
  }

  window.DE0Monitor = { createMonitor };
})();
