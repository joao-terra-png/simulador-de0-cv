// Testes do montador RV32I e do fluxo .asm -> .hex. Uso: node tests/asm.mjs
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, Asm, loadProject } from './lib/load.mjs';

let falhas = 0;
const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) falhas++; };
const rd = p => readFileSync(join(ROOT, p), 'utf8');
const norm = s => s.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
const LAB10 = 'labs/10-riscv-multi-vga-lbsb/';

console.log('• cópia literal do montador do "Simulador VGA RISC-V.html"');
const htmlPath = join(ROOT, 'Simulador VGA RISC-V.html');
if (existsSync(htmlPath)) {
  const html = readFileSync(htmlPath, 'utf8');
  const a = html.indexOf('// ===================== montador (assembler) ====================='), b = html.indexOf('// ===================== máquina');
  const orig = html.slice(a, b).trimEnd().replace('const TEXT0=0,DATA0=0x200,MEM=1024;', 'let TEXT0=0,DATA0=0x200,MEM=1024;');
  const mine = rd('sim/rvasm.js');
  const copy = mine.slice(mine.indexOf('//@@INICIO@@\n') + 13, mine.indexOf('\n//@@FIM@@'));
  ok(copy === orig, 'sim/rvasm.js contém o montador original sem mudanças (só TEXT0/DATA0/MEM viraram let)');
} else console.log('  (HTML de referência ausente: verificação pulada)');

console.log('• comparação com saídas do GNU toolchain (riscv64-unknown-elf-as/objcopy)');
if (existsSync(join(ROOT, LAB10 + 'riscv.asm'))) {
  const ld = Asm.parseLd(rd(LAB10 + 'riscv.ld'));
  ok(ld.text === 0 && ld.data === 0x200 && ld.mem === 1024 && ld.from === 'riscv.ld', `riscv.ld do lab 10: .text 0x${ld.text.toString(16)}, .data 0x${ld.data.toString(16)}, ${ld.mem} bytes`);
  const r = Asm.build(rd(LAB10 + 'riscv.asm'), ld);
  ok(r.errors.length === 0 && norm(r.hex) === norm(rd(LAB10 + 'riscv.hex')), 'lab 10: riscv.asm -> riscv.hex idêntico ao gerado pelo objcopy');
}
if (existsSync(join(ROOT, 'labs/06-riscv-mono-leds/fibo.asm'))) {
  const rom = [...rd('labs/06-riscv-mono-leds/rom.sv').matchAll(/ROM\[\s*(\d+)\]\s*=\s*32'h([0-9a-fA-F]+)/g)].map(m => parseInt(m[2], 16));
  const r = Asm.build(rd('labs/06-riscv-mono-leds/fibo.asm'));
  const words = [];
  for (let i = 0; i < rom.length; i++) words.push((r.mem[4 * i] | r.mem[4 * i + 1] << 8 | r.mem[4 * i + 2] << 16 | r.mem[4 * i + 3] << 24) >>> 0);
  ok(rom.length === 11 && words.every((w, i) => w === rom[i]), `lab 06: fibo.asm bate com as ${rom.length} instruções da rom.sv`);
}

console.log('• linker script');
{
  const ld = Asm.parseLd('MEMORY {\n  rom (rx) : ORIGIN = 0x0, LENGTH = 256\n  ram (rw) : ORIGIN = 0x100, LENGTH = 1K\n}\nSECTIONS { .text : { *(.text) } > rom\n .data : { *(.data) } > ram }');
  ok(ld.text === 0 && ld.data === 0x100 && ld.mem === 0x100 + 1024, `regiões com K: .data 0x${ld.data.toString(16)}, memória ${ld.mem} bytes`);
  const r = Asm.build('.text\n la a0, buf\nfim: j fim\n.data\nbuf: .word 0x12345678\n', ld);
  ok(r.errors.length === 0 && /^@00000000\n10000513 /.test(r.hex) && /@00000040\n12345678/.test(r.hex), 'la usa a nova origem (addi a0, x0, 0x100) e o .hex começa em @00000040');
  const r2 = Asm.build('.text\n nop\n', Asm.parseLd(''));
  ok(r2.layout.data === 0x200, 'sem riscv.ld: padrão .data em 0x200');
}

console.log('• erros do montador');
{
  const r = Asm.build('.text\n addi t0, t0, 1\n mul t0, t1, t2\n lw t0, 5000(t1)\n');
  ok(r.errors.length === 2 && r.errors[0].line === 3 && /desconhecida/.test(r.errors[0].msg) && r.errors[1].line === 4 && /12 bits/.test(r.errors[1].msg),
    `linhas e mensagens: ${r.errors.map(e => e.line + ': ' + e.msg).join(' | ')}`);
}

console.log('• decisão automática riscv.asm -> riscv.hex (como na interface)');
if (existsSync(join(ROOT, LAB10 + 'riscv.asm'))) {
  const files = name => Object.fromEntries(['top.sv', 'mem.sv', 'riscv.asm', 'riscv.ld', 'riscv.hex'].map(f => [f, { text: rd(LAB10 + f), lastModified: 1000 }]));
  let p = loadProject(files());
  let prog = p.prepareProgram('auto', Asm);
  ok(prog && prog.level === 'ok' && !prog.hex, `hex igual ao .asm: ${prog && prog.note}`);
  const f2 = files(); f2['riscv.asm'] = { text: f2['riscv.asm'].text.replace('lb t0, 0(a0)', 'lbu t0, 0(a0)'), lastModified: 2000 };
  prog = loadProject(f2).prepareProgram('auto', Asm);
  ok(prog && prog.hex && /desatualizado/.test(prog.note) && prog.target === 'riscv.hex', `.asm mais novo: ${prog && prog.note}`);
  const f3 = files(); delete f3['riscv.hex'];
  prog = loadProject(f3).prepareProgram('auto', Asm);
  ok(prog && prog.hex && /não existe/.test(prog.note), `sem .hex: ${prog && prog.note}`);
  const f4 = files(); f4['riscv.hex'] = { text: '@0\n00000013\n', lastModified: 3000 };
  prog = loadProject(f4).prepareProgram('auto', Asm);
  ok(prog && !prog.hex && prog.level === 'warning', `.hex mais novo e diferente: ${prog && prog.note}`);
  const f5 = files(); f5['examples/snake.asm'] = { text: rd(LAB10 + 'examples/snake.asm'), lastModified: 1 };
  prog = loadProject(f5).prepareProgram('examples/snake.asm', Asm);
  ok(prog && prog.hex && prog.target === 'riscv.hex' && prog.ldPath === 'riscv.ld', `programa escolhido: ${prog && prog.note}`);
  const f6 = files(); f6['riscv.asm'] = { text: '.text\n foo t0\n', lastModified: 5000 };
  prog = loadProject(f6).prepareProgram('auto', Asm);
  ok(prog && prog.level === 'error' && prog.errors[0].line === 2, `erro de montagem: ${prog && prog.note}`);
}

console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nMontador OK.');
process.exit(falhas ? 1 : 0);
