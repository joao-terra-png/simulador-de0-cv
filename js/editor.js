/*
 * Editor de código leve: <textarea> (texto, cursor, desfazer, acessibilidade nativos)
 * sobre um <pre> com destaque de sintaxe, números de linha e marcadores de erro.
 */
(function () {
  'use strict';
  const LH = 20; // altura da linha em px (igual no CSS)
  const esc = s => s.replace(/[&<>]/g, c => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));

  const SV_KW = new Set(('module endmodule macromodule input output inout wire reg logic tri supply0 supply1 integer real time parameter localparam defparam ' +
    'assign deassign always always_ff always_comb always_latch begin end if else case casez casex endcase default for while repeat forever do ' +
    'initial final function endfunction task endtask posedge negedge edge or and nand nor xor xnor not buf generate endgenerate genvar ' +
    'typedef enum struct packed union unique unique0 priority signed unsigned bit byte int shortint longint shortreal package endpackage import export ' +
    'interface endinterface modport return automatic static const var void break continue inside wait fork join join_any join_none disable ' +
    'specify endspecify class endclass extends virtual string program endprogram clocking endclocking property endproperty assert assume cover').split(' '));
  const SV_TYPES = new Set('wire reg logic integer bit byte int shortint longint real time tri'.split(' '));
  const RV_REGS = new Set(['zero', 'ra', 'sp', 'gp', 'tp', 'fp', ...Array.from({ length: 32 }, (_, i) => 'x' + i), ...Array.from({ length: 7 }, (_, i) => 't' + i),
    ...Array.from({ length: 12 }, (_, i) => 's' + i), ...Array.from({ length: 8 }, (_, i) => 'a' + i)]);

  // cada linha recebe a própria <span> (o texto é dividido em linhas depois)
  const wrap = (cls, t) => t.split('\n').map(p => (p ? `<span class="${cls}">${p}</span>` : '')).join('\n');
  function highlightSV(src) {
    const re = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?)|(`[A-Za-z_]\w*)|(\$[A-Za-z_]\w*)|(\d*'[sS]?[bBoOdDhH][0-9a-fA-FxXzZ_?]+|\b\d[\d_]*(?:\.\d+)?\b)|([A-Za-z_]\w*)/g;
    let out = '', last = 0, m;
    while ((m = re.exec(src))) {
      out += esc(src.slice(last, m.index));
      const t = esc(m[0]);
      if (m[1]) out += wrap('cm', t);
      else if (m[2]) out += wrap('st', t);
      else if (m[3]) out += wrap('di', t);
      else if (m[4]) out += wrap('sy', t);
      else if (m[5]) out += wrap('nu', t);
      else if (SV_TYPES.has(m[6])) out += wrap('ty', t);
      else if (SV_KW.has(m[6])) out += wrap('kw', t);
      else out += t;
      last = re.lastIndex;
    }
    return out + esc(src.slice(last));
  }
  function highlightAsm(src) {
    return src.split('\n').map(line => {
      const ci = line.search(/#|\/\//);
      const code = ci >= 0 ? line.slice(0, ci) : line, com = ci >= 0 ? line.slice(ci) : '';
      let out = '', first = true;
      const re = /([A-Za-z_.$][\w.$]*\s*:)|(\.[A-Za-z_]\w*)|("(?:\\.|[^"\\])*")|(-?0x[0-9a-fA-F]+|-?0b[01]+|-?\b\d+\b)|(%(?:hi|lo))|([A-Za-z_][\w.]*)/g;
      let last = 0, m;
      while ((m = re.exec(code))) {
        out += esc(code.slice(last, m.index));
        const t = esc(m[0]);
        if (m[1]) out += `<span class="lb">${t}</span>`;
        else if (m[2]) { out += `<span class="di">${t}</span>`; first = false; }
        else if (m[3]) out += `<span class="st">${t}</span>`;
        else if (m[4]) out += `<span class="nu">${t}</span>`;
        else if (m[5]) out += `<span class="sy">${t}</span>`;
        else if (RV_REGS.has(m[6].toLowerCase())) out += `<span class="ty">${t}</span>`;
        else if (first) { out += `<span class="kw">${t}</span>`; first = false; }
        else out += t;
        last = re.lastIndex;
      }
      out += esc(code.slice(last));
      return out + (com ? `<span class="cm">${esc(com)}</span>` : '');
    }).join('\n');
  }
  function highlightHex(src) {
    return src.split('\n').map(line => {
      const ci = line.indexOf('//');
      const code = ci >= 0 ? line.slice(0, ci) : line, com = ci >= 0 ? line.slice(ci) : '';
      return esc(code).replace(/(@[0-9a-fA-F]+)/g, '<span class="lb">$1</span>').replace(/\b([0-9a-fA-FxXzZ_]+)\b/g, (s, w) => (/^[0-9a-fA-F_]+$/.test(w) ? `<span class="nu">${w}</span>` : w)) +
        (com ? `<span class="cm">${esc(com)}</span>` : '');
    }).join('\n');
  }
  function langOf(path) {
    if (/\.(sv|v|svh|vh)$/i.test(path)) return 'sv';
    if (/\.(asm|s)$/i.test(path)) return 'asm';
    if (/\.(hex|mem)$/i.test(path)) return 'hex';
    return 'text';
  }
  function highlight(src, lang) {
    if (lang === 'sv') return highlightSV(src);
    if (lang === 'asm') return highlightAsm(src);
    if (lang === 'hex') return highlightHex(src);
    return esc(src);
  }

  function createEditor(host, opts) {
    opts = opts || {};
    host.innerHTML = `
      <div class="ed">
        <div class="ed-gutter" aria-hidden="true"><div class="ed-gutter-inner"></div></div>
        <div class="ed-main">
          <pre class="ed-hl" aria-hidden="true"><code></code></pre>
          <textarea class="ed-ta" wrap="off" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-describedby="ed-help"></textarea>
        </div>
      </div>
      <p id="ed-help" class="visually-hidden">Tab indenta; para sair do editor com o teclado, aperte Esc e depois Tab. Ctrl+S salva.</p>`;
    const ta = host.querySelector('.ed-ta'), pre = host.querySelector('.ed-hl'), code = pre.querySelector('code');
    const gutter = host.querySelector('.ed-gutter'), gin = host.querySelector('.ed-gutter-inner');
    let lang = 'text', markers = new Map(), raf = 0, escaped = false, readOnly = false;

    function render() {
      raf = 0;
      const text = ta.value;
      const html = highlight(text, lang).split('\n');
      const n = html.length;
      let out = '';
      for (let i = 0; i < n; i++) {
        const mk = markers.get(i + 1);
        out += `<div class="l${mk ? ' l-' + mk.level : ''}">${html[i] || ' '}</div>`;
      }
      code.innerHTML = out + '<div class="l"> </div>';
      let g = '';
      for (let i = 1; i <= n; i++) {
        const mk = markers.get(i);
        g += mk ? `<div class="g g-${mk.level}" title="${esc(mk.msg).replace(/"/g, '&quot;')}">${i}</div>` : `<div class="g">${i}</div>`;
      }
      gin.innerHTML = g;
      sync();
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(render); };
    function sync() {
      pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft;
      gin.style.transform = `translateY(${-ta.scrollTop}px)`;
    }
    function insert(text) {
      ta.focus();
      if (!document.execCommand || !document.execCommand('insertText', false, text)) ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
    function lineStart(pos) { return ta.value.lastIndexOf('\n', pos - 1) + 1; }

    ta.addEventListener('input', () => { schedule(); if (opts.onChange) opts.onChange(ta.value); });
    ta.addEventListener('scroll', sync);
    ta.addEventListener('keyup', () => opts.onCursor && opts.onCursor(cursor()));
    ta.addEventListener('click', () => opts.onCursor && opts.onCursor(cursor()));
    ta.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); if (opts.onSave) opts.onSave(); return; }
      if (e.key === 'Escape') { escaped = true; return; }
      if (readOnly) return;
      if (e.key === 'Tab' && !escaped && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        const s = ta.selectionStart, en = ta.selectionEnd;
        if (s === en && !e.shiftKey) { insert('  '); return; }
        // indenta / desindenta as linhas selecionadas
        const a = lineStart(s), lines = ta.value.slice(a, en).split('\n');
        const changed = lines.map(l => (e.shiftKey ? l.replace(/^( {1,2}|\t)/, '') : '  ' + l)).join('\n');
        ta.setSelectionRange(a, en);
        insert(changed);
        ta.setSelectionRange(a, a + changed.length);
        return;
      }
      escaped = false;
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const s = ta.selectionStart, a = lineStart(s);
        const indent = ta.value.slice(a, s).match(/^[ \t]*/)[0];
        const extra = /\b(begin|case[zx]?|module|function|task|generate)\b[^\n]*$|[({]\s*$/.test(ta.value.slice(a, s)) && lang === 'sv' ? '  ' : '';
        e.preventDefault();
        insert('\n' + indent + extra);
      }
    });
    new ResizeObserver(() => sync()).observe(ta);

    function cursor() {
      const p = ta.selectionStart, before = ta.value.slice(0, p);
      const line = before.split('\n').length, col = p - before.lastIndexOf('\n');
      return { line, col };
    }

    return {
      textarea: ta,
      setDoc(text, path, ro) {
        lang = langOf(path || '');
        readOnly = !!ro;
        ta.readOnly = readOnly;
        ta.value = text;
        ta.setAttribute('aria-label', `Editor de código: ${path || 'sem arquivo'}`);
        ta.scrollTop = 0; ta.scrollLeft = 0;
        ta.setSelectionRange(0, 0);
        render();
      },
      getText: () => ta.value,
      setMarkers(list) {
        markers = new Map();
        for (const m of list || []) {
          const prev = markers.get(m.line);
          if (!prev || (prev.level !== 'error' && m.level === 'error')) markers.set(m.line, { level: m.level, msg: m.msg });
          else prev.msg += '\n' + m.msg;
        }
        render();
      },
      gotoLine(line, col) {
        const lines = ta.value.split('\n');
        line = Math.max(1, Math.min(lines.length, line | 0));
        let pos = 0;
        for (let i = 0; i < line - 1; i++) pos += lines[i].length + 1;
        pos += Math.max(0, Math.min(lines[line - 1].length, (col || 1) - 1));
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(pos, pos);
        ta.scrollTop = Math.max(0, (line - 1) * LH - ta.clientHeight / 3);
        sync();
        if (opts.onCursor) opts.onCursor(cursor());
      },
      focus: () => ta.focus(),
      cursor,
    };
  }

  window.DE0Editor = { createEditor, highlight, langOf };
})();
