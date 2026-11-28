/*
 * Montador RV32I do "Simulador VGA RISC-V" (validado byte a byte contra o
 * riscv64-unknown-elf-as), extraído sem mudanças. A única alteração é que as
 * origens de .text/.data e o tamanho da memória vêm do riscv.ld da pasta.
 *
 * Fica dentro da função DE0RvAsm para poder ir também a um Web Worker.
 * O trecho entre os marcadores é cópia literal (tests/asm.mjs confere).
 */
function DE0RvAsm() {
'use strict';
//@@INICIO@@
// ===================== montador (assembler) =====================
const REG={zero:0,ra:1,sp:2,gp:3,tp:4,t0:5,t1:6,t2:7,s0:8,fp:8,s1:9};
for(let i=0;i<8;i++)REG['a'+i]=10+i;
for(let i=2;i<12;i++)REG['s'+i]=16+i;
for(let i=3;i<7;i++)REG['t'+i]=25+i;
for(let i=0;i<32;i++)REG['x'+i]=i;
const ABI=['zero','ra','sp','gp','tp','t0','t1','t2','s0','s1','a0','a1','a2','a3','a4','a5','a6','a7','s2','s3','s4','s5','s6','s7','s8','s9','s10','s11','t3','t4','t5','t6'];
let TEXT0=0,DATA0=0x200,MEM=1024;
const R_={add:[0,0],sub:[0,32],sll:[1,0],slt:[2,0],sltu:[3,0],xor:[4,0],srl:[5,0],sra:[5,32],or:[6,0],and:[7,0]};
const I_={addi:0,slti:2,sltiu:3,xori:4,ori:6,andi:7};
const SH_={slli:[1,0],srli:[5,0],srai:[5,32]};
const L_={lb:0,lh:1,lw:2,lbu:4,lhu:5};
const S_={sb:0,sh:1,sw:2};
const B_={beq:0,bne:1,blt:4,bge:5,bltu:6,bgeu:7};

function AsmErr(msg){this.msg=msg}
const err=m=>{throw new AsmErr(m)};
function reg(s){const r=REG[String(s).trim().toLowerCase()];if(r===undefined)err(`registrador inválido: "${s}"`);return r}
function num(tok){
  tok=tok.trim();
  if(/^'.'$/.test(tok))return tok.charCodeAt(1);
  if(/^0x[0-9a-f]+$/i.test(tok))return parseInt(tok,16);
  if(/^0b[01]+$/i.test(tok))return parseInt(tok.slice(2),2);
  if(/^\d+$/.test(tok))return parseInt(tok,10);
  return null;
}
function evalx(e,labels,allowUndef){
  e=String(e).trim();if(!e)err('falta um valor');
  let m=e.match(/^%(hi|lo)\((.*)\)$/i);
  if(m){const v=evalx(m[2],labels,allowUndef);if(v===null)return null;return m[1].toLowerCase()==='hi'?((v+0x800)>>>12)&0xfffff:(v<<20)>>20}
  const parts=e.replace(/\s+/g,'').split(/(?=[+-])/);let sum=0;
  for(let p of parts){let sg=1;while(p[0]==='+'||p[0]==='-'){if(p[0]==='-')sg=-sg;p=p.slice(1)}
    if(!p)err(`expressão inválida: "${e}"`);
    let v=num(p);
    if(v===null){if(!/^[A-Za-z_.$][\w.$]*$/.test(p))err(`valor inválido: "${p}"`);
      if(labels[p]===undefined){if(allowUndef)return null;err(`rótulo não definido: "${p}"`)}v=labels[p]}
    sum+=sg*v}
  return sum|0;
}
function fits12(v){return v>=-2048&&v<=2047}
function imm12(v){if(!fits12(v))err(`imediato ${v} não cabe em 12 bits (-2048…2047)`);return v}
function memop(s,labels){const m=String(s).trim().match(/^(.*)\(\s*([\w]+)\s*\)$/);if(!m)err(`operando de memória inválido: "${s}" (use desloc(reg))`);return[m[1].trim()?evalx(m[1],labels):0,reg(m[2])]}
const enc={
  R:(f7,rs2,rs1,f3,rd,op)=>(f7<<25|rs2<<20|rs1<<15|f3<<12|rd<<7|op)>>>0,
  I:(imm,rs1,f3,rd,op)=>((imm&0xfff)<<20|rs1<<15|f3<<12|rd<<7|op)>>>0,
  S:(imm,rs2,rs1,f3,op)=>(((imm>>5)&0x7f)<<25|rs2<<20|rs1<<15|f3<<12|(imm&0x1f)<<7|op)>>>0,
  B:(imm,rs2,rs1,f3,op)=>(((imm>>12)&1)<<31|((imm>>5)&0x3f)<<25|rs2<<20|rs1<<15|f3<<12|((imm>>1)&0xf)<<8|((imm>>11)&1)<<7|op)>>>0,
  U:(imm20,rd,op)=>((imm20&0xfffff)<<12|rd<<7|op)>>>0,
  J:(imm,rd,op)=>(((imm>>20)&1)<<31|((imm>>1)&0x3ff)<<21|((imm>>11)&1)<<20|((imm>>12)&0xff)<<12|rd<<7|op)>>>0};
function liSeq(rd,v){v|=0;if(fits12(v))return[['addi',[rd,0,v]]];const lo=(v<<20)>>20,hi=((v-lo)>>>12)&0xfffff;return lo?[['lui',[rd,hi]],['addi',[rd,rd,lo]]]:[['lui',[rd,hi]]]}
function liSize(v){return v===null||fits12(v)?1:(((v<<20)>>20)?2:1)}

// expande pseudo-instruções em [op base, operandos numéricos]
function expand(op,a,pc,L){
  const n=k=>{if(a.length!==k)err(`${op} espera ${k} operando(s), recebeu ${a.length}`)};
  const br=(f3,r1,r2,t)=>[['B',[f3,r1,r2,evalx(t,L)-pc]]];
  if(R_[op]){n(3);return[['R',[R_[op][1],reg(a[2]),reg(a[1]),R_[op][0],reg(a[0])]]]}
  if(I_[op]!==undefined){n(3);return[['addiX',[I_[op],reg(a[0]),reg(a[1]),imm12(evalx(a[2],L))]]]}
  if(SH_[op]){n(3);const s=evalx(a[2],L);if(s<0||s>31)err('deslocamento deve ser 0…31');return[['R13',[SH_[op][1],s,reg(a[1]),SH_[op][0],reg(a[0])]]]}
  if(L_[op]!==undefined){n(2);const[o,b]=memop(a[1],L);return[['L',[imm12(o),b,L_[op],reg(a[0])]]]}
  if(S_[op]!==undefined){n(2);const[o,b]=memop(a[1],L);return[['S',[imm12(o),reg(a[0]),b,S_[op]]]]}
  if(B_[op]!==undefined){n(3);return br(B_[op],reg(a[0]),reg(a[1]),a[2])}
  switch(op){
    case 'lui':case 'auipc':{n(2);const v=evalx(a[1],L);if(v<0||v>0xfffff)err('imediato do lui/auipc deve ser 0…0xFFFFF');return[[op,[reg(a[0]),v]]]}
    case 'jal':if(a.length===1)return[['jal',[1,evalx(a[0],L)-pc]]];n(2);return[['jal',[reg(a[0]),evalx(a[1],L)-pc]]];
    case 'jalr':if(a.length===1)return[['jalr',[1,reg(a[0]),0]]];
      if(a.length===2){const[o,b]=memop(a[1],L);return[['jalr',[reg(a[0]),b,imm12(o)]]]}
      n(3);return[['jalr',[reg(a[0]),reg(a[1]),imm12(evalx(a[2],L))]]];
    case 'j':n(1);return[['jal',[0,evalx(a[0],L)-pc]]];
    case 'call':n(1);return[['jal',[1,evalx(a[0],L)-pc]]];
    case 'jr':n(1);return[['jalr',[0,reg(a[0]),0]]];
    case 'ret':n(0);return[['jalr',[0,1,0]]];
    case 'nop':n(0);return[['addiX',[0,0,0,0]]];
    case 'mv':n(2);return[['addiX',[0,reg(a[0]),reg(a[1]),0]]];
    case 'not':n(2);return[['addiX',[4,reg(a[0]),reg(a[1]),-1]]];
    case 'neg':n(2);return[['R',[32,reg(a[1]),0,0,reg(a[0])]]];
    case 'seqz':n(2);return[['addiX',[3,reg(a[0]),reg(a[1]),1]]];
    case 'snez':n(2);return[['R',[0,reg(a[1]),0,3,reg(a[0])]]];
    case 'li':case 'la':{n(2);return liSeq(reg(a[0]),evalx(a[1],L)).map(([o,x])=>o==='addi'?['addiX',[0,x[0],x[1],x[2]]]:[o,x])}
    case 'beqz':n(2);return br(0,reg(a[0]),0,a[1]);
    case 'bnez':n(2);return br(1,reg(a[0]),0,a[1]);
    case 'blez':n(2);return br(5,0,reg(a[0]),a[1]);
    case 'bgez':n(2);return br(5,reg(a[0]),0,a[1]);
    case 'bltz':n(2);return br(4,reg(a[0]),0,a[1]);
    case 'bgtz':n(2);return br(4,0,reg(a[0]),a[1]);
    case 'bgt':n(3);return br(4,reg(a[1]),reg(a[0]),a[2]);
    case 'ble':n(3);return br(5,reg(a[1]),reg(a[0]),a[2]);
    case 'bgtu':n(3);return br(6,reg(a[1]),reg(a[0]),a[2]);
    case 'bleu':n(3);return br(7,reg(a[1]),reg(a[0]),a[2]);
    case 'ebreak':n(0);return[['raw',[0x00100073]]];
    case 'ecall':n(0);return[['raw',[0x00000073]]];
  }
  err(`instrução desconhecida: "${op}"`);
}
function encode([k,x]){
  switch(k){
    case 'R':return enc.R(x[0],x[1],x[2],x[3],x[4],0x33);
    case 'R13':return enc.R(x[0],x[1],x[2],x[3],x[4],0x13);
    case 'addiX':return enc.I(x[3],x[2],x[0],x[1],0x13);
    case 'L':return enc.I(x[0],x[1],x[2],x[3],0x03);
    case 'S':return enc.S(x[0],x[1],x[2],x[3],0x23);
    case 'B':{const o=x[3];if(o&1||o<-4096||o>4094)err('destino do desvio fora do alcance');return enc.B(o,x[2],x[1],x[0],0x63)}
    case 'lui':return enc.U(x[1],x[0],0x37);
    case 'auipc':return enc.U(x[1],x[0],0x17);
    case 'jal':{const o=x[1];if(o&1||o<-(1<<20)||o>=(1<<20))err('destino do salto fora do alcance');return enc.J(o,x[0],0x6f)}
    case 'jalr':return enc.I(x[2],x[1],0,x[0],0x67);
    case 'raw':return x[0]>>>0;
  }
}
function splitArgs(s){const out=[];let d=0,cur='';for(const ch of s){if(ch==='('){d++}if(ch===')'){d--}if(ch===','&&d===0){out.push(cur);cur=''}else cur+=ch}if(cur.trim())out.push(cur);return out.map(t=>t.trim())}

function assemble(src){
  const lines=src.split('\n'),stmts=[],errors=[];
  lines.forEach((raw,i)=>{
    let s=raw.replace(/#.*$/,'').replace(/\/\/.*$/,'');let m;const labs=[];
    while((m=s.match(/^\s*([A-Za-z_.$][\w.$]*)\s*:/))){labs.push(m[1]);s=s.slice(m[0].length)}
    s=s.trim();let op='',args=[];
    if(s){const mm=s.match(/^(\S+)\s*(.*)$/);op=mm[1].toLowerCase();args=splitArgs(mm[2])}
    stmts.push({line:i+1,labs,op,args});
  });
  const L={};let sec='text',loc={text:TEXT0,data:DATA0};
  const dsize=(st)=>{const a=st.args;switch(st.op){
    case '.word':return 4*a.length;case '.half':case '.short':return 2*a.length;case '.byte':return a.length;
    case '.space':case '.zero':case '.skip':return evalx(a[0],L);
    case '.align':case '.p2align':{const al=1<<evalx(a[0],L);return(al-loc[sec]%al)%al}
    case '.balign':{const al=evalx(a[0],L);return(al-loc[sec]%al)%al}
    case '.ascii':case '.asciz':case '.string':{const t=JSON.parse(a.join(','));return t.length+(st.op==='.ascii'?0:1)}
    default:return 0}};
  // passo 1: endereços dos rótulos
  for(const st of stmts){try{
    for(const l of st.labs){if(L[l]!==undefined)err(`rótulo repetido: "${l}"`);L[l]=loc[sec]}
    st.sec=null;
    if(!st.op)continue;
    if(st.op==='.text'){sec='text';continue}
    if(st.op==='.data'||st.op==='.bss'||st.op==='.rodata'){sec='data';continue}
    if(st.op==='.section'){sec=/text/.test(st.args[0]||'')?'text':'data';continue}
    if(st.op==='.equ'||st.op==='.set'){L[st.args[0]]=evalx(st.args[1],L);continue}
    if(st.op[0]==='.'){st.sec=sec;st.addr=loc[sec];st.size=dsize(st);loc[sec]+=st.size;continue}
    st.sec=sec;st.addr=loc[sec];
    st.size=(st.op==='li'||st.op==='la')?liSize(st.args.length===2?evalx(st.args[1],L,true):null)*4:4;
    loc[sec]+=st.size;
  }catch(e){if(e instanceof AsmErr)errors.push({line:st.line,msg:e.msg});else throw e}}
  if(loc.text>DATA0)errors.push({line:0,msg:`código ocupa ${loc.text} bytes e passa de 0x200 (máx. 512 bytes)`});
  if(loc.data>MEM)errors.push({line:0,msg:`dados terminam em 0x${loc.data.toString(16)} e passam de 1 KB (0x400)`});
  // passo 2: codificar
  const mem=new Uint8Array(MEM),pcLine={};
  const put32=(ad,v)=>{for(let k=0;k<4;k++)if(ad+k<MEM)mem[ad+k]=(v>>>(8*k))&255};
  for(const st of stmts){if(st.sec===null||st.sec===undefined||!st.op)continue;try{
    if(st.op[0]==='.'){let ad=st.addr;const a=st.args;
      if(st.op==='.word')for(const x of a){put32(ad,evalx(x,L));ad+=4}
      else if(st.op==='.half'||st.op==='.short')for(const x of a){const v=evalx(x,L);if(ad<MEM)mem[ad]=v&255;if(ad+1<MEM)mem[ad+1]=(v>>8)&255;ad+=2}
      else if(st.op==='.byte')for(const x of a){if(ad<MEM)mem[ad]=evalx(x,L)&255;ad++}
      else if(/^\.(ascii|asciz|string)$/.test(st.op)){const t=JSON.parse(a.join(','));for(const c of t){if(ad<MEM)mem[ad]=c.charCodeAt(0)&255;ad++}}
      else if(!/^\.(space|zero|skip|align|p2align|balign|globl|global|type|size|file|option|attribute)$/.test(st.op))err(`diretiva desconhecida: "${st.op}"`);
      continue}
    const seq=expand(st.op,st.args,st.addr,L);
    if(seq.length*4!==st.size)err('tamanho inesperado (use li com um número)');
    seq.forEach((ins,k)=>{const ad=st.addr+4*k;put32(ad,encode(ins));pcLine[ad]=st.line});
  }catch(e){if(e instanceof AsmErr)errors.push({line:st.line,msg:e.msg});else throw e}}
  return{mem,errors,pcLine,textEnd:loc.text,dataEnd:loc.data};
}
function hexFile(r){
  const w=(ad)=>{let v=0;for(let k=3;k>=0;k--)v=v*256+r.mem[ad+k];return v.toString(16).toUpperCase().padStart(8,'0')};
  const blk=(a0,a1)=>{if(a1<=a0)return'';let s='@'+(a0>>>2).toString(16).toUpperCase().padStart(8,'0')+'\n';const ws=[];for(let a=a0;a<a1;a+=4)ws.push(w(a));for(let i=0;i<ws.length;i+=4)s+=ws.slice(i,i+4).join(' ')+'\n';return s};
  return blk(TEXT0,(r.textEnd+3)&~3)+blk(DATA0,(r.dataEnd+3)&~3);
}
//@@FIM@@

// ---------- acréscimos: linker script e interface ----------
// Lê as origens de .text e .data de um linker script simples (MEMORY/SECTIONS).
function parseLd(text) {
  const r = { text: 0, data: 0x200, mem: 1024, from: 'padrão (.text em 0x0, .data em 0x200, 1 KB)' };
  if (!text) return r;
  const s = text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(#|\/\/)[^\n]*/g, ' ');
  const val = t => {
    const m = String(t).trim().match(/^(0x[0-9a-f]+|\d+)\s*([km])?$/i);
    if (!m) return null;
    let v = parseInt(m[1]);
    if (m[2]) v *= /k/i.test(m[2]) ? 1024 : 1048576;
    return v;
  };
  const regions = {};
  const mem = s.match(/MEMORY\s*\{([\s\S]*?)\}/);
  if (mem) {
    const re = /([A-Za-z_]\w*)\s*(\([^)]*\))?\s*:\s*ORIGIN\s*=\s*([^,]+?)\s*,\s*LENGTH\s*=\s*([^\s,}]+)/g;
    let m;
    while ((m = re.exec(mem[1]))) regions[m[1]] = { origin: val(m[3]), length: val(m[4]) };
  }
  // ".text : { ... } > regiao"  ou  ".text 0x100 : { ... }"
  const secRegion = name => {
    const m = s.match(new RegExp('\\' + name + '\\s*(?:0x[0-9a-fA-F]+|\\d+)?\\s*:\\s*\\{[\\s\\S]*?\\}\\s*>\\s*([A-Za-z_]\\w*)'));
    return m ? regions[m[1]] : null;
  };
  const secAddr = name => {
    const m = s.match(new RegExp('\\' + name + '\\s+(0x[0-9a-fA-F]+|\\d+)\\s*:'));
    return m ? parseInt(m[1]) : null;
  };
  let found = false;
  const t = secRegion('.text'), d = secRegion('.data');
  if (t && t.origin !== null) { r.text = t.origin; found = true; } else if (secAddr('.text') !== null) { r.text = secAddr('.text'); found = true; }
  if (d && d.origin !== null) { r.data = d.origin; found = true; } else if (secAddr('.data') !== null) { r.data = secAddr('.data'); found = true; }
  let end = 0;
  for (const g of Object.values(regions)) if (g.origin !== null && g.length !== null) end = Math.max(end, g.origin + g.length);
  r.mem = end || Math.max(1024, r.data + 512);
  if (found) r.from = 'riscv.ld';
  return r;
}

// Monta "src" com o layout dado ({text, data, mem}); devolve {errors, hex, mem, ...}.
function build(src, layout) {
  layout = layout || parseLd('');
  TEXT0 = layout.text; DATA0 = layout.data; MEM = layout.mem;
  if (DATA0 < TEXT0) return { errors: [{ line: 0, msg: 'o montador só aceita .data depois de .text no linker script' }], hex: '' };
  const r = assemble(String(src).replace(/\r\n?/g, '\n'));
  r.hex = r.errors.length ? '' : hexFile(r);
  r.layout = layout;
  return r;
}

return { assemble, hexFile, parseLd, build };
}

if (typeof module !== 'undefined' && module.exports) module.exports = DE0RvAsm;
