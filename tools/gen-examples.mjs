// Gera js/examples.js a partir da pasta exemplos/ (para funcionar também em file://).
// Uso: node tools/gen-examples.mjs   (os testes conferem se está atualizado)
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const TITLES = {
  '01-portas': '01 · Portas lógicas',
  '02-decodificador': '02 · Decodificador de 7 segmentos',
  '03-somador': '03 · Somador (com módulos)',
  '04-contador': '04 · Contador',
  '05-semaforo': '05 · Semáforo (máquina de estados)',
  '06-vga': '06 · Vídeo VGA',
};

export function build() {
  const out = {};
  for (const name of readdirSync(join(root, 'exemplos')).sort()) {
    const dir = join(root, 'exemplos', name);
    if (!statSync(dir).isDirectory()) continue;
    const files = {};
    const walk = (d, rel) => {
      for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (e.isDirectory()) walk(join(d, e.name), rel + e.name + '/');
        else files[rel + e.name] = readFileSync(join(d, e.name), 'utf8').replace(/\r\n/g, '\n');
      }
    };
    walk(dir, '');
    out[name] = { title: TITLES[name] || name, files };
  }
  return '// Gerado por tools/gen-examples.mjs a partir de exemplos/. Não edite à mão.\nwindow.DE0Examples = ' + JSON.stringify(out, null, 1) + ';\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(join(root, 'js/examples.js'), build());
  console.log('js/examples.js atualizado');
}
