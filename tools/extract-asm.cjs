// Copia literalmente o montador do "Simulador VGA RISC-V.html" para sim/rvasm.js
// (entre os marcadores). Uso: node tools/extract-asm.cjs
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'Simulador VGA RISC-V.html'), 'utf8');
const A = '// ===================== montador (assembler) =====================';
const B = '// ===================== máquina';
const a = html.indexOf(A), b = html.indexOf(B);
if (a < 0 || b < 0) throw new Error('marcadores não encontrados no HTML');
let body = html.slice(a, b).trimEnd();
const fixed = body.replace('const TEXT0=0,DATA0=0x200,MEM=1024;', 'let TEXT0=0,DATA0=0x200,MEM=1024;');
if (fixed === body) throw new Error('linha de layout não encontrada');
const file = path.join(root, 'sim/rvasm.js');
let out = fs.readFileSync(file, 'utf8');
const start = out.indexOf('//@@MONTADOR@@'), s2 = out.indexOf('//@@INICIO@@'), e2 = out.indexOf('//@@FIM@@');
if (start >= 0) out = out.replace('//@@MONTADOR@@', '//@@INICIO@@\n' + fixed + '\n//@@FIM@@');
else if (s2 >= 0 && e2 > s2) out = out.slice(0, s2) + '//@@INICIO@@\n' + fixed + '\n' + out.slice(e2);
else throw new Error('marcadores não encontrados em sim/rvasm.js');
fs.writeFileSync(file, out);
console.log('sim/rvasm.js atualizado');
