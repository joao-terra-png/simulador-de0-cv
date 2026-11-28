// Abre a prova de conceito via file:// num Edge/Chrome headless e clica em "Sintetizar".
import { launch } from '../lib/browser.mjs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const url = process.argv[2] || pathToFileURL(resolve('poc/yosys-poc.html')).href;
const b = await launch();
try {
  const p = await b.newPage(url);
  console.log('aberto:', await p.eval('location.href'));
  await p.eval('document.getElementById("run").click()');
  await p.waitFor('window.__poc || document.getElementById("status").textContent === "erro"', 180000);
  console.log(await p.eval('document.getElementById("log").textContent'));
  console.log(await p.eval('document.getElementById("out").textContent'));
  if (p.logs.length) console.log('console:', p.logs.join('\n'));
} finally { await b.close(); }
