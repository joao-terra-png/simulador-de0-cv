/* Interface principal: liga projeto, editor, síntese (Yosys), simulação, placa e circuito. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const Core = DE0SimCore();
  const Asm = DE0RvAsm();
  const fmt = (n, d) => n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const WORKSPACE = 'de0cv.workspace';
  const EMBED = !!(window.DE0Embed && DE0Embed.active);
  // eventos para o modo embutido (js/embed.js); no uso normal ninguém escuta
  const hooks = {};
  function emit(type, data) { for (const fn of hooks[type] || []) { try { fn(data); } catch (e) { console.error(e); } } }
  function on(type, fn) { (hooks[type] = hooks[type] || []).push(fn); return () => { hooks[type] = hooks[type].filter(f => f !== fn); }; }

  const st = {
    project: null, synth: null, sim: null, synthId: 0, synthBusy: false, synthAgain: false,
    loaded: false, running: false, hasClock: false, wantRun: true, stopWatch: null, lastTexts: null, top: null,
    tab: 'placa', loading: new Map(), reqs: new Map(), reqSeq: 0, markers: [], lastPlan: null, okPlanId: 0, schemFor: -1, schemSeq: 0, schemPending: false,
  };

  const monitor = DE0Monitor.createMonitor($('monitor-host'));
  const signals = DE0Signals.createSignals($('signals-host'), msg => { if (st.sim && st.loaded) st.sim.postMessage(msg); }, {
    onRows: () => waves && waves.rowsChanged(),
    onWave: () => waves && waves.liveData(),
  });
  // aba Ondas: a fonte "ao vivo" usa os mesmos sinais do painel Sinais internos
  const waves = DE0Waves.createViewer($('waves-host'), {
    liveSource: {
      id: 'live', title: 'Simulação (gravação)', live: true,
      tree: () => signals.all.filter(s => !s.range).map(s => ({ path: s.name, width: s.width })),
      rows: () => signals.watched.map(w => ({ path: w.name, fmt: w.fmt, width: w.width })),
      add: p => signals.add(p), remove: p => signals.remove(p), move: (i, j) => signals.move(i, j),
      setFmt: (p, f) => signals.setFmt(p, f), trace: () => signals.trace(),
    },
    depths: [1024, 4096, 16384, 65536],
    recording: () => signals.recording(),
    setRecording: (on, d) => signals.setRecording(on, d),
    downloadVcd: () => signals.downloadVcd(),
  });
  const board = DE0Board.createBoard($('placa'), {
    onInput: (name, value) => { if (st.sim && st.loaded) st.sim.postMessage({ type: 'input', name, value }); },
  });
  const files = DE0Files.createFiles($('files-host'), {
    onSaved: paths => { if (!st.project) return; for (const caminho of paths || []) emit('arquivoAlterado', { caminho }); fillTop(); fillPrograms(); renderFiles(); saveWorkspace(); synthesize(); },
  });
  const con = DE0Console.createConsole();
  const cpu = DE0Cpu.createCpu(msg => { if (st.sim && st.loaded) st.sim.postMessage(msg); });
  const schematic = DE0Schematic.createSchematic($('schematic-host'), {
    sendWatch: names => { if (st.sim && st.loaded) st.sim.postMessage({ type: 'schemWatch', names }); },
    sendReplay: msg => { if (st.sim && st.loaded) st.sim.postMessage(Object.assign({ type: 'schemReplay' }, msg)); },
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
    let h;
    if (extra && extra.goto && st.project && st.project.files.has(extra.goto.file)) {
      // título clicável: abre o arquivo na linha do erro
      h = document.createElement('button');
      h.type = 'button';
      h.className = 'msg-title msg-goto';
      h.title = 'Abrir no editor';
      h.addEventListener('click', () => openAt(extra.goto.file, extra.goto.line));
    } else h = document.createElement('div');
    if (!h.className) h.className = 'msg-title';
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
      addMessage(e.level, `${e.level === 'error' ? 'Erro' : 'Aviso'} em ${where}`, e.msg,
        { code: e.src != null ? `${e.line} | ${e.src.trim()}` : null, hint: e.hint, goto: e.file ? { file: e.file, line: e.line } : null });
    }
  }
  function openAt(file, line) {
    showTab('codigo');
    files.open(file, line);
  }

  // ---------------- abas ----------------
  const TABS = ['placa', 'codigo', 'circuito', 'ondas'].filter(t => !EMBED || DE0Embed.paineis.includes(t));
  if (EMBED) {
    for (const t of ['placa', 'codigo', 'circuito', 'ondas']) if (!TABS.includes(t)) { $('tab-' + t).hidden = true; $('view-' + t).hidden = true; }
    if (TABS.length < 2) document.querySelector('.tabs').hidden = true;
    st.tab = TABS[0];
  }
  function showTab(name, focus) {
    st.tab = name;
    for (const t of TABS) {
      const tab = $('tab-' + t), view = $('view-' + t), on = t === name;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      view.hidden = !on;
    }
    if (focus) $('tab-' + name).focus();
    if (name === 'codigo' && st.project && !files.current) { const f = st.project.files.has('top.sv') ? 'top.sv' : st.project.sources[0]; if (f) files.open(f, 0, false); }
    schematic.show(name === 'circuito');
    if (name === 'circuito') requestSchematic();
    waves.show(name === 'ondas');
  }
  TABS.forEach((t, i) => {
    const b = $('tab-' + t);
    b.addEventListener('click', () => showTab(t));
    b.addEventListener('keydown', e => {
      let j = null;
      if (e.key === 'ArrowRight') j = (i + 1) % TABS.length;
      else if (e.key === 'ArrowLeft') j = (i + TABS.length - 1) % TABS.length;
      else if (e.key === 'Home') j = 0; else if (e.key === 'End') j = TABS.length - 1;
      if (j !== null) { e.preventDefault(); showTab(TABS[j], true); }
    });
  });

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
    st.markers = [];
    st.schemFor = -1;
    fillTop();
    fillPrograms();
    renderFiles();
    files.setProject(p);
    $('btn-synth').disabled = false;
    $('proj-name').textContent = p.name ? `Projeto: ${p.name}` : '';
    if (p.canWatch) {
      $('watch-info').textContent = 'Observando a pasta: ao salvar um arquivo (aqui ou no VS Code), a síntese roda de novo sozinha.';
      st.stopWatch = p.watch((changed, err) => {
        if (err) { $('watch-info').textContent = 'Parei de observar a pasta (permissão perdida?). Abra a pasta de novo.'; if (st.stopWatch) st.stopWatch(); return; }
        fillTop(); fillPrograms(); renderFiles();
        files.externalChange(changed);
        status(`Arquivo alterado: ${changed.slice(0, 3).join(', ')}${changed.length > 3 ? '…' : ''}. Sintetizando de novo…`);
        synthesize();
      });
    } else if (p.source === 'example') {
      $('watch-info').textContent = 'Exemplo embutido: edite à vontade na aba Código (as alterações ficam neste navegador).';
    } else if (p.source === 'embed') {
      $('watch-info').textContent = 'Exercício carregado pela plataforma. Ao salvar um arquivo na aba Código, a síntese roda de novo.';
    } else if (p.source === 'workspace') {
      $('watch-info').textContent = 'Projeto guardado neste navegador. Use "Baixar .zip" na aba Código para levar os arquivos.';
    } else {
      $('watch-info').textContent = 'As edições ficam neste navegador. Para gravar direto na pasta e ressintetizar ao salvar no VS Code, use "Abrir pasta do lab" no Chrome ou Edge.';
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
      addMessage('error', e.line ? `Erro em ${prog.asm}:${e.line}` : `Erro em ${prog.asm}`, e.msg,
        { code: e.line ? `${e.line} | ${(lines[e.line - 1] || '').trim()}` : null, goto: e.line ? { file: prog.asm, line: e.line } : null });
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
    const p = st.project;
    $('qsf-info').textContent = p && p.usingQsfList ? `Usando a lista de arquivos de ${p.qsf.path}.` : '';
    files.refresh();
    renderAssignment();
  }
  // Enunciado: LEIAME.md (exemplos) ou README.md (labs) na raiz do projeto
  function renderAssignment() {
    const p = st.project, box = $('enunciado');
    const doc = p && Array.from(p.files.keys()).find(k => /^(leiame|readme).md$/i.test(k));
    box.hidden = !doc;
    if (!doc) return;
    const html = DE0Markdown.render(p.files.get(doc).text);
    const md = box.querySelector('.md');
    if (md.dataset.src !== doc + html.length) { md.innerHTML = html; md.dataset.src = doc + html.length; box.open = p.source === 'example' || p.source === 'embed'; }
  }

  // ---------------- projeto no navegador (sem pasta) ----------------
  function saveWorkspace() {
    const p = st.project;
    if (!p || p.persist !== 'memory') return;
    try {
      localStorage.setItem(WORKSPACE, JSON.stringify({ name: p.name, at: Date.now(), files: p.texts() }));
      if (!EMBED) showRestore();
    } catch (e) { status('Não foi possível guardar o projeto neste navegador (pouco espaço). Baixe o .zip.', 'error'); }
  }
  function readWorkspace() { try { return JSON.parse(localStorage.getItem(WORKSPACE) || 'null'); } catch (_) { return null; } }
  function showRestore() {
    const w = readWorkspace(), b = $('btn-restore');
    const same = w && st.project && st.project.persist === 'memory' && st.project.name === w.name;
    b.hidden = !w || same;
    if (w) b.textContent = `Continuar "${w.name}" (guardado neste navegador em ${new Date(w.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })})`;
  }
  function openWorkspace() {
    const w = readWorkspace();
    if (!w) return;
    const entries = Object.entries(w.files).map(([path, text]) => ({ path, text, lastModified: w.at, size: text.length }));
    setProject(new DE0Project.Project(w.name, entries, { source: 'workspace' }));
  }
  function newProject() {
    const text = `// Projeto novo para a DE0-CV. As portas têm os mesmos nomes do DE0_CV.qsf;
// apague as que não usar. KEY e HEX são ativos em 0.
module top (
  input  logic       CLOCK_50,
  input  logic [3:0] KEY,      // botões
  input  logic [9:0] SW,       // chaves
  output logic [9:0] LEDR,     // LEDs vermelhos
  output logic [6:0] HEX0      // display (segmentos gfedcba)
);
  assign LEDR = SW;                                   // cada chave acende o seu LED
  assign HEX0 = KEY[0] ? 7'b1000000 : 7'b1111001;     // mostra 0, ou 1 com KEY0 apertado
endmodule
`;
    const p = new DE0Project.Project('novo-projeto', [{ path: 'top.sv', text, lastModified: Date.now(), size: text.length }], { source: 'workspace' });
    setProject(p);
    saveWorkspace();
    showTab('codigo');
    files.open('top.sv', 11);
  }

  // ---------------- síntese ----------------
  function defines() {
    const d = [];
    if ($('chk-sim').checked) d.push('SIM');
    for (const t of $('in-defs').value.split(/[\s,;]+/)) if (/^[A-Za-z_]\w*(=\S*)?$/.test(t)) d.push(t);
    return d;
  }

  // erros de síntese no formato do modo embutido
  function synthEvent(estado, project, erros) { emit('sintese', { estado, erros: erros || [], project }); }
  const embedErrors = items => items.filter(e => e.level === 'error').map(e => ({ arquivo: e.file || null, linha: e.line || null, mensagem: e.msg, dica: e.hint || undefined }));
  function synthesize() {
    const p = st.project;
    if (!p) return;
    if (st.synthBusy) { st.synthAgain = true; return; }
    const top = $('sel-top').value;
    clearMessages();
    st.markers = [];
    const early = mensagem => synthEvent('erro', p, [{ arquivo: null, linha: null, mensagem }]);
    if (!top) { early('Nenhum módulo encontrado: o projeto não tem arquivos .sv/.v com módulos.'); addMessage('error', 'Nenhum módulo encontrado', 'O projeto não tem arquivos .sv/.v com módulos (fora o testbench). Crie um na aba Código.'); status('Nada para sintetizar.', 'error'); files.setMarkers([]); return; }
    if (!p.sources.length) { early('Nenhum arquivo fonte: só encontrei testbenches.'); addMessage('error', 'Nenhum arquivo fonte', 'Só encontrei testbenches.'); files.setMarkers([]); return; }
    let prog = null;
    try { prog = p.prepareProgram($('sel-prog').value, Asm); }
    catch (e) { prog = { level: 'error', note: 'Erro interno no montador: ' + e.message, errors: [] }; }
    showProgram(prog);
    st.program = prog;
    if (prog && prog.errors) for (const e of prog.errors) if (e.line) st.markers.push({ file: prog.asm, line: e.line, level: 'error', msg: e.msg });
    if (prog && prog.level === 'error' && !(prog.target && p.files.has(prog.target))) {
      synthEvent('erro', p, (prog.errors && prog.errors.length ? prog.errors : [{ msg: prog.note }]).map(e => ({ arquivo: e.line ? prog.asm : null, linha: e.line || null, mensagem: e.msg }))); status('Erro ao montar o programa. Veja as mensagens.', 'error'); files.setMarkers(st.markers); return; }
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
      const text = w.given < w.expected
        ? `A instância "${w.instance}" conecta ${w.given} sinais por posição, mas o módulo ${w.module} tem ${w.expected} portas: ${w.missing.join(', ')} ficaram desconectadas.`
        : `A instância "${w.instance}" conecta ${w.given} sinais por posição, mas o módulo ${w.module} só tem ${w.expected} portas.`;
      st.markers.push({ file: w.file, line: w.line, level: 'warning', msg: text });
      addMessage('warning', `Aviso em ${w.file}:${w.line}`, text,
        { code: `${w.line} | ${(lines[w.line - 1] || '').trim()}`, goto: { file: w.file, line: w.line }, hint: 'O Yosys (e este simulador) aceitam e deixam essas portas desconectadas; o iverilog recusa ("Wrong number of ports"). Para deixar explícito, use conexões por nome (.porta(sinal)) ou acrescente vírgulas para as portas sem uso.' });
    }
    if (ignored.length) addMessage('info', 'Chamadas só de simulação ignoradas', `${ignored.slice(0, 8).join(', ')}${ignored.length > 8 ? '…' : ''}. O Quartus também as ignora na síntese; aqui elas não têm efeito.`);
    const defs = defines();
    const script = Core.yosysScript({ files: plan.sources, top, defines: defs, includeDirs: plan.includeDirs });
    st.top = top;
    st.synthBusy = true;
    st.lastTexts = p.texts();
    if (prog && prog.hex) st.lastTexts[prog.target] = prog.hex;
    st.synthId++;
    st.pendingPlan = { id: st.synthId, tree: plan.tree, sources: plan.sources, includeDirs: plan.includeDirs, defines: defs, top, project: p };
    st.synthStart = performance.now();
    $('btn-synth').disabled = true;
    status(`Sintetizando "${top}" com o Yosys…`, 'busy');
    st.synth.postMessage({ id: st.synthId, tree: plan.tree, script });
    synthEvent('iniciada', p);
  }

  // esquemático: síntese à parte, sem achatar a hierarquia (só quando a aba Circuito é aberta)
  function requestSchematic() {
    if (!st.lastPlan || st.schemFor === st.lastPlan.id) return;
    if (st.synthBusy) { st.schemPending = true; return; }
    ensureWorkers();
    const pl = st.lastPlan;
    st.synthBusy = true;
    st.schemFor = pl.id;
    st.schemSeq++;
    st.synth.postMessage({ id: -st.schemSeq, tree: pl.tree, script: Core.yosysScript({ files: pl.sources, top: pl.top, defines: pl.defines, includeDirs: pl.includeDirs, schematic: true }) });
  }

  // estimativa de recursos: outra síntese (sob demanda)
  function requestResources() {
    if (!st.lastPlan) return;
    if (st.synthBusy) { st.resPending = true; $('res-status').textContent = 'Aguardando a síntese…'; return; }
    ensureWorkers();
    const pl = st.lastPlan;
    st.synthBusy = true;
    st.resSeq = (st.resSeq || 0) + 1;
    $('res-status').textContent = 'Estimando…';
    $('btn-res').disabled = true;
    st.synth.postMessage({ id: -1e6 - st.resSeq, tree: pl.tree, script: Core.yosysScript({ files: pl.sources, top: pl.top, defines: pl.defines, includeDirs: pl.includeDirs, estimate: true }) });
  }
  // depois de uma síntese auxiliar (esquemático/estimativa), retoma o que ficou na fila
  function resumeQueue() {
    if (st.synthAgain) { st.synthAgain = false; synthesize(); return; }
    if (st.schemPending && st.tab === 'circuito') { st.schemPending = false; requestSchematic(); return; }
    if (st.resPending) { st.resPending = false; requestResources(); }
  }
  function onSynthMessage(ev) {
    const m = ev.data;
    if (m.id <= -1e6) { // resultado da estimativa de recursos
      if (m.kind === 'status' || m.kind === 'progress') return;
      st.synthBusy = false;
      $('btn-res').disabled = false;
      if (m.kind === 'done') {
        try { DE0Resources.render($('res-out'), DE0Resources.estimate(JSON.parse(m.json), m.extra['coarse.stat'], m.extra['fine.stat'], st.lastPlan.top)); $('res-status').textContent = ''; }
        catch (e) { $('res-status').textContent = 'Não foi possível estimar: ' + e.message; }
      } else $('res-status').textContent = 'A estimativa falhou: ' + (m.message || '');
      resumeQueue();
      return;
    }
    if (m.id < 0) { // resultado do esquemático
      if (m.kind === 'status' || m.kind === 'progress') return;
      st.synthBusy = false;
      if (m.id === -st.schemSeq && m.kind === 'done') schematic.setNetlist(JSON.parse(m.json), st.lastPlan.top);
      else if (m.kind === 'error') st.schemFor = -1;
      resumeQueue();
      return;
    }
    if (m.id !== st.synthId) return;
    if (m.kind === 'status') { status(m.text, 'busy'); return; }
    if (m.kind === 'progress') {
      status(`Baixando o Yosys (só na primeira vez): ${Math.floor(100 * m.done / m.total)}% de ${fmt(m.total / 1e6, 0)} MB…`, 'busy');
      return;
    }
    st.synthBusy = false;
    $('btn-synth').disabled = false;
    const items = DE0Errors.parseYosysLog(m.log, st.lastTexts);
    for (const e of items) if (e.file && e.line) st.markers.push({ file: e.file, line: e.line, level: e.level === 'error' ? 'error' : 'warning', msg: e.msg });
    files.setMarkers(st.markers);
    if (m.kind === 'error') {
      const errs = items.filter(e => e.level === 'error');
      if (!errs.length) addMessage('error', 'A síntese falhou', m.message);
      synthEvent('erro', st.pendingPlan.project, errs.length ? embedErrors(items) : [{ arquivo: null, linha: null, mensagem: m.message || 'A síntese falhou.' }]);
      showYosysItems(errs, 10);
      const warns = items.filter(e => e.level === 'warning');
      if (warns.length) showYosysItems(warns, 5);
      status('Erro na síntese. Veja as mensagens (clique para abrir no editor).', 'error');
      if (st.synthAgain) { st.synthAgain = false; synthesize(); }
      return;
    }
    st.lastPlan = st.pendingPlan;
    st.synthMs = performance.now() - st.synthStart;
    st.synthWarnings = items.filter(e => e.level === 'warning');
    status('Montando o simulador…', 'busy');
    st.loaded = false;
    st.loading.set(st.pendingPlan.id, st.pendingPlan);
    st.sim.postMessage({ type: 'load', json: m.json, top: st.top, inputs: board.inputValues(), seq: st.pendingPlan.id });
    if (st.synthAgain) { st.synthAgain = false; synthesize(); }
    else if (st.tab === 'circuito' || st.schemPending) { st.schemPending = false; if (st.tab === 'circuito') requestSchematic(); }
    $('btn-res').disabled = false;
    $('res-out').innerHTML = '';
    if (st.resPending) { st.resPending = false; setTimeout(requestResources, 0); }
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
    if (m.type === 'schem') { schematic.update(m); return; }
    if (m.type === 'schemVals') { schematic.updateReplay(m); return; }
    if (m.type === 'schemReplayError') { schematic.replayFailed(m.message); return; }
    if (m.type === 'schemReplayOk') return;
    if (m.type === 'console') { con.add(m.lines, m.dropped); if (m.lines.length) emit('console', { linhas: m.lines.map(l => ({ ciclo: l.cycle, texto: l.text })) }); return; }
    if (m.type === 'res') {
      const r = st.reqs.get(m.req);
      if (r) { st.reqs.delete(m.req); if (m.ok) r.resolve(m); else r.reject(new Error(m.erro)); }
      return;
    }
    if (m.type === 'watchSet') { cpu.update(m); return; }
    if (m.type === 'note') { addMessage('info', 'Monitor VGA', m.text); return; }
    if (m.type === 'loaded') {
      st.loaded = true;
      st.vga = m.vga;
      monitor.configure(m.vga);
      $('btn-step-frame').hidden = !m.vga;
      st.hasClock = m.hasClock;
      st.ports = m.ports;
      board.configure(m.ports, m.groups);
      con.configure(m.prints);
      cpu.configure(m.signals, m.memories);
      signals.configure(m.signals, m.memories, `de0cv.watch.${st.project ? st.project.name : ''}.${st.top}`);
      schematic.show(st.tab === 'circuito');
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
      const plan = st.loading.get(m.seq);
      st.loading.delete(m.seq);
      synthEvent('concluida', plan && plan.project);
      return;
    }
    if (m.type === 'error') {
      st.loaded = false;
      setControls(false);
      addMessage('error', 'O simulador não conseguiu montar o circuito', m.message, { hint: DE0Errors.simHint(m.message, m.unsupported) });
      status('Erro ao montar o simulador.', 'error');
      const plan = m.seq !== undefined && st.loading.get(m.seq);
      st.loading.delete(m.seq);
      if (plan) synthEvent('erro', plan.project, [{ arquivo: null, linha: null, mensagem: 'O simulador não conseguiu montar o circuito: ' + m.message }]);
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
  // trocar de projeto com arquivos não salvos pede confirmação
  const guard = fn => async (...a) => {
    if (files.dirtyCount && !window.confirm(`Há ${files.dirtyCount} arquivo(s) com alterações não salvas. Abrir outro projeto e descartá-las?`)) return;
    return fn(...a);
  };
  $('btn-open-dir').addEventListener('click', guard(async () => {
    if (window.showDirectoryPicker) {
      try { setProject(await DE0Project.fromDirectoryHandle(await window.showDirectoryPicker({ mode: 'read', id: 'de0cv-lab' }))); }
      catch (e) { if (e.name !== 'AbortError') { status('Não foi possível abrir a pasta: ' + e.message, 'error'); } }
    } else $('in-dir').click();
  }));
  $('in-dir').addEventListener('change', async e => { if (e.target.files.length) setProject(await DE0Project.fromFileList(e.target.files)); e.target.value = ''; });
  $('in-files').addEventListener('change', async e => { if (e.target.files.length) setProject(await DE0Project.fromFileList(e.target.files)); e.target.value = ''; });
  $('btn-example').addEventListener('click', guard(() => setProject(DE0Project.fromExample($('sel-example').value))));
  for (const [key, ex] of Object.entries(window.DE0Examples || {})) {
    const o = document.createElement('option'); o.value = key; o.textContent = ex.title; $('sel-example').appendChild(o);
  }
  $('btn-new').addEventListener('click', guard(newProject));
  $('btn-restore').addEventListener('click', guard(openWorkspace));
  $('btn-synth').addEventListener('click', synthesize);
  $('btn-res').addEventListener('click', requestResources);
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
  window.addEventListener('beforeunload', e => { if (files.dirtyCount) { e.preventDefault(); e.returnValue = ''; } });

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
    if (files.dirtyCount && !window.confirm('Há arquivos com alterações não salvas. Abrir os arquivos soltos e descartá-las?')) return;
    try { setProject(await DE0Project.fromDataTransfer(e.dataTransfer)); }
    catch (err) { status('Não foi possível ler os arquivos soltos: ' + err.message, 'error'); }
  });
  drop.addEventListener('click', () => $('btn-open-dir').click());
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('btn-open-dir').click(); } });

  // atalhos de teclado (não valem na aba Código nem em campos de texto)
  const typing = t => t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || st.tab === 'codigo' || (e.target && e.target.closest && e.target.closest('dialog'))) return;
    if (/^[0-9]$/.test(e.key) && !e.repeat) { board.toggleSw(+e.key); e.preventDefault(); return; }
    const k = board.keyShortcut(e.key);
    if (k >= 0) { if (!e.repeat) board.setKey(k, true); e.preventDefault(); return; }
    if (e.key === ' ' && !(e.target && (e.target.tagName === 'BUTTON' || e.target.getAttribute('role') === 'tab'))) { toggleRun(); e.preventDefault(); return; }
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
  if (!EMBED) showRestore();
  $('btn-tour').addEventListener('click', () => DE0Tour.start());
  // projeto compartilhado por link (#p=...)
  async function openShared() {
    const code = DE0Share.fromLocation();
    if (!code) return false;
    try {
      const { name, files: fs } = await DE0Share.decode(code);
      const entries = Object.entries(fs).map(([path, text]) => ({ path, text, lastModified: Date.now(), size: text.length }));
      history.replaceState(null, '', location.pathname + location.search);
      setProject(new DE0Project.Project(name, entries, { source: 'workspace' }));
      saveWorkspace();
      addMessage('info', 'Projeto aberto a partir de um link', `"${name}": ${entries.length} arquivo(s). As edições ficam guardadas neste navegador.`);
      return true;
    } catch (e) { status('Não foi possível abrir o projeto do link: ' + e.message, 'error'); return false; }
  }
  window.addEventListener('hashchange', () => { if (DE0Share.fromLocation()) openShared(); });
  const sharedPromise = openShared();
  if (!EMBED && !DE0Tour.seen() && !/semguia/.test(location.href)) setTimeout(() => { if (!DE0Tour.seen()) DE0Tour.start(); }, 700);
  void sharedPromise;

  if (location.protocol === 'file:') $('env-info').textContent = 'Aberto como arquivo local (file://). Tudo funciona, mas a primeira síntese precisa de internet para baixar o Yosys.';
  // modo offline: o service worker guarda o site e as bibliotecas (só em https:// ou localhost)
  if ('serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(reg => {
      // guarda as bibliotecas em segundo plano para a próxima visita funcionar sem internet
      const Y = 'https://cdn.jsdelivr.net/npm/@yowasp/yosys@0.71.1284/gen/';
      const urls = ['bundle.js', 'yosys.core.wasm', 'yosys.core2.wasm', 'yosys.core3.wasm', 'yosys.core4.wasm', 'yosys-resources.0.tar'].map(f => Y + f)
        .concat(['elkjs@0.3.0/lib/elk.bundled.js', 'netlistsvg@1.0.2/built/netlistsvg.bundle.js', 'netlistsvg@1.0.2/lib/default.svg'].map(f => 'https://cdn.jsdelivr.net/npm/' + f));
      navigator.serviceWorker.addEventListener('message', ev => { if (ev.data && ev.data.type === 'aquecido') st.offlineReady = true; });
      setTimeout(() => reg.active && reg.active.postMessage({ type: 'aquecer', urls }), 4000);
    }).catch(() => { /* sem modo offline */ });
  }
  if (!navigator.onLine) status('Sem internet: usando a cópia salva do simulador (funciona se ele já foi usado aqui antes).');
  if (!window.showDirectoryPicker) $('btn-open-dir').title = 'Seu navegador não permite gravar na pasta; as edições ficam no navegador (use Chrome ou Edge para gravar direto na pasta).';

  // Carrega arquivos de um objeto {caminho: texto} (usado nos testes automáticos da interface)
  function loadFiles(fs, name) {
    const entries = Object.entries(fs).map(([path, text]) => ({ path, text, lastModified: 0, size: text.length }));
    setProject(new DE0Project.Project(name || 'teste', entries, { source: 'example' }));
  }
  async function openHandle(h) { setProject(await DE0Project.fromDirectoryHandle(h)); }

  // ---------------- modo embutido ----------------
  // pedido ao worker de simulação, respondido com { type: 'res', req, ok, ... }
  function simReq(op, args) {
    if (!st.sim || !st.loaded) return Promise.reject(new Error('Nenhum circuito carregado.'));
    const req = ++st.reqSeq;
    return new Promise((resolve, reject) => {
      st.reqs.set(req, { resolve, reject });
      st.sim.postMessage(Object.assign({ type: 'req', op, req }, args));
    }).then(r => { delete r.type; delete r.req; delete r.ok; return r; });
  }
  // abre um projeto vindo da plataforma e espera a síntese (e a montagem do simulador) terminar
  function loadProject(arquivos, opt) {
    const entries = Object.entries(arquivos).map(([path, text]) => ({ path, text, lastModified: Date.now(), size: text.length }));
    const p = new DE0Project.Project(opt.nome || 'exercicio', entries, { source: 'embed' });
    if (opt.top && !p.candidates.includes(opt.top)) return Promise.reject(new Error(`Módulo top "${opt.top}" não encontrado (há: ${p.candidates.join(', ') || 'nenhum'}).`));
    return new Promise(resolve => {
      const off = on('sintese', d => {
        if (d.project !== p || d.estado === 'iniciada') return;
        off();
        resolve(d.estado === 'concluida'
          ? { sintetizado: true, top: st.top, portas: st.ports, erros: [] }
          : { sintetizado: false, top: st.top, erros: d.erros });
      });
      st.wantRun = opt.executar;
      st.top = opt.top || null;
      // o circuito do exercício anterior não vale mais: os comandos esperam a nova síntese
      if (st.sim && st.loaded) { st.loaded = false; setControls(false); st.sim.postMessage({ type: 'pause' }); }
      setProject(p);
    });
  }
  const embedApi = {
    on: (type, fn) => on(type, d => { const o = Object.assign({}, d); delete o.project; fn(o); }),
    loadProject,
    loaded: () => !!(st.sim && st.loaded),
    getFiles: () => ({ arquivos: st.project ? st.project.texts() : {}, naoSalvos: files.unsaved ? Object.keys(files.unsaved()) : [], top: st.top }),
    unsaved: () => files.unsaved(),
    setInputs: (v, send) => { const r = board.setInputs(v, send !== false); return r; },
    run, stopFreeRun: () => { st.wantRun = false; status('Pausado (controlado pela página que embute o simulador).', ''); },
    simReq,
  };
  window.DE0App = { st, board, monitor, signals, waves, files, schematic, con, cpu, synthesize, run, pause, step, loadFiles, openHandle, showTab, newProject, embed: EMBED ? embedApi : null }; // para depuração e testes
  if (EMBED) { showTab(st.tab); DE0Embed.start(embedApi); }
})();
