// Carrega o núcleo do simulador (script clássico do navegador) no Node.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runYosys } from '@yowasp/yosys';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const ROOT = root;
export const Core = new Function(readFileSync(root + 'sim/core.js', 'utf8') + '\nreturn DE0SimCore;')()();
export const Vga = new Function(readFileSync(root + 'sim/vga.js', 'utf8') + '\nreturn DE0Vga;')()();
export const Asm = new Function(readFileSync(root + 'sim/rvasm.js', 'utf8') + '\nreturn DE0RvAsm;')()();
export const Dis = new Function(readFileSync(root + 'sim/rvdis.js', 'utf8') + '\nreturn DE0RvDis;')();
// js/project.js (código da interface) carregado com um "window" falso
const fakeWindow = {};
new Function('window', readFileSync(root + 'js/zip.js', 'utf8'))(fakeWindow);
new Function('window', readFileSync(root + 'js/project.js', 'utf8'))(fakeWindow);
export const Project = Object.assign({}, fakeWindow.DE0Project, { normPath: fakeWindow.DE0Project.normPath });
// files: { caminho: texto | {text, lastModified} }
export function loadProject(files, name = 'teste') {
  const entries = Object.entries(files).map(([path, v]) => (typeof v === 'string'
    ? { path, text: v, lastModified: 0, size: v.length }
    : { path, text: v.text, lastModified: v.lastModified || 0, size: v.text.length }));
  return new Project.Project(name, entries, { source: 'example' });
}

const dec = new TextDecoder();
const strip = s => s.replace(/\x1b\[[0-9;]*m/g, '');

// files: { 'caminho/arquivo.sv': 'conteúdo' } -> árvore aninhada do YoWASP
function tree(files) {
  const t = {};
  for (const [p, c] of Object.entries(files)) {
    const parts = p.split('/');
    let d = t;
    for (const part of parts.slice(0, -1)) d = d[part] ||= {};
    d[parts.at(-1)] = c;
  }
  return t;
}

export async function synth(files, top, { defines = ['SIM'], sources = null } = {}) {
  const srcs = sources || Object.keys(files).filter(f => /\.s?v$/i.test(f));
  const dirs = [...new Set(srcs.map(f => f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '.'))];
  const script = Core.yosysScript({ files: srcs, top, defines, includeDirs: dirs });
  // mesmo pré-processamento da interface (chamadas só de simulação)
  const prepared = {};
  for (const [p, c] of Object.entries(files)) prepared[p] = /\.(sv|v|svh|vh)$/i.test(p) && typeof c === 'string' ? Core.prepareSource(c).text : c;
  let log = '';
  try {
    const out = await runYosys(['-q', '-p', script], tree(prepared), {
      stdout: b => { if (b) log += dec.decode(b); }, stderr: b => { if (b) log += dec.decode(b); },
    });
    const raw = out['out.json'];
    return { json: JSON.parse(typeof raw === 'string' ? raw : dec.decode(raw)), log: strip(log) };
  } catch (e) {
    const err = new Error('Yosys falhou:\n' + strip(log || String(e)));
    throw err;
  }
}
