/*
 * Projeto (pasta do lab): leitura dos arquivos, detecção de testbench,
 * módulos, .qsf, e observação da pasta (File System Access API).
 */
(function () {
  'use strict';
  // .bin entra porque os labs usam $readmemb("rom.bin") com texto; arquivos binários de verdade são descartados
  const TEXT_EXT = /\.(sv|v|svh|vh|hex|mem|mif|txt|asm|s|ld|qsf|qpf|coe|dat|bin)$/i;
  const looksBinary = t => /\u0000/.test(t.slice(0, 4096));
  const SRC_EXT = /\.(sv|v)$/i;
  const SKIP_DIRS = /^(db|incremental_db|output_files|simulation|greybox_tmp|qdb|tmp-clearbox|\.qsys_edit|\.git|\.vscode|node_modules|work|__pycache__)$/i;
  const MAX_SIZE = 4 << 20;
  const MAX_FILES = 400;
  const DE0_PORTS = ['CLOCK_50', 'KEY', 'SW', 'LEDR', 'HEX0', 'VGA_R', 'VGA_HS'];

  // caminho relativo limpo ("a/b.sv"); recusa ".." e nomes vazios
  function normPath(p) {
    const s = String(p || '').trim().replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '').replace(/\/{2,}/g, '/');
    if (!s || s.endsWith('/') || s.split('/').some(x => x === '..' || x === '.' || !x)) throw new Error('nome de arquivo inválido');
    if (/[<>:"|?*\u0000-\u001f]/.test(s)) throw new Error('o nome não pode ter < > : " | ? *');
    return s;
  }
  const isTestbenchName = name => /test_?bench|(^|[^a-z0-9])tb([^a-z0-9]|$)|^tb_|_tb\.s?v$/i.test(name.replace(/^.*\//, ''));
  const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '');

  function scanModules(path, text) {
    const s = stripComments(text);
    const re = /\bmodule\s+(?:automatic\s+|static\s+)?([A-Za-z_]\w*)\s*(?:import\s[^;]*;\s*)*(#\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*)?(\(([\s\S]*?)\))?\s*;/g;
    const mods = [];
    let m;
    while ((m = re.exec(s))) {
      const portText = (m[4] || '').trim();
      mods.push({ name: m[1], file: path, hasPorts: portText.length > 0, ports: portText });
    }
    return mods;
  }

  // Nomes das portas de um cabeçalho de módulo (estilo ANSI ou lista simples)
  function portNames(portText) {
    const items = [];
    let depth = 0, cur = '';
    for (const ch of portText) {
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      if (ch === ')' || ch === ']' || ch === '}') depth--;
      if (ch === ',' && depth === 0) { items.push(cur); cur = ''; } else cur += ch;
    }
    if (cur.trim()) items.push(cur);
    return items.map(t => { const ids = t.replace(/\[[^\]]*\]/g, ' ').replace(/=.*$/s, '').match(/[A-Za-z_]\w*/g); return ids ? ids[ids.length - 1] : '?'; });
  }
  // comentários viram espaços (mantém posições e quebras de linha)
  const blankComments = s => s.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, c => c.replace(/[^\n]/g, ' '));

  /*
   * Instâncias com conexões por posição em número diferente das portas do
   * módulo. O Yosys aceita (portas que sobram ficam desconectadas); o iverilog
   * recusa. Devolve [{file, line, module, instance, given, expected, missing, start, end}].
   */
  function checkInstances(files, modules) {
    const ports = new Map(modules.map(m => [m.name, portNames(m.ports)]));
    const out = [];
    for (const [file, text] of files) {
      const s = blankComments(text);
      for (const [mod, plist] of ports) {
        const re = new RegExp('\\b' + mod + '\\b', 'g');
        let m;
        while ((m = re.exec(s))) {
          if (/\bmodule\s+$/.test(s.slice(Math.max(0, m.index - 20), m.index))) continue;
          let j = m.index + mod.length;
          const ws = () => { while (j < s.length && /\s/.test(s[j])) j++; };
          const balanced = () => { let d = 0; for (; j < s.length; j++) { if (s[j] === '(') d++; else if (s[j] === ')' && --d === 0) return ++j; } return -1; };
          ws();
          if (s[j] === '#') { j++; ws(); if (s[j] !== '(' || balanced() < 0) continue; ws(); }
          const id = s.slice(j).match(/^([A-Za-z_]\w*)\s*(\[[^\]]*\])?\s*\(/);
          if (!id) continue;
          j += id[0].length - 1;
          const open = j;
          if (balanced() < 0) continue;
          const body = s.slice(open + 1, j - 1);
          if (/^\s*\./.test(body) || /^\s*$/.test(body) && plist.length === 0) continue; // por nome
          let depth = 0, count = 1;
          for (const ch of body) { if ('([{'.includes(ch)) depth++; else if (')]}'.includes(ch)) depth--; else if (ch === ',' && depth === 0) count++; }
          if (!body.trim()) count = 0;
          if (count !== plist.length) {
            out.push({ file, line: s.slice(0, m.index).split('\n').length, module: mod, instance: id[1], given: count, expected: plist.length, missing: plist.slice(count), close: j - 1 });
          }
        }
      }
    }
    return out;
  }

  function parseQsf(text) {
    const r = { top: null, files: [] };
    for (const line of text.split(/\r?\n/)) {
      let m = line.match(/set_global_assignment\s+-name\s+TOP_LEVEL_ENTITY\s+"?([^"\s]+)"?/i);
      if (m) r.top = m[1];
      m = line.match(/set_global_assignment\s+-name\s+(SYSTEMVERILOG_FILE|VERILOG_FILE)\s+"?([^"\r\n]+?)"?\s*(-|$)/i);
      if (m) r.files.push(m[2].replace(/\\/g, '/').replace(/^\.\//, ''));
    }
    return r;
  }

  class Project {
    constructor(name, entries, opts) {
      this.name = name;
      this.files = new Map(); // path -> {path, text, lastModified, size, handle}
      for (const e of entries) if (typeof e.text === 'string' && !looksBinary(e.text)) this.files.set(e.path, e);
      this.dirHandle = (opts && opts.dirHandle) || null;
      this.source = (opts && opts.source) || 'input';
      this.analyze();
    }
    get canWatch() { return !!this.dirHandle; }
    // instâncias com número errado de conexões por posição (só nas fontes usadas)
    instanceIssues() { return checkInstances(this.sources.map(p => [p, this.files.get(p).text]), this.modules.filter(m => !m.testbench)); }
    texts() { const o = {}; for (const [p, e] of this.files) o[p] = e.text; return o; }

    // ---------- edição de arquivos ----------
    // 'disk': grava na pasta (Chrome/Edge); 'memory': só no navegador
    get persist() { return this.dirHandle ? 'disk' : 'memory'; }
    async ensureWritable() {
      if (!this.dirHandle) return false;
      const opt = { mode: 'readwrite' };
      if ((await this.dirHandle.queryPermission(opt)) === 'granted') return true;
      return (await this.dirHandle.requestPermission(opt)) === 'granted';
    }
    async dirOf(path, create) {
      let d = this.dirHandle;
      for (const part of path.split('/').slice(0, -1)) d = await d.getDirectoryHandle(part, { create });
      return d;
    }
    async writeFile(path, text) {
      path = normPath(path);
      this.busy = true;
      this.writeSeq = (this.writeSeq || 0) + 1;
      try {
        if (this.dirHandle) {
          if (!(await this.ensureWritable())) throw new Error('o navegador não deu permissão para gravar na pasta');
          const h = await (await this.dirOf(path, true)).getFileHandle(path.split('/').pop(), { create: true });
          const w = await h.createWritable();
          await w.write(text);
          await w.close();
          const f = await h.getFile();
          this.files.set(path, { path, text, lastModified: f.lastModified, size: f.size, handle: h });
        } else {
          this.files.set(path, { path, text, lastModified: Date.now(), size: text.length });
          this.modified = true;
        }
        this.analyze();
      } finally { this.busy = false; this.writeSeq++; }
    }
    async deleteFile(path) {
      this.busy = true;
      this.writeSeq = (this.writeSeq || 0) + 1;
      try {
        if (this.dirHandle) {
          if (!(await this.ensureWritable())) throw new Error('o navegador não deu permissão para alterar a pasta');
          await (await this.dirOf(path, false)).removeEntry(path.split('/').pop());
        } else this.modified = true;
        this.files.delete(path);
        this.analyze();
      } finally { this.busy = false; this.writeSeq++; }
    }
    async renameFile(from, to) {
      to = normPath(to);
      if (this.files.has(to)) throw new Error(`já existe um arquivo chamado ${to}`);
      const e = this.files.get(from);
      await this.writeFile(to, e.text);
      await this.deleteFile(from);
    }
    zip() {
      return window.DE0Zip.makeZip(Array.from(this.files.values()).sort((a, b) => a.path.localeCompare(b.path))
        .map(e => ({ path: e.path, data: e.text, date: e.lastModified ? new Date(e.lastModified) : new Date() })));
    }

    analyze() {
      this.modules = [];
      this.testbenchFiles = new Set();
      this.qsf = null;
      for (const [p, e] of this.files) {
        if (/\.qsf$/i.test(p) && !this.qsf) this.qsf = Object.assign({ path: p }, parseQsf(e.text));
        if (!SRC_EXT.test(p)) continue;
        const mods = scanModules(p, e.text);
        const tb = isTestbenchName(p) || (mods.length > 0 && mods.every(m => !m.hasPorts));
        if (tb) this.testbenchFiles.add(p);
        for (const m of mods) { m.testbench = tb; this.modules.push(m); }
      }
      // fontes usadas: lista do .qsf (se todos existirem) ou todos os .sv/.v que não são testbench
      let srcs = null;
      this.usingQsfList = false;
      if (this.qsf && this.qsf.files.length) {
        const listed = this.qsf.files.filter(f => SRC_EXT.test(f));
        if (listed.length && listed.every(f => this.files.has(f))) { srcs = listed.filter(f => !this.testbenchFiles.has(f)); this.usingQsfList = true; }
      }
      if (!srcs) srcs = Array.from(this.files.keys()).filter(p => SRC_EXT.test(p) && !this.testbenchFiles.has(p));
      // pacotes primeiro
      const hasPkg = p => /\bpackage\s+\w+\s*;/.test(stripComments(this.files.get(p).text));
      srcs.sort((a, b) => (hasPkg(b) - hasPkg(a)) || a.localeCompare(b));
      this.sources = srcs;
      const srcSet = new Set(srcs);
      this.candidates = this.modules.filter(m => !m.testbench && srcSet.has(m.file)).map(m => m.name);
      this.topDefault = this.guessTop();
    }

    guessTop() {
      const c = this.candidates;
      if (c.includes('top')) return 'top';
      if (this.qsf && this.qsf.top && c.includes(this.qsf.top)) return this.qsf.top;
      const de0 = this.modules.find(m => !m.testbench && c.includes(m.name) && DE0_PORTS.some(p => new RegExp('\\b' + p + '\\b').test(m.ports)));
      if (de0) return de0.name;
      // módulo que ninguém instancia
      const all = this.sources.map(p => stripComments(this.files.get(p).text)).join('\n');
      const notInst = c.filter(n => !new RegExp('\\b' + n + '\\s*(#\\s*\\(|[A-Za-z_]\\w*\\s*\\()').test(all.replace(new RegExp('\\bmodule\\s+' + n + '\\b', 'g'), '')));
      return notInst[0] || c[0] || null;
    }

    // Árvore de arquivos para o Yosys + lista de fontes e diretórios de include
    // program: resultado de prepareProgram (substitui o .hex na árvore)
    // prep(caminho, texto) -> texto: pré-processamento opcional das fontes
    buildSynth(program, prep) {
      const tree = {};
      const put = (p, text) => {
        const parts = p.split('/');
        let d = tree;
        for (const part of parts.slice(0, -1)) d = d[part] = d[part] || {};
        d[parts[parts.length - 1]] = text;
      };
      for (const [p, e] of this.files) put(p, prep ? prep(p, e.text) : e.text);
      if (program && program.hex && program.target) put(program.target, program.hex);
      const dirs = new Set(['.']);
      for (const p of this.files.keys()) if (/\.(sv|v|svh|vh)$/i.test(p) && p.includes('/')) dirs.add(p.slice(0, p.lastIndexOf('/')));
      return { tree, sources: this.sources.slice(), includeDirs: Array.from(dirs) };
    }

    // ---------- programas assembly (.asm -> .hex) ----------
    get asmFiles() { return Array.from(this.files.keys()).filter(p => /\.(asm|s)$/i.test(p)).sort((a, b) => (a.split('/').length - b.split('/').length) || a.localeCompare(b)); }
    // arquivos citados em $readmemh/$readmemb nas fontes usadas
    get memRefs() {
      const refs = new Set();
      for (const p of this.sources) {
        const re = /\$readmem[hb]\s*\(\s*"([^"]+)"/g;
        let m;
        while ((m = re.exec(stripComments(this.files.get(p).text)))) refs.add(m[1].replace(/\\/g, '/').replace(/^\.\//, ''));
      }
      return Array.from(refs);
    }

    /*
     * Decide o conteúdo do .hex de programa. choice: 'auto' ou o caminho de um .asm.
     *  auto: se existir X.asm e um $readmemh("X.hex"), monta o X.asm quando o X.hex
     *        não existe ou é mais antigo que o .asm; senão usa o X.hex da pasta.
     * Devolve { target, hex, asm, note, level, errors } ou null (nada a fazer).
     */
    prepareProgram(choice, Asm) {
      const refs = this.memRefs.filter(r => /\.hex$/i.test(r));
      const base = p => p.replace(/^.*\//, '').replace(/\.[^.]+$/, '').toLowerCase();
      const asms = this.asmFiles;
      let asm = null, target = null;
      if (choice && choice !== 'auto') {
        asm = this.files.has(choice) ? choice : null;
        if (!asm) return null;
        target = refs.find(r => base(r) === base(asm)) || refs.find(r => asms.some(a => base(a) === base(r))) || refs[0] || null;
        if (!target) return { level: 'warning', note: `Nenhum $readmemh no projeto usa um arquivo .hex; o programa ${asm} não foi carregado.`, errors: [] };
      } else {
        for (const r of refs) {
          const dir = r.includes('/') ? r.slice(0, r.lastIndexOf('/') + 1) : '';
          const cand = asms.find(a => a.toLowerCase() === (dir + base(r) + '.asm').toLowerCase()) || asms.find(a => base(a) === base(r) && !a.includes('/'));
          if (cand) { asm = cand; target = r; break; }
        }
        if (!asm) return null;
      }
      const asmE = this.files.get(asm), hexE = this.files.get(target);
      const dir = asm.includes('/') ? asm.slice(0, asm.lastIndexOf('/') + 1) : '';
      const ldPath = [dir + 'riscv.ld', 'riscv.ld'].find(p => this.files.has(p)) || Array.from(this.files.keys()).find(p => /\.ld$/i.test(p));
      const layout = Asm.parseLd(ldPath ? this.files.get(ldPath).text : '');
      const r = Asm.build(asmE.text, layout);
      const where = ldPath ? `origens do ${ldPath}: .text em 0x${layout.text.toString(16)}, .data em 0x${layout.data.toString(16)}` : 'sem riscv.ld: .text em 0x0, .data em 0x200';
      const out = { asm, target, layout, ldPath, errors: r.errors, words: r.textEnd / 4 };
      const norm = s => String(s || '').replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
      if (r.errors.length) {
        out.level = 'error';
        out.hex = null;
        out.note = `Erro ao montar ${asm}` + (hexE ? `; usando o ${target} que já estava na pasta.` : '.');
        return out;
      }
      const explicit = choice && choice !== 'auto';
      if (!explicit && hexE) {
        const older = hexE.lastModified && asmE.lastModified && hexE.lastModified < asmE.lastModified;
        if (norm(hexE.text) === norm(r.hex)) { out.hex = null; out.level = 'ok'; out.note = `${target} está atualizado com o ${asm}.`; return out; }
        if (!older) { out.hex = null; out.level = 'warning'; out.note = `${target} é diferente do que o ${asm} gera, mas é mais novo: usando o ${target} da pasta. Para usar o .asm, escolha-o em "Programa".`; return out; }
        out.note = `${target} estava desatualizado: montei o ${asm} no navegador (${where}).`;
      } else {
        out.note = explicit ? `Programa ${asm} montado no navegador e carregado como ${target} (${where}).` : `${target} não existe: montei o ${asm} no navegador (${where}).`;
      }
      out.hex = r.hex;
      out.level = 'info';
      return out;
    }

    // Observa a pasta (Chrome/Edge). onChange(paths) é chamado quando arquivos mudam.
    watch(onChange, interval) {
      if (!this.dirHandle) return () => {};
      let busy = false, stopped = false;
      const tick = async () => {
        if (busy || stopped || this.busy) return;
        busy = true;
        try {
          const seq0 = this.writeSeq;
          const fresh = await walkHandle(this.dirHandle, true);
          const texts = new Map();
          for (const f of fresh) {
            const old = this.files.get(f.path);
            if (!old || old.lastModified !== f.lastModified || old.size !== f.size) texts.set(f.path, await f.file.text());
          }
          // se o próprio simulador gravou algo enquanto a pasta era lida, descarta esta leitura
          if (this.busy || this.writeSeq !== seq0 || stopped) return;
          const changed = [];
          const seen = new Set();
          for (const f of fresh) {
            seen.add(f.path);
            if (!texts.has(f.path)) continue;
            f.text = texts.get(f.path);
            delete f.file;
            if (looksBinary(f.text)) continue;
            this.files.set(f.path, f);
            changed.push(f.path);
          }
          for (const p of Array.from(this.files.keys())) if (!seen.has(p)) { this.files.delete(p); changed.push(p); }
          if (changed.length && !stopped) { this.analyze(); onChange(changed); }
        } catch (e) {
          if (!stopped) onChange(null, e);
        } finally { busy = false; }
      };
      const id = setInterval(tick, interval || 1000);
      return () => { stopped = true; clearInterval(id); };
    }
  }

  async function walkHandle(dir, lazy, prefix = '', out = [], depth = 0) {
    if (depth > 6 || out.length > MAX_FILES) return out;
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'directory') { if (!SKIP_DIRS.test(name)) await walkHandle(h, lazy, prefix + name + '/', out, depth + 1); continue; }
      if (!TEXT_EXT.test(name)) continue;
      const file = await h.getFile();
      if (file.size > MAX_SIZE) continue;
      const e = { path: prefix + name, lastModified: file.lastModified, size: file.size, handle: h };
      if (lazy) e.file = file; else e.text = await file.text();
      out.push(e);
    }
    return out;
  }

  async function fromDirectoryHandle(handle) {
    const entries = await walkHandle(handle, false);
    return new Project(handle.name, entries, { dirHandle: handle, source: 'handle' });
  }

  async function fromFileList(list) {
    const files = Array.from(list).filter(f => TEXT_EXT.test(f.name) && f.size <= MAX_SIZE);
    const rel = f => (f.webkitRelativePath || f.name).replace(/\\/g, '/');
    const firsts = new Set(files.map(f => rel(f).split('/')[0]));
    const strip = files.every(f => rel(f).includes('/')) && firsts.size === 1;
    let rootName = strip ? Array.from(firsts)[0] : (files[0] ? 'arquivos' : '');
    const entries = [];
    for (const f of files.slice(0, MAX_FILES)) {
      let p = rel(f);
      if (strip) p = p.slice(p.indexOf('/') + 1);
      if (p.split('/').slice(0, -1).some(d => SKIP_DIRS.test(d))) continue;
      entries.push({ path: p, text: await f.text(), lastModified: f.lastModified, size: f.size });
    }
    return new Project(rootName, entries, { source: 'input' });
  }

  // Arrastar e soltar: no Chrome/Edge obtém um "handle" (permite observar a pasta).
  function fromDataTransfer(dt) {
    const items = Array.from(dt.items || []).filter(i => i.kind === 'file');
    if (items.length === 1 && items[0].getAsFileSystemHandle) {
      const hp = items[0].getAsFileSystemHandle();
      const entry = items[0].webkitGetAsEntry && items[0].webkitGetAsEntry();
      return hp.then(h => (h && h.kind === 'directory' ? fromDirectoryHandle(h) : fromEntries([entry])))
        .catch(() => fromEntries([entry]));
    }
    const entries = items.map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (entries.length) return fromEntries(entries);
    return fromFileList(dt.files);
  }

  async function fromEntries(entries) {
    const out = [];
    const readFile = fe => new Promise((res, rej) => fe.file(res, rej));
    const readDir = de => new Promise((res, rej) => {
      const r = de.createReader(), all = [];
      const next = () => r.readEntries(batch => { if (!batch.length) res(all); else { all.push(...batch); next(); } }, rej);
      next();
    });
    async function walk(e, prefix, depth) {
      if (depth > 6 || out.length > MAX_FILES) return;
      if (e.isDirectory) {
        if (depth > 0 && SKIP_DIRS.test(e.name)) return;
        for (const c of await readDir(e)) await walk(c, depth === 0 && entries.length === 1 ? '' : prefix + e.name + '/', depth + 1);
      } else if (TEXT_EXT.test(e.name)) {
        const f = await readFile(e);
        if (f.size <= MAX_SIZE) out.push({ path: prefix + e.name, text: await f.text(), lastModified: f.lastModified, size: f.size });
      }
    }
    for (const e of entries) await walk(e, '', 0);
    const name = entries.length === 1 && entries[0].isDirectory ? entries[0].name : 'arquivos';
    return new Project(name, out, { source: 'drop' });
  }

  function fromExample(key) {
    const ex = window.DE0Examples && window.DE0Examples[key];
    if (!ex) throw new Error('exemplo não encontrado: ' + key);
    const entries = Object.entries(ex.files).map(([path, text]) => ({ path, text, lastModified: 0, size: text.length }));
    return new Project(ex.title || key, entries, { source: 'example' });
  }

  window.DE0Project = { Project, checkInstances, portNames, normPath, fromDirectoryHandle, fromFileList, fromDataTransfer, fromExample, scanModules, parseQsf, isTestbenchName };
})();
