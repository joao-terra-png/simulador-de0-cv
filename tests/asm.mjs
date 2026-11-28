// Testes do montador RV32I e do fluxo .asm -> .hex. Uso: node tests/asm.mjs
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, Asm, Dis, loadProject } from './lib/load.mjs';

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

console.log('• desmontador (ida e volta pelo montador)');
{
  const prog = `.text
inicio:
  add t0, t1, t2
  sub a0, a1, a2
  sll s0, s1, s2
  slt t3, t4, t5
  sltu a3, a4, a5
  xor a6, a7, s3
  srl s4, s5, s6
  sra s7, s8, s9
  or s10, s11, t6
  and ra, sp, gp
  addi tp, t0, -2048
  slti t1, t2, 2047
  sltiu t2, t3, 5
  xori t3, t4, -1
  ori t4, t5, 0x7f
  andi t5, t6, 255
  slli a0, a0, 31
  srli a1, a1, 1
  srai a2, a2, 7
  lb a0, -1(sp)
  lh a1, 2(sp)
  lw a2, 2040(sp)
  lbu a3, 0(a0)
  lhu a4, -2(a0)
  sb a0, 3(sp)
  sh a1, -6(sp)
  sw a2, 1024(sp)
  beq a0, a1, inicio
  bne a0, zero, fim
  blt t0, t1, inicio
  bge t0, t1, fim
  bltu t0, t1, inicio
  bgeu t0, t1, fim
  jal ra, fim
  jalr ra, 8(t0)
  lui a0, 0xfffff
  auipc a1, 0x12345
  li a0, -5
  mv a1, a0
  nop
  ret
  ecall
  ebreak
fim:
  j inicio
`;
  const r = Asm.build(prog);
  const D = Dis();
  const bad = [];
  const word = (m, a) => (m[a] | m[a + 1] << 8 | m[a + 2] << 16 | m[a + 3] << 24) >>> 0;
  for (let pc = 0; pc < r.textEnd; pc += 4) {
    const w = word(r.mem, pc);
    const txt = D.disasm(w, pc).text;
    const again = Asm.build('.text\n' + txt + '\n', { text: pc, data: pc + 0x1000, mem: pc + 0x2000 });
    const w2 = again.errors.length ? null : word(again.mem, pc);
    if (w2 !== w) bad.push(`0x${pc.toString(16)}: ${w.toString(16)} -> "${txt}" -> ${w2 === null ? again.errors[0].msg : w2.toString(16)}`);
  }
  ok(r.errors.length === 0 && bad.length === 0, bad.length ? `divergências: ${bad.slice(0, 4).join(' | ')}` : `${r.textEnd / 4} instruções desmontadas e remontadas sem diferença`);
  ok(D.disasm(0x00a00513, 0).text === 'li a0, 10' && D.disasm(0x0000006f, 0x24).text === 'j 0x24' && D.disasm(0xffffffff, 0).bad === true, 'pseudo-instruções e palavra inválida');
}

console.log(falhas ? `\n${falhas} verificação(ões) falharam.` : '\nMontador OK.');
process.exit(falhas ? 1 : 0);
