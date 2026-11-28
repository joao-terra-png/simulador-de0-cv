/* Interface principal: liga projeto, síntese (Yosys), simulação e placa. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const Core = DE0SimCore();
  const Asm = DE0RvAsm();
  const fmt = (n, d) => n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });

  const st = {
    project: null, synth: null, sim: null, synthId: 0, synthBusy: false, synthAgain: false,
    loaded: false, running: false, hasClock: false, wantRun: true, stopWatch: null, lastTexts: null, top: null,
  };

  const monitor = DE0Monitor.createMonitor($('monitor-host'));
  const signals = DE0Signals.createSignals($('signals-host'), msg => { if (st.sim && st.loaded) st.sim.postMessage(msg); });
  const board = DE0Board.createBoard($('placa'), {
    onInput: (name, value) => { if (st.sim && st.loaded) st.sim.postMessage({ type: 'input', name, value }); },
  });

  // ---------------- status e mensagens ----------------
  function status(text, kind) {
    const s = $('status');
    s.textContent = text;
    s.dataset.kind = kind || '';
  }
  function clearMessages() { $('messages').innerHTML = ''; }
  function addMessage(level, title, body, extra) {
    const box = document.createElement('div');
    box.className = 'msg ' + level;
    const h = document.createElement('div');
    h.className = 'msg-title';
    h.textContent = title;
    box.appendChild(h);
    if (body) { const p = document.createElement('div'); p.className = 'msg-body'; p.textContent = body; box.appendChild(p); }
    if (extra && extra.code) {
      const pre = document.createElement('pre'); pre.className = 'msg-code'; pre.textContent = extra.code; box.appendChild(pre);
    }
    if (extra && extra.hint) { const p = document.createElement('div'); p.className = 'msg-hint'; p.textContent = '💡 ' + extra.hint; box.appendChild(p); }
    $('messages').appendChild(box);
    return box;
  }
  function showYosysItems(items, max) {
    let n = 0;
    for (const e of items) {
      if (n++ >= max) { addMessage('info', `… e mais ${items.length - max} mensagem(ns).`); break; }
      const where = e.file ? `${e.file}:${e.line}` : 'Yosys';
      addMessage(e.level, `${e.level === 'error' ? 'Erro' : 'Aviso'} em ${where}`, e.msg, { code: e.src != null ? `${e.line} | ${e.src.trim()}` : null, hint: e.hint });
    }
  }

  // ---------------- workers ----------------
  function ensureWorkers() {
    if (!st.synth) {
      st.synth = DE0Workers.createSynth();
      st.synth.onmessage = onSynthMessage;
      st.synth.onerror = e => { st.synthBusy = false; status('Erro ao iniciar o worker de síntese: ' + (e.message || 'desconhecido'), 'error'); };
    }
    if (!st.sim) {
      st.sim = DE0Workers.createSim();
      st.sim.onmessage = onSimMessage;
      st.sim.onerror = e => status('Erro no worker de simulação: ' + (e.message || 'desconhecido'), 'error');
    }
  }

  // ---------------- projeto ----------------
  function setProject(p) {
    if (st.stopWatch) { st.stopWatch(); st.stopWatch = null; }
    st.project = p;
    fillTop();
    fillPrograms();
    renderFiles();
    $('btn-synth').disabled = false;
    $('proj-name').textContent = p.name ? `Pasta: ${p.name}` : '';
    if (p.canWatch) {
      $('watch-info').textContent = 'Observando a pasta: ao salvar um arquivo, a síntese roda de novo sozinha.';
      st.stopWatch = p.watch((changed, err) => {
        if (err) { $('watch-info').textContent = 'Parei de observar a pasta (permissão perdida?). Abra a pasta de novo.'; if (st.stopWatch) st.stopWatch(); return; }
        fillTop(); fillPrograms(); renderFiles();
        status(`Arquivo alterado: ${changed.slice(0, 3).join(', ')}${changed.length > 3 ? '…' : ''}. Sintetizando de novo…`);
        synthesize();
      });
    } else if (p.source === 'example') {
      $('watch-info').textContent = 'Exemplo embutido. Para usar seus arquivos, abra a pasta do lab.';
    } else {
      $('watch-info').textContent = 'Para ressintetizar automaticamente ao salvar, use o botão "Abrir pasta do lab" no Chrome ou Edge. Aqui, reabra a pasta depois de editar.';
    }
    synthesize();
  }

  function fillTop() {
    const p = st.project, sel = $('sel-top');
    const keep = st.top && p.candidates.includes(st.top) ? st.top : p.topDefault;
    sel.innerHTML = '';
    for (const name of p.candidates) {
      const o = document.createElement('option');
      o.value = o.textContent = name;
      sel.appendChild(o);
    }
    if (!p.candidates.length) { const o = document.createElement('option'); o.textContent = '(nenhum módulo)'; o.value = ''; sel.appendChild(o); }
    sel.value = keep || '';
    st.top = sel.value;
  }

  function fillPrograms() {
    const p = st.project, sel = $('sel-prog');
    const asms = p.asmFiles;
    const keep = sel.value;
    sel.innerHTML = '';
    const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); };
    add('auto', 'Automático (riscv.asm → riscv.hex)');
    for (const a of asms) add(a, a);
    sel.value = asms.includes(keep) ? keep : 'auto';
    $('prog-field').hidden = asms.length === 0;
  }

  function showProgram(prog) {
    if (!prog) return;
    const box = addMessage(prog.level === 'error' ? 'error' : prog.level === 'warning' ? 'warning' : prog.level === 'ok' ? 'ok' : 'info', 'Programa', prog.note);
    for (const e of (prog.errors || []).slice(0, 10)) {
      const lines = (st.project.files.get(prog.asm) || { text: '' }).text.split(/\r?\n/);
      addMessage('error', e.line ? `Erro em ${prog.asm}:${e.line}` : `Erro em ${prog.asm}`, e.msg, { code: e.line ? `${e.line} | ${(lines[e.line - 1] || '').trim()}` : null });
    }
    if (prog.hex) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([prog.hex], { type: 'text/plain' }));
      a.download = prog.target.replace(/^.*\//, '');
      a.textContent = `Baixar o ${a.download} gerado`;
      a.className = 'msg-link';
      box.appendChild(a);
    }
  }

  function renderFiles() {
    const p = st.project, ul = $('file-list');
    ul.innerHTML = '';
    const srcSet = new Set(p.sources);
    const paths = Array.from(p.files.keys()).sort();
    $('file-count').textContent = String(paths.length);
    for (const path of paths) {
      const li = document.createElement('li');
      let tag = '';
      if (p.testbenchFiles.has(path)) tag = 'ignorado (testbench)';
      else if (/\.s?v$/i.test(path)) tag = srcSet.has(path) ? 'fonte' : 'fora do .qsf';
      else if (/\.(hex|mem|mif|txt|dat|coe)$/i.test(path)) tag = 'dados';
      li.innerHTML = '';
      const c = document.createElement('code'); c.textContent = path; li.appendChild(c);
      if (tag) { const s = document.createElement('span'); s.className = 'tag'; s.textContent = tag; li.appendChild(s); }
      ul.appendChild(li);
    }
    $('qsf-info').textContent = p.usingQsfList ? `Usando a lista de arquivos de ${p.qsf.path}.` : '';
  }

  // ---------------- síntese ----------------
  function defines() {
    const d = [];
    if ($('chk-sim').checked) d.push('SIM');
    for (const t of $('in-defs').value.split(/[\s,;]+/)) if (/^[A-Za-z_]\w*(=\S*)?$/.test(t)) d.push(t);
    return d;
  }

  function synthesize() {
    const p = st.project;
    if (!p) return;
    if (st.synthBusy) { st.synthAgain = true; return; }
    const top = $('sel-top').value;
    clearMessages();
    if (!top) { addMessage('error', 'Nenhum módulo encontrado', 'A pasta não tem arquivos .sv/.v com módulos (fora o testbench).'); status('Nada para sintetizar.', 'error'); return; }
    if (!p.sources.length) { addMessage('error', 'Nenhum arquivo fonte', 'Só encontrei testbenches.'); return; }
    let prog = null;
    try { prog = p.prepareProgram($('sel-prog').value, Asm); }
    catch (e) { prog = { level: 'error', note: 'Erro interno no montador: ' + e.message, errors: [] }; }
    showProgram(prog);
    st.program = prog;
    if (prog && prog.level === 'error' && !(prog.target && p.files.has(prog.target))) { status('Erro ao montar o programa. Veja as mensagens.', 'error'); return; }
    ensureWorkers();
    const ignored = [];
    const plan = p.buildSynth(prog, (path, text) => {
      if (!/\.(svh|vh)$/i.test(path) && !p.sources.includes(path)) return text; // só fontes usadas (não o testbench)
      const r = Core.prepareSource(text);
      for (const x of r.removed) ignored.push(`${x.task} (${path}:${x.line})`);
      return r.text;
    });
    for (const w of p.instanceIssues()) {
      const lines = p.files.get(w.file).text.split(/\r?\n/);
      addMessage('warning', `Aviso em ${w.file}:${w.line}`,
        w.given < w.expected
          ? `A instância "${w.instance}" conecta ${w.given} sinais por posição, mas o módulo ${w.module} tem ${w.expected} portas: ${w.missing.join(', ')} ficaram desconectadas.`
          : `A instância "${w.instance}" conecta ${w.given} sinais por posição, mas o módulo ${w.module} só tem ${w.expected} portas.`,
        { code: `${w.line} | ${(lines[w.line - 1] || '').trim()}`, hint: 'O Yosys (e este simulador) aceitam e deixam essas portas desconectadas; o iverilog recusa ("Wrong number of ports"). Para deixar explícito, use conexões por nome (.porta(sinal)) ou acrescente vírgulas para as portas sem uso.' });
    }
    if (ignored.length) addMessage('info', 'Chamadas só de simulação ignoradas', `${ignored.slice(0, 8).join(', ')}${ignored.length > 8 ? '…' : ''}. O Quartus também as ignora na síntese; aqui elas não têm efeito.`);
    const script = Core.yosysScript({ files: plan.sources, top, defines: defines(), includeDirs: plan.includeDirs });
    st.top = top;
    st.synthBusy = true;
    st.lastTexts = p.texts();
    if (prog && prog.hex) st.lastTexts[prog.target] = prog.hex;
    st.synthId++;
    st.synthStart = performance.now();
    $('btn-synth').disabled = true;
    status(`Sintetizando "${top}" com o Yosys…`, 'busy');
    st.synth.postMessage({ id: st.synthId, tree: plan.tree, script });
  }

  function onSynthMessage(ev) {
    const m = ev.data;
    if (m.id !== st.synthId) return;
    if (m.kind === 'status') { status(m.text, 'busy'); return; }
    if (m.kind === 'progress') {
      status(`Baixando o Yosys (só na primeira vez): ${Math.floor(100 * m.done / m.total)}% de ${fmt(m.total / 1e6, 0)} MB…`, 'busy');
      return;
    }
    st.synthBusy = false;
    $('btn-synth').disabled = false;
    const items = DE0Errors.parseYosysLog(m.log, st.lastTexts);
    if (m.kind === 'error') {
      const errs = items.filter(e => e.level === 'error');
      if (!errs.length) addMessage('error', 'A síntese falhou', m.message);
      showYosysItems(errs, 10);
      const warns = items.filter(e => e.level === 'warning');
      if (warns.length) showYosysItems(warns, 5);
      status('Erro na síntese. Veja as mensagens.', 'error');
      if (st.synthAgain) { st.synthAgain = false; synthesize(); }
      return;
    }
    st.synthMs = performance.now() - st.synthStart;
    st.synthWarnings = items.filter(e => e.level === 'warning');
    status('Montando o simulador…', 'busy');
    st.loaded = false;
    st.sim.postMessage({ type: 'load', json: m.json, top: st.top, inputs: board.inputValues() });
    if (st.synthAgain) { st.synthAgain = false; synthesize(); }
  }

  // ---------------- simulação ----------------
  function onSimMessage(ev) {
    const m = ev.data;
    if (m.type === 'frame') {
      board.update(m.levels, m.running);
      st.running = m.running;
      renderSpeed(m);
      return;
    }
    if (m.type === 'vga') {
      if (m.pixels) monitor.draw(m.pixels);
      monitor.setInfo(m.info);
      return;
    }
    if (m.type === 'watch') { signals.update(m); return; }
    if (m.type === 'note') { addMessage('info', 'Monitor VGA', m.text); return; }
    if (m.type === 'loaded') {
      st.loaded = true;
      st.vga = m.vga;
      monitor.configure(m.vga);
      $('btn-step-frame').hidden = !m.vga;
      st.hasClock = m.hasClock;
      st.ports = m.ports;
      board.configure(m.ports, m.groups);
      signals.configure(m.signals, m.memories, `de0cv.watch.${st.project ? st.project.name : ''}.${st.top}`);
      const s = m.stats;
      const doms = s.domains.map(d => `${d.clock} (${d.edge})`).join(', ') || 'nenhum';
      addMessage('ok', `Pronto: "${st.top}" sintetizado em ${fmt(st.synthMs / 1000, 1)} s`,
        `${fmt(s.cells, 0)} células, ${fmt(s.ffs, 0)} registradores, ${s.mems} memória(s). Domínios de clock: ${doms}.`);
      const missing = ['CLOCK_50', 'KEY', 'SW', 'LEDR', 'HEX0'].filter(n => !m.ports[n]);
      if (!m.hasClock) addMessage('info', 'Sem CLOCK_50', 'O módulo top não tem a porta CLOCK_50: só a lógica combinacional é avaliada (as saídas mudam quando você mexe nas chaves).');
      else if (missing.length === 4) addMessage('info', 'Poucas portas da placa', 'Só o CLOCK_50 foi reconhecido. As portas são ligadas pelo nome, como no DE0_CV.qsf (KEY, SW, LEDR, HEX0..HEX5, VGA_*).');
      if (m.vga) addMessage('info', 'Monitor VGA ligado', m.vga.pclk
        ? `Amostrando R/G/B a cada subida de ${m.vga.pclk} (clock de pixel).`
        : 'Nenhum sinal de clock de pixel (VGA_CLK, vga_clk, clk25…) encontrado: amostrando R/G/B a 25 MHz (a cada 2 ciclos do CLOCK_50).');
      else if (m.ports.VGA_R || m.ports.VGA_HS) addMessage('info', 'Monitor VGA desligado', 'Para o monitor aparecer, o top precisa das saídas VGA_HS e VGA_VS (além de VGA_R/G/B).');
      for (const w of m.warnings) addMessage('warning', 'Aviso do simulador', w);
      const noisy = /Replacing memory|is used but has no driver|Resizing cell port/;
      const ws = st.synthWarnings.filter(w => !noisy.test(w.msg));
      if (ws.length) showYosysItems(ws, 8);
      setControls(true);
      st.sim.postMessage({ type: 'limit', on: $('sel-limit').value === '1' });
      if (st.wantRun && m.hasClock) run(); else status(m.hasClock ? 'Pausado.' : 'Pronto (sem clock).', '');
      return;
    }
    if (m.type === 'error') {
      st.loaded = false;
      setControls(false);
      addMessage('error', 'O simulador não conseguiu montar o circuito', m.message, { hint: DE0Errors.simHint(m.message, m.unsupported) });
      status('Erro ao montar o simulador.', 'error');
    }
  }

  function renderSpeed(m) {
    const el = $('speed');
    const cyc = `${fmt(m.cycles, 0)} ciclos`;
    if (!st.hasClock) { el.textContent = 'sem CLOCK_50'; return; }
    if (m.running && m.mhz > 0) {
      const pct = m.mhz / 50 * 100;
      const lim = $('sel-limit').value === '1' && pct > 97 ? ' (limitado)' : '';
      el.textContent = `${fmt(m.mhz, m.mhz < 10 ? 2 : 1)} MHz = ${fmt(Math.min(pct, lim ? 100 : pct), pct < 1 ? 2 : 1)}% do tempo real${lim} · ${cyc}`;
    } else el.textContent = (m.running ? 'medindo… · ' : 'pausado · ') + cyc;
    $('btn-run').textContent = m.running ? '⏸ Pausar' : '▶ Rodar';
    $('btn-run').setAttribute('aria-pressed', String(!!m.running));
    if (m.running) status(`Rodando "${st.top}".`, 'ok');
  }

  function setControls(on) {
    for (const id of ['btn-run', 'btn-step', 'btn-step-k', 'btn-step-frame', 'btn-reset']) $(id).disabled = !on;
  }
  function run() { if (st.sim && st.loaded) { st.wantRun = true; st.sim.postMessage({ type: 'run' }); } }
  function pause() { if (st.sim && st.loaded) { st.wantRun = false; st.sim.postMessage({ type: 'pause' }); status('Pausado.', ''); } }
  function stepFrame() {
    if (!st.sim || !st.loaded || !st.vga) return;
    st.wantRun = false;
    st.sim.postMessage({ type: 'stepFrame' });
    status('Pausado (avançou 1 quadro VGA).', '');
  }
  function toggleRun() { if (st.running) pause(); else run(); }
  function step(n) { if (st.sim && st.loaded) { st.wantRun = false; st.sim.postMessage({ type: 'step', cycles: n }); status(`Pausado (passo de ${fmt(n, 0)} ciclo${n > 1 ? 's' : ''}).`, ''); } }

  // ---------------- eventos ----------------
  $('btn-open-dir').addEventListener('click', async () => {
    if (window.showDirectoryPicker) {
      try { setProject(await DE0Project.fromDirectoryHandle(await window.showDirectoryPicker({ mode: 'read', id: 'de0cv-lab' }))); }
      catch (e) { if (e.name !== 'AbortError') { status('Não foi possível abrir a pasta: ' + e.message, 'error'); } }
    } else $('in-dir').click();
  });
  $('in-dir').addEventListener('change', async e => { if (e.target.files.length) setProject(await DE0Project.fromFileList(e.target.files)); e.target.value = ''; });
  $('in-files').addEventListener('change', async e => { if (e.target.files.length) setProject(await DE0Project.fromFileList(e.target.files)); e.target.value = ''; });
  $('btn-example').addEventListener('click', () => setProject(DE0Project.fromExample($('sel-example').value)));
  $('btn-synth').addEventListener('click', synthesize);
  $('sel-top').addEventListener('change', () => { st.top = $('sel-top').value; synthesize(); });
  $('sel-prog').addEventListener('change', () => { if (st.project) synthesize(); });
  $('chk-sim').addEventListener('change', () => { saveSettings(); if (st.project) synthesize(); });
  $('in-defs').addEventListener('change', () => { saveSettings(); if (st.project) synthesize(); });
  $('btn-run').addEventListener('click', toggleRun);
  $('sel-limit').addEventListener('change', () => { if (st.sim) st.sim.postMessage({ type: 'limit', on: $('sel-limit').value === '1' }); });
  $('btn-step').addEventListener('click', () => step(1));
  $('btn-step-frame').addEventListener('click', stepFrame);
  $('btn-step-k').addEventListener('click', () => step(+$('sel-step').value));
  $('btn-reset').addEventListener('click', () => { if (st.sim && st.loaded) { st.sim.postMessage({ type: 'reset' }); status('Estado inicial restaurado (como ao gravar a FPGA).', ''); } });

  // arrastar e soltar (na página toda)
  const drop = $('drop');
  let dragDepth = 0;
  document.addEventListener('dragenter', e => { if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) { dragDepth++; document.body.classList.add('dragging'); } });
  document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
  document.addEventListener('dragover', e => { e.preventDefault(); });
  document.addEventListener('drop', async e => {
    e.preventDefault();
    dragDepth = 0; document.body.classList.remove('dragging');
    if (!e.dataTransfer) return;
    try { setProject(await DE0Project.fromDataTransfer(e.dataTransfer)); }
    catch (err) { status('Não foi possível ler os arquivos soltos: ' + err.message, 'error'); }
  });
  drop.addEventListener('click', () => $('btn-open-dir').click());
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('btn-open-dir').click(); } });

  // atalhos de teclado
  const typing = t => t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    if (/^[0-9]$/.test(e.key) && !e.repeat) { board.toggleSw(+e.key); e.preventDefault(); return; }
    const k = board.keyShortcut(e.key);
    if (k >= 0) { if (!e.repeat) board.setKey(k, true); e.preventDefault(); return; }
    if (e.key === ' ' && !(e.target && e.target.tagName === 'BUTTON')) { toggleRun(); e.preventDefault(); return; }
    if (e.key === '.') { step(1); e.preventDefault(); return; }
    if ((e.key === 'f' || e.key === 'F') && st.vga) { stepFrame(); e.preventDefault(); }
  });
  document.addEventListener('keyup', e => {
    const k = board.keyShortcut(e.key);
    if (k >= 0) board.setKey(k, false);
  });
  window.addEventListener('blur', () => board.releaseAll());

  // preferências
  function saveSettings() {
    try { localStorage.setItem('de0cv.settings', JSON.stringify({ sim: $('chk-sim').checked, defs: $('in-defs').value })); } catch (_) { /* privado */ }
  }
  try {
    const s = JSON.parse(localStorage.getItem('de0cv.settings') || 'null');
    if (s) { $('chk-sim').checked = s.sim !== false; $('in-defs').value = s.defs || ''; }
  } catch (_) { /* ignora */ }

  if (location.protocol === 'file:') $('env-info').textContent = 'Aberto como arquivo local (file://). Tudo funciona, mas a primeira síntese precisa de internet para baixar o Yosys.';
  if (!window.showDirectoryPicker) $('btn-open-dir').title = 'Seu navegador não permite observar a pasta; use Chrome ou Edge para ressíntese automática.';

  // Carrega arquivos de um objeto {caminho: texto} (usado nos testes automáticos da interface)
  function loadFiles(files, name) {
    const entries = Object.entries(files).map(([path, text]) => ({ path, text, lastModified: 0, size: text.length }));
    setProject(new DE0Project.Project(name || 'teste', entries, { source: 'example' }));
  }
  async function openHandle(h) { setProject(await DE0Project.fromDirectoryHandle(h)); }
  window.DE0App = { st, board, monitor, signals, synthesize, run, pause, step, loadFiles, openHandle }; // para depuração e testes
})();
