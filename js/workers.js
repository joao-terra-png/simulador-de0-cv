/*
 * Web Workers criados a partir de Blob (funciona em http(s) e em file://).
 *  - síntese: Yosys (WebAssembly) carregado do jsDelivr
 *  - simulação: núcleo DE0SimCore rodando em laço contínuo
 */
(function () {
  'use strict';
  const YOSYS_URL = 'https://cdn.jsdelivr.net/npm/@yowasp/yosys@0.71.1284/gen/bundle.js';

  function synthWorkerMain(YOSYS_URL) {
    let runYosys = null;
    self.onmessage = async (ev) => {
      const { id, tree, script } = ev.data;
      const dec = new TextDecoder();
      let log = '';
      const t0 = performance.now();
      try {
        if (!runYosys) {
          postMessage({ id, kind: 'status', text: 'Carregando o Yosys…' });
          try { ({ runYosys } = await import(YOSYS_URL)); }
          catch (e) { throw new Error('Não foi possível baixar o Yosys do jsDelivr (sem internet?). ' + e.message); }
        }
        let last = -1;
        const out = await runYosys(['-q', '-p', script], tree, {
          stdout: b => { if (b) log += dec.decode(b, { stream: true }); },
          stderr: b => { if (b) log += dec.decode(b, { stream: true }); },
          fetchProgress: ({ totalLength, doneLength }) => {
            const p = Math.floor(100 * doneLength / totalLength);
            if (p !== last) { last = p; postMessage({ id, kind: 'progress', done: doneLength, total: totalLength }); }
          },
        });
        const raw = out['out.json'];
        const json = typeof raw === 'string' ? raw : dec.decode(raw);
        // outros arquivos gerados pelo script (ex.: estatísticas da estimativa de recursos)
        const extra = {};
        for (const [k, v] of Object.entries(out)) if (k !== 'out.json' && /.(json|txt|stat)$/.test(k)) extra[k] = typeof v === 'string' ? v : dec.decode(v);
        postMessage({ id, kind: 'done', json, extra, log, ms: performance.now() - t0 });
      } catch (e) {
        postMessage({ id, kind: 'error', log, message: String((e && e.message) || e), ms: performance.now() - t0 });
      }
    };
  }


  function simWorkerMain(Core, Vga) {
    const BOARD_OUTS = ['LEDR', 'HEX0', 'HEX1', 'HEX2', 'HEX3', 'HEX4', 'HEX5'];
    const CHUNK = 8192;
    let sim = null, probe = null, map = null;
    let running = false, total = 0, hasClock = false;
    let cnt = null, samples = 0, lastPost = 0, lastVgaPost = 0, inner = 8;
    // intervalo médio (em ciclos) entre leituras de LEDs/HEX: ~2000 leituras por quadro
    // de tela bastam para o brilho; sorteado para não sincronizar com multiplexação
    let every = 24;
    const batch = () => (every >> 1) + (rand() % every);
    let vga = null; // { sampler, dec, buf, pclk, cycles, samples }
    const rateWin = [];
    const chan = new MessageChannel();
    chan.port1.onmessage = slice;
    const schedule = () => chan.port2.postMessage(0);
    let rs = 0x9e3779b9;
    const rand = () => { rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5; return rs >>> 0; };

    function setupBoard() {
      const names = BOARD_OUTS.filter(n => sim.outputs[n]);
      probe = sim.makeProbe(names.map(n => sim.outputs[n]));
      const wIdx = [], bIdx = [], groups = [];
      names.forEach((n, j) => {
        const l = probe.layout[j];
        groups.push({ name: n, start: wIdx.length, width: l.width });
        for (let i = 0; i < l.width; i++) { wIdx.push(l.off + (i >>> 5)); bIdx.push(i & 31); }
      });
      map = { names, groups, wIdx: Int32Array.from(wIdx), bIdx: Int32Array.from(bIdx), nb: wIdx.length };
      cnt = new Float64Array(map.nb);
      samples = 0;
    }

    // Monitor VGA (se o top tiver VGA_HS e VGA_VS)
    function setupVga() {
      const o = sim.outputs;
      vga = null;
      if (!o.VGA_HS || !o.VGA_VS || !sim.inputs.CLOCK_50) return;
      const pclk = Vga.findPixelClock(o, sim.signals);
      const widths = ['VGA_R', 'VGA_G', 'VGA_B'].map(n => (o[n] ? o[n].length : 0));
      vga = {
        lists: [o.VGA_R, o.VGA_G, o.VGA_B, o.VGA_HS, o.VGA_VS], widths, pclk,
        sampler: sim.makeSampler([o.VGA_R, o.VGA_G, o.VGA_B, o.VGA_HS, o.VGA_VS], pclk && pclk.bits, Vga.pack),
        dec: Vga.createDecoder(widths), buf: new Uint32Array(CHUNK), cycles: 0, samples: 0, fallback: false,
      };
    }
    function vgaRun(n) {
      const k = vga.sampler.sample(n, vga.buf);
      vga.dec.push(vga.buf, k);
      vga.cycles += n; vga.samples += k;
      // "clock de pixel" que nunca sobe: passa a amostrar a 25 MHz
      if (!vga.fallback && vga.sampler.mode === 'edge' && vga.samples === 0 && vga.cycles > 200000) {
        vga.fallback = true;
        vga.sampler = sim.makeSampler(vga.lists, null, Vga.pack);
        postMessage({ type: 'note', text: `O sinal ${vga.pclk.name} não está oscilando; o monitor passou a amostrar a 25 MHz.` });
      }
    }
    // ---------- sinais observados e forma de onda ----------
    let watch = null; // { items, probe, stride, cur }
    const wave = { on: false, depth: 512, buf: null, pos: 0, lastSent: 0 };
    function buildWatch(names) {
      const sigMap = new Map(sim.signals.map(s => [s.name, s]));
      const items = [], lists = [];
      for (const nm of names) {
        const s = sigMap.get(nm);
        if (s) { items.push({ name: nm, width: s.width, kind: 'sig', li: lists.length }); lists.push(s.bits); continue; }
        const m = nm.match(/^(.*)\[(\d+)\]$/);
        const mem = m && sim.memories.find(x => x.name === m[1]);
        if (mem && +m[2] < mem.size) { items.push({ name: nm, width: mem.width, kind: 'mem', mem, idx: +m[2] }); continue; }
        // bit ou faixa de um sinal: cnt[3] ou cnt[7:4]
        const r = nm.match(/^(.*)\[(\d+)(?::(\d+))?\]$/);
        const rs = r && sigMap.get(r[1]);
        if (rs) {
          const hi = +r[2], lo = r[3] === undefined ? hi : +r[3];
          if (hi >= lo && hi < rs.width) { items.push({ name: nm, width: hi - lo + 1, kind: 'sig', li: lists.length }); lists.push(rs.bits.slice(lo, hi + 1)); }
        }
      }
      let stride = 0;
      for (const it of items) { it.off = stride; it.words = Math.max(1, Math.ceil(it.width / 32)); stride += it.words; }
      return { items, probe: lists.length ? sim.makeProbe(lists) : null, stride, cur: new Uint32Array(Math.max(1, stride)) };
    }
    function setupWatch(names) {
      watch = null;
      if (!sim || !names || !names.length) { wave.buf = null; return; }
      watch = buildWatch(names);
      resetWave();
    }
    // sinais do esquemático (valores ao vivo nos fios)
    let swatch = null, lastSchemPost = 0;
    /*
     * "Reprodução" do módulo desenhado no esquemático: o módulo é compilado sozinho;
     * entradas, registradores, memórias e saídas dos submódulos são copiados da
     * simulação principal, e a lógica combinacional dá o valor de todos os fios.
     */
    let replay = null;
    function setupReplay(m) {
      replay = null;
      if (!sim || !m.module) return;
      try {
        const readW = names => { const w = buildWatch(names); w.refresh = () => readWatchInto(w, w.cur); return w; };
        replay = Core.makeReplay(sim, m.name, m.module, m.subPorts, m.prefix, m.wires, readW);
        postMessage({ type: 'schemReplayOk', pokes: replay.pokes, total: replay.total });
      } catch (e) {
        postMessage({ type: 'schemReplayError', message: String((e && e.message) || e) });
      }
    }
    function postReplay() {
      const o = replay.read().slice();
      postMessage({ type: 'schemVals', values: o, layout: replay.layout, cycles: total }, [o.buffer]);
    }
    function postSchem(force) {
      if (!replay && (!swatch || !swatch.items.length)) return;
      const now = performance.now();
      if (!force && now - lastSchemPost < 200) return;
      lastSchemPost = now;
      if (replay) { postReplay(); return; }
      readWatchInto(swatch, swatch.cur);
      const values = swatch.cur.slice();
      postMessage({ type: 'schem', values, items: swatch.items.map(({ name, width, off, words }) => ({ name, width, off, words })), cycles: total }, [values.buffer]);
    }
    function readWatchInto(w, dst) {
      const o = w.probe ? w.probe.read() : null;
      for (const it of w.items) {
        if (it.kind === 'sig') { const l = w.probe.layout[it.li]; for (let k = 0; k < it.words; k++) dst[it.off + k] = o[l.off + k]; }
        else for (let k = 0; k < it.words; k++) dst[it.off + k] = it.mem.data[it.idx * it.words + k];
      }
    }
    function resetWave() {
      wave.pos = 0;
      wave.buf = watch && watch.stride ? new Uint32Array(wave.depth * watch.stride) : null;
    }
    function readWatch(dst, pos) {
      const o = watch.probe ? watch.probe.read() : null;
      for (const it of watch.items) {
        if (it.kind === 'sig') { const l = watch.probe.layout[it.li]; for (let k = 0; k < it.words; k++) dst[pos + it.off + k] = o[l.off + k]; }
        else for (let k = 0; k < it.words; k++) dst[pos + it.off + k] = it.mem.data[it.idx * it.words + k];
      }
    }
    const recording = () => wave.on && wave.buf && watch && watch.stride > 0;
    // um ciclo com gravação da forma de onda (valores depois do ciclo completo)
    function cycleRec() {
      if (vga) vgaRun(1); else sim.run(1);
      total++;
      readWatch(wave.buf, (wave.pos % wave.depth) * watch.stride);
      wave.pos++;
    }
    function postWatch(force) {
      if (!watch || !watch.items.length) return;
      readWatch(watch.cur, 0);
      const msg = { type: 'watch', values: watch.cur.slice(), items: watch.items.map(({ name, width, off, words }) => ({ name, width, off, words })), stride: watch.stride, cycles: total };
      const now = performance.now();
      if (recording() && (force || now - wave.lastSent > 250)) {
        wave.lastSent = now;
        const n = Math.min(wave.pos, wave.depth), st = watch.stride, out = new Uint32Array(n * st);
        const first = wave.pos - n;
        for (let i = 0; i < n; i++) { const src = ((first + i) % wave.depth) * st; out.set(wave.buf.subarray(src, src + st), i * st); }
        msg.wave = { data: out, count: n, endCycle: total };
        postMessage(msg, [msg.values.buffer, out.buffer]);
      } else postMessage(msg, [msg.values.buffer]);
    }

    // avança n ciclos (com o monitor, se houver)
    function advance(n) {
      if (recording()) { for (let i = 0; i < n; i++) cycleRec(); return; }
      while (n > 0) {
        const c = Math.min(n, CHUNK);
        if (vga) vgaRun(c); else sim.run(c);
        total += c; n -= c;
      }
    }
    function vgaInfo() {
      if (!vga) return null;
      const i = vga.dec.info();
      i.pclk = vga.sampler.mode === 'edge' ? vga.pclk.name : null;
      return i;
    }
    function postVga(force) {
      if (!vga) return;
      const info = vgaInfo();
      let pixels = null;
      if (vga.dec.dirty || force) { pixels = vga.dec.fb.slice(); vga.dec.clean(); }
      postMessage({ type: 'vga', info, pixels }, pixels ? [pixels.buffer] : []);
    }

    function sampleOnce() {
      const o = probe.read(), w = map.wIdx, b = map.bIdx;
      for (let t = 0; t < map.nb; t++) cnt[t] += (o[w[t]] >>> b[t]) & 1;
      samples++;
    }
    function rate() {
      if (!running || rateWin.length < 2) return 0;
      const a = rateWin[0], z = rateWin[rateWin.length - 1];
      return z[0] > a[0] ? (z[1] - a[1]) / (z[0] - a[0]) / 1000 : 0;
    }
    function post() {
      if (!map) return;
      const lv = new Float32Array(map.nb);
      if (running && samples > 0) {
        for (let t = 0; t < map.nb; t++) lv[t] = cnt[t] / samples;
        cnt.fill(0); samples = 0;
      } else {
        const o = probe.read();
        for (let t = 0; t < map.nb; t++) lv[t] = (o[map.wIdx[t]] >>> map.bIdx[t]) & 1;
      }
      postMessage({ type: 'frame', levels: lv, cycles: total, running, mhz: rate(), osc: sim.ctx.oscHits }, [lv.buffer]);
    }
    // Limite de tempo real: no máximo 50.000 ciclos por milissegundo (50 MHz).
    let limit = true, rtT = 0, rtC = 0;
    const rtReset = () => { rtT = performance.now(); rtC = total; };
    const budget = now => (now - rtT) * 50000 - (total - rtC); // ciclos que ainda podem rodar
    // conjuntos nomeados de sinais (ex.: painel do RISC-V), enviados 5 vezes por segundo
    const sets = new Map();
    let lastSetPost = 0;
    function postSets(force) {
      if (!sets.size) return;
      const now = performance.now();
      if (!force && now - lastSetPost < 200) return;
      lastSetPost = now;
      for (const [set, w] of sets) {
        readWatchInto(w, w.cur);
        const values = w.cur.slice();
        postMessage({ type: 'watchSet', set, values, items: w.items.map(({ name, width, off, words }) => ({ name, width, off, words })), cycles: total }, [values.buffer]);
      }
    }
    // console do $display: junta as linhas e envia no máximo 10 vezes por segundo
    let lastConPost = 0;
    function postConsole(force) {
      if (!sim || !sim.printFormats.length) return;
      const now = performance.now();
      if (!force && now - lastConPost < 100) return;
      lastConPost = now;
      const { lines, dropped } = sim.drainPrints();
      if (!lines.length && !dropped) return;
      const keep = lines.length > 2000 ? lines.slice(-2000) : lines;
      postMessage({ type: 'console', lines: keep, dropped: dropped + (lines.length - keep.length) });
    }
    function track(now) {
      const r = rate(); // MHz = ciclos por µs
      if (r > 0) every = Math.max(8, Math.min(8192, Math.round(r * 33000 / 2000)));
      rateWin.push([now, total]);
      while (rateWin.length > 2 && now - rateWin[0][0] > 1000) rateWin.shift();
      if (now - lastPost > 33) { lastPost = now; post(); }
      if (vga && now - lastVgaPost > 33) { lastVgaPost = now; postVga(false); }
      if (watch && now - lastWatchPost > 100) { lastWatchPost = now; postWatch(false); }
      if (swatch || replay) postSchem(false);
      postConsole(false);
      postSets(false);
    }
    let lastWatchPost = 0;
    function slice() {
      if (!running || !sim) return;
      const t0 = performance.now();
      let now = t0;
      if (limit) {
        if (budget(now) > 2.5e6) { rtT = now - 50; rtC = total; } // simulação lenta: não acumula atraso
        if (budget(now) <= 0) { track(now); setTimeout(schedule, 2); return; }
      }
      do {
        const t1 = now;
        if (recording()) {
          for (let i = 0; i < inner; i++) { const n = batch(); for (let j = 0; j < n; j++) cycleRec(); sampleOnce(); }
        } else {
          for (let i = 0; i < inner; i++) {
            const n = batch();
            if (vga) vgaRun(n); else sim.run(n);
            total += n;
            sampleOnce();
          }
        }
        now = performance.now();
        // ajusta o tamanho do lote para ~2 ms entre leituras do relógio
        const dt = now - t1;
        if (dt < 1 && inner < 4096) inner *= 2; else if (dt > 4 && inner > 1) inner >>= 1;
      } while (now - t0 < 14 && !(limit && budget(now) <= 0));
      track(now);
      schedule();
    }

    function resetSim() {
      sim.init(); total = 0; rateWin.length = 0; cnt.fill(0); samples = 0; resetWave();
      if (vga) { vga.dec.reset(); vga.sampler.state.prev = 0; vga.sampler.state.phase = 0; vga.cycles = vga.samples = 0; }
    }
    function refreshAll() { post(); postVga(true); postWatch(true); postSchem(true); postConsole(true); postSets(true); }

    // ---------- modo embutido: leituras e execução determinística ----------
    const OUTS = ['LEDR', 'HEX0', 'HEX1', 'HEX2', 'HEX3', 'HEX4', 'HEX5'];
    let outProbe = null;
    function readOuts() {
      if (!outProbe) {
        const names = OUTS.filter(n => sim.outputs[n]);
        outProbe = { names, probe: names.length ? sim.makeProbe(names.map(n => sim.outputs[n])) : null };
      }
      const r = {};
      for (const n of OUTS) r[n] = null;
      if (outProbe.probe) {
        const o = outProbe.probe.read();
        outProbe.names.forEach((n, j) => { r[n] = o[outProbe.probe.layout[j].off] >>> 0; });
      }
      return r;
    }
    function readSignals(names) {
      const w = buildWatch(names || []);
      readWatchInto(w, w.cur);
      const found = new Set(w.items.map(it => it.name));
      return {
        valores: w.items.map(it => ({ nome: it.name, largura: it.width, palavras: Array.from(w.cur.subarray(it.off, it.off + it.words), x => x >>> 0) })),
        naoEncontrados: (names || []).filter(n => !found.has(n)),
      };
    }
    const MAX_CICLOS = 2e9;
    function ciclosValidos(n) {
      if (n === undefined || n === null) return 0;
      if (!Number.isInteger(n) || n < 0 || n > MAX_CICLOS) throw new Error(`"ciclos" precisa ser um inteiro entre 0 e ${MAX_CICLOS}.`);
      return n;
    }
    function setInputs(ent) {
      const avisos = [];
      for (const [k, v] of Object.entries(ent || {})) {
        if (k === 'CLOCK_50') { avisos.push('CLOCK_50 é controlado pelo simulador e foi ignorado.'); continue; }
        if (!sim.inputs[k]) { avisos.push(`O módulo top não tem a entrada ${k}.`); continue; }
        if (!Number.isInteger(v) || v < 0) throw new Error(`Valor inválido para ${k}: use um inteiro não negativo.`);
        sim.setInput(k, v);
      }
      sim.settle();
      return avisos;
    }
    function handleReq(m) {
      if (!sim) throw new Error('Nenhum circuito carregado (use carregarProjeto).');
      switch (m.op) {
        case 'pausar':
          running = false; refreshAll();
          return { ciclos: total };
        case 'reiniciar':
          resetSim(); refreshAll();
          return { ciclos: total };
        case 'avancar': {
          const n = ciclosValidos(m.ciclos);
          running = false;
          if (hasClock) advance(n); else sim.settle();
          refreshAll();
          return { ciclos: total };
        }
        case 'saidas':
          return { ciclos: total, saidas: readOuts() };
        case 'sinais':
          return Object.assign({ ciclos: total }, readSignals(m.nomes));
        case 'vetores': {
          const vs = m.vetores;
          running = false;
          for (const v of vs) ciclosValidos(v.ciclos); // valida tudo antes de começar
          if (m.reiniciar) {
            resetSim();
            const d = {};
            if (sim.inputs.SW) d.SW = 0;
            if (sim.inputs.KEY) d.KEY = (1 << sim.inputs.KEY.width) - 1; // botões soltos
            setInputs(d);
          }
          const resultados = [];
          for (const v of vs) {
            const avisos = setInputs(v.entradas);
            const n = v.ciclos || 0;
            if (hasClock && n > 0) advance(n);
            else if (!hasClock && n > 0) avisos.push('O módulo não tem CLOCK_50: os ciclos foram ignorados (só a lógica combinacional).');
            resultados.push({ ciclos: total, saidas: readOuts(), sinais: v.sinais && v.sinais.length ? readSignals(v.sinais) : null, avisos });
          }
          refreshAll();
          return { resultados };
        }
        default:
          throw new Error('Operação desconhecida: ' + m.op);
      }
    }

    self.onmessage = (ev) => {
      const m = ev.data;
      try {
        switch (m.type) {
          case 'load': {
            running = false;
            sim = null;
            const t0 = performance.now();
            const s = Core.compile(JSON.parse(m.json), { top: m.top });
            for (const [k, v] of Object.entries(m.inputs || {})) s.setInput(k, v);
            s.init();
            sim = s; total = 0; rateWin.length = 0;
            hasClock = !!sim.inputs.CLOCK_50;
            setupBoard();
            setupVga();
            watch = null; wave.buf = null; swatch = null; sets.clear(); replay = null; outProbe = null;
            const ports = {};
            for (const [k, v] of Object.entries(sim.inputs)) ports[k] = { dir: 'input', width: v.width };
            for (const [k, v] of Object.entries(sim.outputs)) ports[k] = { dir: 'output', width: v.length };
            postMessage({
              type: 'loaded', seq: m.seq, ports, groups: map.groups, stats: sim.stats, warnings: sim.warnings, hasClock,
              vga: vga ? { pclk: vga.pclk ? vga.pclk.name : null, widths: vga.widths } : null, prints: sim.printFormats.length,
              ms: performance.now() - t0, signals: sim.signals.map(x => ({ name: x.name, width: x.width })),
              // ROMs automáticas do Yosys ficam de fora
              memories: sim.memories.filter(x => !x.name.includes('$')).map(x => ({ name: x.name, width: x.width, size: x.size })),
            });
            post();
            postVga(true);
            break;
          }
          case 'input':
            if (!sim) break;
            sim.setInput(m.name, m.value);
            if (!running) { sim.settle(); post(); postWatch(true); postSchem(true); }
            break;
          case 'run':
            if (!sim) break;
            if (!hasClock) { post(); break; }
            if (!running) { running = true; rateWin.length = 0; lastPost = 0; cnt.fill(0); samples = 0; rtReset(); schedule(); }
            break;
          case 'watch':
            if (!sim) break;
            setupWatch(m.names);
            postWatch(true); postSchem(true);
            break;
          case 'watchSet':
            if (!sim) break;
            if (m.names && m.names.length) sets.set(m.set, buildWatch(m.names)); else sets.delete(m.set);
            postSets(true);
            break;
          case 'schemReplay':
            setupReplay(m);
            postSchem(true);
            break;
          case 'schemWatch':
            if (!sim) break;
            swatch = m.names && m.names.length ? buildWatch(m.names) : null;
            if (!m.names || !m.names.length) replay = null;
            postSchem(true);
            break;
          case 'wave':
            wave.on = !!m.on;
            if (m.depth) wave.depth = Math.max(16, Math.min(65536, m.depth | 0));
            resetWave();
            postWatch(true); postSchem(true);
            break;
          case 'limit':
            limit = !!m.on; rtReset(); rateWin.length = 0;
            break;
          case 'pause':
            running = false; post(); postVga(true); postWatch(true); postSchem(true); postConsole(true); postSets(true);
            break;
          case 'step':
            if (!sim) break;
            running = false;
            advance(m.cycles || 1);
            post(); postVga(true); postWatch(true); postSchem(true); postConsole(true); postSets(true);
            break;
          case 'stepFrame': {
            // avança até o próximo pulso de VS (no máximo 4 milhões de ciclos)
            if (!sim || !vga) break;
            running = false;
            const f0 = vga.dec.state.frames;
            let left = 4000000;
            while (vga.dec.state.frames === f0 && left > 0) { advance(CHUNK); left -= CHUNK; }
            post(); postVga(true); postWatch(true); postSchem(true); postConsole(true); postSets(true);
            if (vga.dec.state.frames === f0) postMessage({ type: 'note', text: 'Nenhum pulso de VS em 4 milhões de ciclos: o monitor não recebeu um quadro completo.' });
            break;
          }
          case 'reset':
            if (!sim) break;
            resetSim();
            refreshAll();
            break;
          case 'req': {
            // pedidos do modo embutido: sempre respondidos com o mesmo número (req)
            let out;
            try { out = Object.assign({ ok: true }, handleReq(m)); }
            catch (e) { out = { ok: false, erro: String((e && e.message) || e) }; }
            postMessage(Object.assign({ type: 'res', req: m.req }, out));
            break;
          }
        }
      } catch (e) {
        running = false;
        postMessage({ type: 'error', seq: m.type === 'load' ? m.seq : undefined, message: String((e && e.message) || e), unsupported: e && e.unsupported });
      }
    };
  }

  function blobWorker(code) {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    return new Worker(url); // worker "clássico": o tipo module não funciona em file://
  }

  window.DE0Workers = {
    YOSYS_URL,
    createSynth: () => blobWorker(`(${synthWorkerMain})(${JSON.stringify(YOSYS_URL)});`),
    createSim: () => blobWorker(`${DE0SimCore}\n${DE0Vga}\n(${simWorkerMain})(DE0SimCore(), DE0Vga());`),
  };
})();
