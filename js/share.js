/*
 * Compartilhar projeto por link: os arquivos vão compactados no próprio endereço
 * (#p=...), sem servidor. Quem abre o link recebe uma cópia no navegador.
 */
(function () {
  'use strict';
  const MAX_TEXT = 400000; // caracteres somados (o link fica grande demais acima disso)

  const b64url = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const unb64url = s => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const out = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i); return out; };
  async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }

  async function encode(name, files) {
    const total = Object.values(files).reduce((s, t) => s + t.length, 0);
    if (total > MAX_TEXT) throw new Error(`o projeto tem ${Math.round(total / 1000)} mil caracteres; o limite para link é ${MAX_TEXT / 1000} mil. Use "Baixar .zip".`);
    const json = new TextEncoder().encode(JSON.stringify({ v: 1, n: name, f: files }));
    const z = typeof CompressionStream !== 'undefined' ? await pipe(json, new CompressionStream('deflate-raw')) : null;
    return z ? 'z' + b64url(z) : 'j' + b64url(json);
  }
  async function decode(data) {
    const kind = data[0], bytes = unb64url(data.slice(1));
    const raw = kind === 'z' ? await pipe(bytes, new DecompressionStream('deflate-raw')) : bytes;
    const o = JSON.parse(new TextDecoder().decode(raw));
    if (!o || typeof o.f !== 'object') throw new Error('link inválido');
    const files = {};
    for (const [p, t] of Object.entries(o.f)) if (typeof t === 'string') files[p] = t;
    return { name: String(o.n || 'projeto-compartilhado').slice(0, 80), files };
  }
  function linkFor(code) { return location.href.split('#')[0] + '#p=' + code; }
  function fromLocation() { const m = location.hash.match(/^#p=([A-Za-z0-9_-]+)$/); return m ? m[1] : null; }

  // diálogo com o link e o botão de copiar
  function showDialog(link) {
    let dlg = document.getElementById('share-dlg');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'share-dlg';
      dlg.className = 'dlg';
      dlg.innerHTML = `<form method="dialog"><h3 class="dlg-title">Compartilhar projeto</h3>
        <p>Quem abrir este link recebe uma cópia dos arquivos (os arquivos vão dentro do próprio link; nada é enviado a um servidor).</p>
        <label class="dlg-label"><span>Link</span><input type="text" readonly class="share-link"></label>
        <p class="share-info small muted"></p>
        <div class="dlg-btns"><button type="button" class="btn primary share-copy">Copiar link</button><button type="submit" class="btn">Fechar</button></div></form>`;
      document.body.appendChild(dlg);
      dlg.querySelector('.share-copy').addEventListener('click', async () => {
        const inp = dlg.querySelector('.share-link');
        try { await navigator.clipboard.writeText(inp.value); dlg.querySelector('.share-info').textContent = 'Link copiado.'; }
        catch (_) { inp.select(); document.execCommand('copy'); dlg.querySelector('.share-info').textContent = 'Link copiado.'; }
      });
    }
    const inp = dlg.querySelector('.share-link');
    inp.value = link;
    dlg.querySelector('.share-info').textContent = `${link.length.toLocaleString('pt-BR')} caracteres.` + (link.length > 8000 ? ' Links longos podem ser cortados por alguns aplicativos de mensagem; se isso acontecer, mande o .zip.' : '');
    dlg.showModal();
    inp.focus(); inp.select();
  }

  window.DE0Share = { encode, decode, linkFor, fromLocation, showDialog };
})();
