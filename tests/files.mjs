// Testes do gerenciador de arquivos: .zip, nomes de arquivo e operações em memória.
// Uso: node tests/files.mjs
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zlib from 'node:zlib';
import { ROOT, loadProject, Project } from './lib/load.mjs';

let falhas = 0;
const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) falhas++; };

const g = {};
new Function('window', 'globalThis', readFileSync(join(ROOT, 'js/zip.js'), 'utf8'))(g, g);
const { makeZip, crc32 } = g.DE0Zip;

console.log('• .zip');
const enc = new TextEncoder();
ok(crc32(enc.encode('123456789')) === 0xCBF43926, 'CRC-32 de "123456789" = CBF43926');
if (zlib.crc32) ok(crc32(enc.encode('módulo top ✓')) === zlib.crc32(enc.encode('módulo top ✓')), 'CRC-32 igual ao do zlib do Node');
const files = [
  { path: 'top.sv', data: 'module top(output [9:0] LEDR);\n  assign LEDR = 10\'h155;\nendmodule\n' },
  { path: 'examples/snake.asm', data: '# comentário com acentuação: ção\n.text\nfim: j fim\n' },
  { path: 'riscv.hex', data: '@00000000\n0000006F\n' },
];
const zip = makeZip(files);
ok(zip[0] === 0x50 && zip[1] === 0x4b && zip[2] === 3 && zip[3] === 4, 'começa com o cabeçalho PK\\3\\4');
const dir = mkdtempSync(join(tmpdir(), 'de0cv-zip-'));
try {
  writeFileSync(join(dir, 'p.zip'), zip);
  // extrai com uma ferramenta externa (tar do Windows/BSD ou unzip)
  const tools = [['C:/Windows/System32/tar.exe', ['-xf', 'p.zip']], ['unzip', ['-q', 'p.zip']], ['bsdtar', ['-xf', 'p.zip']]];
  let used = null;
  for (const [cmd, args] of tools) {
    if (cmd.includes(':') && !existsSync(cmd)) continue;
    try { execFileSync(cmd, args, { cwd: dir, stdio: 'pipe' }); used = cmd; break; } catch { /* tenta a próxima */ }
  }
  if (used) {
    const same = files.every(f => readFileSync(join(dir, f.path), 'utf8') === f.data);
    ok(same, `extraído por ${used.replace(/^.*\//, '')}: os 3 arquivos (com pasta e acentos) idênticos`);
  } else console.log('  (nenhum descompactador disponível: extração externa pulada)');
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log('• nomes de arquivo');
const N = Project.normPath;
ok(N(' ./src\\cpu.sv ') === 'src/cpu.sv', 'normaliza "./src\\cpu.sv" -> "src/cpu.sv"');
for (const bad of ['', '../fora.sv', 'a/../b.sv', 'pasta/', 'a:b.sv', 'x?.sv']) {
  let threw = false; try { N(bad); } catch { threw = true; }
  ok(threw, `recusa ${JSON.stringify(bad)}`);
}

console.log('• operações em memória');
{
  const p = loadProject({ 'top.sv': 'module top(input [9:0] SW, output [9:0] LEDR); assign LEDR = SW; endmodule\n' }, 'teste');
  globalThis.window = { DE0Zip: g.DE0Zip };
  ok(p.persist === 'memory', 'projeto sem pasta fica "no navegador"');
  await p.writeFile('alu.sv', 'module alu(input [3:0] a, b, output [3:0] y); assign y = a + b; endmodule\n');
  ok(p.files.has('alu.sv') && p.candidates.includes('alu') && p.sources.includes('alu.sv'), 'novo arquivo entra nas fontes e na lista de módulos');
  await p.renameFile('alu.sv', 'rtl/soma.sv');
  ok(!p.files.has('alu.sv') && p.files.has('rtl/soma.sv') && p.sources.includes('rtl/soma.sv'), 'renomear para outra pasta');
  let dup = false; try { await p.renameFile('rtl/soma.sv', 'top.sv'); } catch { dup = true; }
  ok(dup, 'renomear para um nome que já existe é recusado');
  await p.writeFile('tb_top.sv', 'module tb_top; endmodule\n');
  ok(p.testbenchFiles.has('tb_top.sv') && !p.sources.includes('tb_top.sv'), 'testbench criado é reconhecido e ignorado');
  await p.deleteFile('rtl/soma.sv');
  ok(!p.files.has('rtl/soma.sv') && !p.candidates.includes('alu'), 'excluir tira o arquivo e o módulo');
  ok(p.modified === true, 'projeto marcado como modificado');
  const z = p.zip();
  ok(z.length > 100 && new TextDecoder().decode(z).includes('tb_top.sv'), '.zip do projeto contém os arquivos atuais');
}

console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nArquivos OK.');
process.exit(falhas ? 1 : 0);
