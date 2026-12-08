/*
 * Aba "Código": lista de arquivos do projeto, abas dos arquivos abertos e o editor.
 * Criar, enviar, renomear, excluir, baixar (arquivo ou .zip) e salvar.
 */
(function () {
  'use strict';

  function template(path) {
    const base = path.replace(/^.*\//, '').replace(/\.[^.]+$/, '').replace(/\W/g, '_') || 'novo';
    if (/\.(sv|v)$/i.test(path)) return `module ${/^\d/.test(base) ? 'm_' + base : base} (\n  input  logic       clk,\n  input  logic       reset,\n  output logic [7:0] q\n);\n\n  always_ff @(posedge clk) begin\n    if (reset) q <= '0;\n    else       q <= q + 1'b1;\n  end\n\nendmodule\n`;
    if (/\.(asm|s)$/i.test(path)) return '.text\n.globl _start\n_start:\n\taddi t0, zero, 1\nfim:\n\tj fim\n\n.data\nvalor:\t.word 0\n';
    return '';
  }

  function createFiles(host, opts) {
    host.innerHTML = `
      <div class="code-view">
        <div class="files-side">
          <div class="files-tools" role="toolbar" aria-label="Arquivos">
            <button type="button" class="btn small" data-act="new">+ Novo</button>
            <label class="btn small" for="files-upload">Enviar…</label>
            <input type="file" id="files-upload" class="visually-hidden" multiple>
            <button type="button" class="btn small" data-act="zip" title="Baixar todos os arquivos do projeto em .zip">Baixar .zip</button>
            <button type="button" class="btn small" data-act="share" title="Gera um link com os arquivos do projeto">Compartilhar link</button>
          </div>
          <ul class="files-tree" aria-label="Arquivos do projeto"></ul>
          <p class="files-persist muted small"></p>
        </div>
        <div class="code-main">
          <div class="code-tabs" role="tablist" aria-label="Arquivos abertos"></div>
          <div class="code-bar" role="toolbar" aria-label="Arquivo atual">
            <button type="button" class="btn small primary" data-act="save" disabled title="Ctrl+S">Salvar</button>
            <button type="button" class="btn small" data-act="saveall" disabled>Salvar todos</button>
            <button type="button" class="btn small" data-act="rename" disabled>Renomear</button>
            <button type="button" class="btn small" data-act="delete" disabled>Excluir</button>
            <button type="button" class="btn small" data-act="download" disabled>Baixar</button>
            <span class="code-pos muted small" aria-live="off"></span>
          </div>
          <div class="code-editor"></div>
          <p class="code-empty muted">Escolha um arquivo à esquerda para editar.</p>
          <p class="code-status small" role="status" aria-live="polite"></p>
        </div>
      </div>
      <dialog class="dlg">
        <form method="dialog" class="dlg-form">
          <h3 class="dlg-title"></h3>
          <p class="dlg-text"></p>
          <label class="dlg-label"><span></span><input type="text" spellcheck="false" autocomplete="off"></label>
          <p class="dlg-err small" role="alert"></p>
          <div class="dlg-btns"><button type="submit" value="ok" class="btn primary">OK</button><button type="submit" value="cancel" class="btn" formnovalidate>Cancelar</button></div>
        </form>
      </dialog>`;
    const q = s => host.querySelector(s);
    const tree = q('.files-tree'), tabs = q('.code-tabs'), status = q('.code-status'), pos = q('.code-pos');
    const edHost = q('.code-editor'), empty = q('.code-empty');
    let project = null, current = null, markers = [];
    const buffers = new Map(); // caminho -> { text, conflict }
    const openOrder = [];

    const editor = DE0Editor.createEditor(edHost, {
      onChange(text) { if (current && buffers.has(current)) { buffers.get(current).text = text; refresh(); } },
      onSave: () => save(current),
      onCursor: c => { pos.textContent = `linha ${c.line}, coluna ${c.col}`; },
    });

    // ---------- diálogos ----------
    const dlg = q('.dlg');
    function ask({ title, text, label, value, ok = 'OK', danger = false, validate }) {
      return new Promise(resolve => {
        dlg.querySelector('.dlg-title').textContent = title;
        dlg.querySelector('.dlg-text').textContent = text || '';
        const lab = dlg.querySelector('.dlg-label'), inp = lab.querySelector('input'), err = dlg.querySelector('.dlg-err');
        lab.hidden = label === undefined;
        lab.querySelector('span').textContent = label || '';
        inp.value = value || '';
        err.textContent = '';
        const okb = dlg.querySelector('[value=ok]');
        okb.textContent = ok;
        okb.classList.toggle('danger', danger);
        // responde já no envio do formulário (o evento "close" pode atrasar); Esc/fechar = cancelar
        let done = false;
        const finish = v => { if (done) return; done = true; dlg.removeEventListener('close', onClose); resolve(v); };
        const onClose = () => finish(dlg.returnValue === 'ok' ? (label === undefined ? true : inp.value) : null);
        dlg.querySelector('form').onsubmit = ev => {
          const okPressed = !ev.submitter || ev.submitter.value === 'ok';
          if (okPressed && validate) {
            const m = validate(inp.value);
            if (m) { ev.preventDefault(); err.textContent = m; inp.focus(); return; }
          }
          finish(okPressed ? (label === undefined ? true : inp.value) : null);
        };
        dlg.addEventListener('close', onClose);
        dlg.showModal();
        if (label !== undefined) { inp.focus(); const dot = inp.value.lastIndexOf('.'); inp.setSelectionRange(0, dot > 0 ? dot : inp.value.length); }
      });
    }
    const validName = v => { try { const n = DE0Project.normPath(v); if (project.files.has(n)) return `Já existe ${n}.`; return null; } catch (e) { return 'Nome inválido: ' + e.message + '.'; } };

    // ---------- estado ----------
    const isDirty = p => { const b = buffers.get(p), e = project && project.files.get(p); return !!(b && (!e || b.text !== e.text)); };
    const dirtyList = () => Array.from(buffers.keys()).filter(isDirty);
    function say(text, kind) { status.textContent = text; status.dataset.kind = kind || ''; }

    function setProject(p) {
      project = p;
      buffers.clear(); openOrder.length = 0; current = null;
      say('');
      refresh();
      const first = p && (p.files.has('top.sv') ? 'top.sv' : p.sources[0]);
      if (first) open(first, 0, false);
    }

    function refresh() {
      renderTree(); renderTabs();
      const has = !!(current && project && project.files.has(current) || (current && buffers.has(current)));
      for (const b of host.querySelectorAll('.code-bar button')) b.disabled = !has;
      q('[data-act=save]').disabled = !has || !isDirty(current);
      q('[data-act=saveall]').disabled = dirtyList().length === 0;
      edHost.hidden = !has; empty.hidden = has;
      const pz = q('.files-persist');
      if (!project) pz.textContent = '';
      else if (project.persist === 'disk') pz.textContent = 'Ao salvar, os arquivos são gravados na pasta do seu computador.';
      else pz.textContent = 'Este projeto está só no navegador (guardado neste navegador até você abrir outro). Use "Baixar .zip" para levar os arquivos.';
    }

    const tagOf = p => {
      if (project.testbenchFiles.has(p)) return 'testbench';
      if (/\.s?v$/i.test(p)) return project.sources.includes(p) ? '' : 'fora do .qsf';
      if (/\.(asm|s)$/i.test(p)) return 'programa';
      return '';
    };
    function renderTree() {
      tree.innerHTML = '';
      if (!project) return;
      const paths = Array.from(new Set([...project.files.keys(), ...buffers.keys()])).sort((a, b) => {
        const da = a.includes('/'), db = b.includes('/');
        return da !== db ? (da ? 1 : -1) : a.localeCompare(b);
      });
      let lastDir = null;
      for (const p of paths) {
        const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
        if (dir !== lastDir) {
          lastDir = dir;
          if (dir) { const li = document.createElement('li'); li.className = 'tree-dir'; li.textContent = dir + '/'; tree.appendChild(li); }
        }
        const li = document.createElement('li');
        if (dir) li.className = 'tree-in';
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tree-file' + (p === current ? ' active' : '');
        if (p === current) b.setAttribute('aria-current', 'true');
        const name = document.createElement('span'); name.className = 'tree-name'; name.textContent = p.replace(/^.*\//, '');
        b.appendChild(name);
        const tag = tagOf(p);
        if (tag) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = tag; b.appendChild(t); }
        if (isDirty(p)) { const d = document.createElement('span'); d.className = 'dirty'; d.textContent = '●'; d.title = 'não salvo'; b.appendChild(d); }
        b.setAttribute('aria-label', `${p}${tag ? ', ' + tag : ''}${isDirty(p) ? ', não salvo' : ''}`);
        b.addEventListener('click', () => open(p));
        li.appendChild(b);
        tree.appendChild(li);
      }
    }
    function renderTabs() {
      tabs.innerHTML = '';
      for (const p of openOrder) {
        const t = document.createElement('div');
        t.className = 'code-tab' + (p === current ? ' active' : '');
        const b = document.createElement('button');
        b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(p === current));
        b.textContent = (isDirty(p) ? '● ' : '') + p.replace(/^.*\//, '');
        b.title = p;
        b.addEventListener('click', () => open(p));
        const x = document.createElement('button');
        x.type = 'button'; x.className = 'tab-x'; x.textContent = '×'; x.setAttribute('aria-label', `Fechar ${p}`);
        x.addEventListener('click', () => close(p));
        t.append(b, x);
        tabs.appendChild(t);
      }
    }

    // ---------- abrir / fechar ----------
    function open(path, line, focus) {
      if (!project) return;
      if (!buffers.has(path)) {
        const e = project.files.get(path);
        if (!e) return;
        buffers.set(path, { text: e.text, base: e.text, conflict: false });
      }
      if (!openOrder.includes(path)) openOrder.push(path);
      current = path;
      editor.setDoc(buffers.get(path).text, path);
      applyMarkers();
      refresh();
      if (line) editor.gotoLine(line);
      else if (focus !== false) editor.focus();
      const b = buffers.get(path);
      if (b.conflict) say(`${path} mudou no disco enquanto você editava. Salvar vai sobrescrever a versão do disco.`, 'warning');
    }
    async function close(path) {
      if (isDirty(path)) {
        const ok = await ask({ title: 'Fechar sem salvar?', text: `${path} tem alterações não salvas. Elas serão perdidas.`, ok: 'Fechar sem salvar', danger: true });
        if (!ok) return;
      }
      buffers.delete(path);
      openOrder.splice(openOrder.indexOf(path), 1);
      if (current === path) {
        current = null;
        const next = openOrder[openOrder.length - 1];
        if (next) { open(next, 0, false); return; }
      }
      refresh();
    }

    // ---------- salvar ----------
    async function save(path, silent) {
      if (!path || !buffers.has(path)) return false;
      try {
        await project.writeFile(path, buffers.get(path).text);
        const bb = buffers.get(path);
        bb.conflict = false; bb.base = bb.text;
        refresh();
        if (!silent) {
          say(project.persist === 'disk' ? `${path} salvo na pasta.` : `${path} salvo no navegador.`, 'ok');
          opts.onSaved([path]);
        }
        return true;
      } catch (e) {
        say(`Não foi possível salvar ${path}: ${e.message}`, 'error');
        return false;
      }
    }
    async function saveAll() {
      const list = dirtyList();
      const done = [];
      for (const p of list) if (await save(p, true)) done.push(p);
      if (done.length) { say(`${done.length} arquivo(s) salvo(s).`, 'ok'); opts.onSaved(done); }
    }

    // ---------- ações ----------
    function download(name, data, type) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([data], { type: type || 'text/plain' }));
      a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
    async function act(name) {
      if (!project) return;
      try {
        if (name === 'new') {
          const v = await ask({ title: 'Novo arquivo', label: 'Nome (com pasta, se quiser): ', value: project.files.has('top.sv') ? 'novo.sv' : 'top.sv', ok: 'Criar', validate: validName });
          if (v === null) return;
          const p = DE0Project.normPath(v);
          await project.writeFile(p, template(p));
          open(p);
          say(`${p} criado${project.persist === 'disk' ? ' na pasta' : ''}.`, 'ok');
          opts.onSaved([p]);
        } else if (name === 'zip') {
          download(`${(project.name || 'projeto').replace(/[^\w.-]+/g, '_')}.zip`, project.zip(), 'application/zip');
        } else if (name === 'share') {
          const texts = {};
          for (const [p, e] of project.files) texts[p] = buffers.has(p) ? buffers.get(p).text : e.text;
          DE0Share.showDialog(DE0Share.linkFor(await DE0Share.encode(project.name || 'projeto', texts)));
        } else if (name === 'save') await save(current);
        else if (name === 'saveall') await saveAll();
        else if (name === 'download') download(current.replace(/^.*\//, ''), buffers.get(current).text);
        else if (name === 'rename') {
          const v = await ask({ title: 'Renomear', label: 'Novo nome: ', value: current, ok: 'Renomear', validate: validName });
          if (v === null) return;
          const to = DE0Project.normPath(v), from = current, b = buffers.get(from);
          if (isDirty(from)) await project.writeFile(from, b.text);
          await project.renameFile(from, to);
          buffers.delete(from); buffers.set(to, { text: b.text, base: b.text, conflict: false });
          openOrder[openOrder.indexOf(from)] = to;
          current = null;
          open(to, 0, false);
          say(`${from} agora se chama ${to}.`, 'ok');
          opts.onSaved([from, to]);
        } else if (name === 'delete') {
          const where = project.persist === 'disk' ? ' da pasta do seu computador. Isso não pode ser desfeito' : ' do projeto';
          const ok = await ask({ title: 'Excluir arquivo?', text: `Excluir ${current}${where}.`, ok: 'Excluir', danger: true });
          if (!ok) return;
          const p = current;
          await project.deleteFile(p);
          buffers.delete(p); openOrder.splice(openOrder.indexOf(p), 1);
          current = null;
          if (openOrder.length) open(openOrder[openOrder.length - 1], 0, false); else refresh();
          say(`${p} excluído.`, 'ok');
          opts.onSaved([p]);
        }
      } catch (e) { say(`Erro: ${e.message}`, 'error'); }
    }
    host.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => act(b.dataset.act)));
    q('#files-upload').addEventListener('change', async e => {
      const list = Array.from(e.target.files);
      e.target.value = '';
      const done = [];
      try {
        for (const f of list) {
          const text = await f.text();
          if (/\u0000/.test(text.slice(0, 4096))) { say(`${f.name} parece binário e foi ignorado.`, 'warning'); continue; }
          if (project.files.has(f.name) && !(await ask({ title: 'Substituir?', text: `${f.name} já existe. Substituir pelo arquivo enviado?`, ok: 'Substituir', danger: true }))) continue;
          await project.writeFile(f.name, text);
          if (buffers.has(f.name)) { buffers.set(f.name, { text, base: text, conflict: false }); if (current === f.name) editor.setDoc(text, f.name); }
          done.push(f.name);
        }
      } catch (err) { say(`Erro ao enviar: ${err.message}`, 'error'); }
      if (done.length) { say(`${done.length} arquivo(s) adicionado(s).`, 'ok'); refresh(); opts.onSaved(done); }
    });

    // ---------- marcadores de erro ----------
    function applyMarkers() {
      editor.setMarkers(current ? markers.filter(m => m.file === current) : []);
    }

    return {
      setProject, open, refresh, saveAll,
      setMarkers(list) { markers = list || []; applyMarkers(); },
      get dirtyCount() { return dirtyList().length; },
      // textos ainda não salvos (caminho -> texto), usado pelo modo embutido
      unsaved() { const o = {}; for (const p of dirtyList()) o[p] = buffers.get(p).text; return o; },
      get current() { return current; },
      get editor() { return editor; },
      // arquivos que mudaram fora (pasta observada)
      externalChange(paths) {
        for (const p of paths || []) {
          const b = buffers.get(p), e = project.files.get(p);
          if (!b) continue;
          if (!e) { b.conflict = true; continue; } // apagado fora daqui
          if (b.text === b.base) { // sem edições aqui: recarrega o que está no disco
            b.text = b.base = e.text;
            if (p === current) { const c = editor.cursor(); editor.setDoc(e.text, p); editor.gotoLine(c.line, c.col); }
          } else if (e.text !== b.base) b.conflict = true;
        }
        refresh();
      },
    };
  }

  window.DE0Files = { createFiles, template };
})();
