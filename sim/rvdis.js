/* Desmontador RV32I (com nomes ABI e algumas pseudo-instruções). */
function DE0RvDis() {
  'use strict';
  const ABI = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7',
    's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 't3', 't4', 't5', 't6'];
  const r = i => ABI[i];
  const sx = (v, bits) => (v << (32 - bits)) >> (32 - bits);
  const hex = v => (v < 0 ? '-0x' + (-v).toString(16) : '0x' + v.toString(16));
  const imm = v => (Math.abs(v) < 256 ? String(v) : hex(v));

  // devolve { text, target? } para a palavra w no endereço pc
  function disasm(w, pc) {
    w >>>= 0;
    const op = w & 0x7f, rd = (w >>> 7) & 31, f3 = (w >>> 12) & 7, rs1 = (w >>> 15) & 31, rs2 = (w >>> 20) & 31, f7 = w >>> 25;
    const iI = sx(w >>> 20, 12);
    const iS = sx(((w >>> 25) << 5) | ((w >>> 7) & 31), 12);
    const iB = sx((((w >>> 31) & 1) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 63) << 5) | (((w >>> 8) & 15) << 1), 13);
    const iJ = sx((((w >>> 31) & 1) << 20) | (((w >>> 12) & 255) << 12) | (((w >>> 20) & 1) << 11) | (((w >>> 21) & 1023) << 1), 21);
    const iU = w >>> 12;
    switch (op) {
      case 0x33: {
        const names = { 0: f7 & 32 ? 'sub' : 'add', 1: 'sll', 2: 'slt', 3: 'sltu', 4: 'xor', 5: f7 & 32 ? 'sra' : 'srl', 6: 'or', 7: 'and' };
        if (f7 & ~32) return { text: `.word 0x${w.toString(16).padStart(8, '0')}`, bad: true };
        return { text: `${names[f3]} ${r(rd)}, ${r(rs1)}, ${r(rs2)}` };
      }
      case 0x13: {
        if (f3 === 0 && rd === 0 && rs1 === 0 && iI === 0) return { text: 'nop' };
        if (f3 === 0 && rs1 === 0) return { text: `li ${r(rd)}, ${imm(iI)}` };
        if (f3 === 0 && iI === 0) return { text: `mv ${r(rd)}, ${r(rs1)}` };
        if (f3 === 1) return { text: `slli ${r(rd)}, ${r(rs1)}, ${rs2}` };
        if (f3 === 5) return { text: `${f7 & 32 ? 'srai' : 'srli'} ${r(rd)}, ${r(rs1)}, ${rs2}` };
        const names = { 0: 'addi', 2: 'slti', 3: 'sltiu', 4: 'xori', 6: 'ori', 7: 'andi' };
        return { text: `${names[f3]} ${r(rd)}, ${r(rs1)}, ${imm(iI)}` };
      }
      case 0x03: {
        const names = { 0: 'lb', 1: 'lh', 2: 'lw', 4: 'lbu', 5: 'lhu' };
        if (!names[f3]) break;
        return { text: `${names[f3]} ${r(rd)}, ${iI}(${r(rs1)})` };
      }
      case 0x23: {
        const names = { 0: 'sb', 1: 'sh', 2: 'sw' };
        if (!names[f3]) break;
        return { text: `${names[f3]} ${r(rs2)}, ${iS}(${r(rs1)})` };
      }
      case 0x63: {
        const names = { 0: 'beq', 1: 'bne', 4: 'blt', 5: 'bge', 6: 'bltu', 7: 'bgeu' };
        if (!names[f3]) break;
        const t = (pc + iB) >>> 0;
        return { text: `${names[f3]} ${r(rs1)}, ${r(rs2)}, 0x${t.toString(16)}`, target: t };
      }
      case 0x6f: {
        const t = (pc + iJ) >>> 0;
        return { text: rd === 0 ? `j 0x${t.toString(16)}` : `jal ${r(rd)}, 0x${t.toString(16)}`, target: t };
      }
      case 0x67:
        if (f3) break;
        if (rd === 0 && rs1 === 1 && iI === 0) return { text: 'ret' };
        return { text: `jalr ${r(rd)}, ${iI}(${r(rs1)})` };
      case 0x37: return { text: `lui ${r(rd)}, 0x${iU.toString(16)}` };
      case 0x17: return { text: `auipc ${r(rd)}, 0x${iU.toString(16)}` };
      case 0x73:
        if (w === 0x00000073) return { text: 'ecall' };
        if (w === 0x00100073) return { text: 'ebreak' };
        break;
    }
    return { text: `.word 0x${w.toString(16).padStart(8, '0')}`, bad: true };
  }
  return { disasm, ABI };
}

if (typeof module !== 'undefined' && module.exports) module.exports = DE0RvDis;
