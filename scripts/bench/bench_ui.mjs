#!/usr/bin/env node
/**
 * Benchmark UI dengan EMPAT skenario nyata, bukan hanya "mengetik cepat".
 *
 * Insight penting: saat user mengetik cepat (< debounce 220ms), setiap request
 * dibatalkan sebelum respons datang, jadi tidak ada yang bisa dipakai dari
 * cache. Cache lokal baru berguna saat:
 *   - user menghapus karakter (backspace) -> kata kunci lama sudah ada di cache
 *   - user mengetik ulang kata kunci yang sama
 *   - user mengetik lambat (> 250ms) sehingga respons sempat datang
 *
 * Usage: node scripts/bench/bench_ui.mjs [--old=path] [--new=path]
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const args = process.argv.slice(2);
const getArg = (n, d) => {
  const hit = args.find(a => a.startsWith(`--${n}=`));
  return hit ? hit.split('=')[1] : d;
};
const ROUND_TRIP = 250;

const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].find(p => p && fs.existsSync(p));
if (!CHROME) { console.error('Chrome/Edge tidak ditemukan'); process.exit(2); }

function fakeResults() {
  const out = [];
  for (let i = 0; i < 60; i++) {
    out.push({
      rank: i + 1, row: 10 + i * 3, score: 1000 - i * 7, percent: Math.max(10, 100 - i),
      col: 6, colLabel: 'Spesifikasi',
      title: '0' + (1 + i % 9) + '/PPO/LF/IX/2026 · Item ' + (1 + i % 3) + ' · MTR-0' + (100 + i),
      detail: 'Bearing ' + (6200 + i) + ' C3 · Status: Antri · 12/01/2026'
    });
  }
  return out;
}

function buildShim(results, roundTrip) {
  return `<script>
(function(){
  var RESULTS = ${JSON.stringify(results)};
  var DELAY = ${roundTrip};
  window.__calls = 0;
  window.__firstResultAt = null;
  function makeRunner() {
    var _ok = null;
    var api = {
      withSuccessHandler: function(f){ _ok = f; return api; },
      withFailureHandler: function(f){ return api; },
      searchKpmRows: function(q){
        window.__calls++;
        setTimeout(function(){
          if (window.__firstResultAt === null) window.__firstResultAt = performance.now();
          if (_ok) _ok({ sheet:'Lf Monitor', query:q, scannedRows:1500, total:RESULTS.length,
                         indexVersion:'v3_1500_28', results:RESULTS });
        }, DELAY);
      },
      goToSearchRow: function(row){
        window.__calls++;
        setTimeout(function(){ if (_ok) _ok({ok:true,row:row,note:'ok'}); }, DELAY);
      }
    };
    return api;
  }
  window.google = { script: { run: makeRunner(), host: { close: function(){ window.__closed = true; } } } };
})();
</script>`;
}

function buildHtml(htmlPath, shim, clientIndex) {
  let html = fs.readFileSync(htmlPath, 'utf8');
  html = html
    .replace(/<\?!=?\s*initialKeywordJson\s*\?>/g, JSON.stringify(''))
    .replace(/<\?!=?\s*sheetNameJson\s*\?>/g, JSON.stringify('Lf Monitor'))
    .replace(/<\?!=?\s*keywordRangeJson\s*\?>/g, JSON.stringify('J4:L5'))
    .replace(/<\?!=?\s*indexVersionJson\s*\?>/g, JSON.stringify('v3_1500_28'))
    .replace(/<\?!=?\s*clientIndexJson\s*\?>/g,
      clientIndex ? JSON.stringify(clientIndex) : 'null');
  return html.replace(/<head>/i, '<head>\n' + shim);
}

// Index contoh untuk mode klien (150 baris kecil, cukup untuk mengukur perilaku)
function buildClientIndex(n) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push({
      r: i,
      c: ['00' + (1 + Math.floor(i / 3)) + 'ppolfix2026', String((i % 3) + 1),
        'mtr' + (100 + i), 'bearing' + (6200 + i) + 'c3', 'wbs' + (1000 + i % 20),
        'proyek' + (i % 4), 'ts' + (i % 5)],
      i: [3, 4, 5, 6, 7, 8, 10],
      d: {
        t: '00' + (1 + Math.floor(i / 3)) + '/PPO/LF/IX/2026 · Item ' + ((i % 3) + 1) + ' · MTR-' + (100 + i),
        x: 'Bearing ' + (6200 + i) + ' C3 · Status: Antri'
      }
    });
  }
  return {
    rows: rows,
    columnLabels: ['NO', 'Post Date', 'No LF', 'Item', 'Kode Material', 'Spesifikasi', 'WBS',
      'Proyek', 'Type Car', 'TS/Batch/Set', 'Qty', 'QtySerah', 'UoM', 'SN', 'PIC'],
    startRow: 10, minScore: 300, keyCols: [3, 4, 5, 6, 14], version: 'v3_1500_28'
  };
}

// ---------------------------------------------------------------------------
// Skenario
// ---------------------------------------------------------------------------
const SCENARIOS = [
  {
    name: 'Ketik cepat (80ms/huruf)',
    note: 'respons selalu dibatalkan sebelum datang',
    steps: (() => {
      const w = 'bearing 6205';
      return Array.from({ length: w.length }, (_, i) => ({ type: 'type', ch: w[i], wait: 80 }));
    })()
  },
  {
    name: 'Ketik lambat (400ms/huruf)',
    note: 'respons sempat datang -> cache bisa dipakai',
    steps: (() => {
      const w = 'bearing 6205';
      return Array.from({ length: w.length }, (_, i) => ({ type: 'type', ch: w[i], wait: 400 }));
    })()
  },
  {
    name: 'Backspace 4x setelah ketik',
    note: 'kata kunci lama sudah ada di cache -> harus instan',
    steps: (() => {
      const w = 'bearing 6205';
      const s = Array.from({ length: w.length }, (_, i) => ({ type: 'type', ch: w[i], wait: 60 }));
      s.push({ type: 'settle', wait: 600 }); // beri waktu respons final datang
      for (let i = 0; i < 4; i++) s.push({ type: 'backspace', wait: 220 });
      return s;
    })()
  },
  {
    name: 'Ulang kata kunci yang sama',
    note: 'exact cache hit -> harus 0 panggilan server',
    steps: (() => {
      const w = 'bearing';
      const s = Array.from({ length: w.length }, (_, i) => ({ type: 'type', ch: w[i], wait: 60 }));
      s.push({ type: 'settle', wait: 600 });
      s.push({ type: 'clear', wait: 100 });
      s.push({ type: 'settle', wait: 300 });
      for (let i = 0; i < w.length; i++) s.push({ type: 'type', ch: w[i], wait: 60 });
      return s;
    })()
  },
  {
    name: 'Cari 5 kata kunci berbeda',
    note: 'mode klien: semua harus instan tanpa server',
    steps: (() => {
      const words = ['bearing', 'sutrisno', 'mtr', 'antri', 'proyek'];
      const s = [];
      for (const w of words) {
        s.push({ type: 'clear', wait: 60 });
        for (let i = 0; i < w.length; i++) s.push({ type: 'type', ch: w[i], wait: 40 });
        s.push({ type: 'settle', wait: 150 });
      }
      return s;
    })()
  }
];

async function runScenario(browser, htmlPath, scenario, clientIndex) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1120, height: 800 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  await page.setContent(buildHtml(htmlPath, buildShim(fakeResults(), ROUND_TRIP), clientIndex),
    { waitUntil: 'domcontentloaded' });
  await new Promise(r => setTimeout(r, 1000));

  // Reset
  await page.evaluate(() => {
    window.__calls = 0;
    window.__firstResultAt = null;
    var inp = document.getElementById('searchInput');
    inp.value = '';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await new Promise(r => setTimeout(r, 600));
  await page.evaluate(() => { window.__calls = 0; window.__firstResultAt = null; });
  await page.focus('#searchInput');

  let instantSteps = 0;
  let measuredSteps = 0;

  for (const st of scenario.steps) {
    if (st.type === 'type') {
      await page.type('#searchInput', st.ch, { delay: 0 });
      await new Promise(r => setTimeout(r, st.wait));
      const n = await page.evaluate(() => document.querySelectorAll('.item').length);
      measuredSteps++;
      if (n > 0) instantSteps++;
    } else if (st.type === 'backspace') {
      await page.keyboard.press('Backspace');
      await new Promise(r => setTimeout(r, st.wait));
      const n = await page.evaluate(() => document.querySelectorAll('.item').length);
      measuredSteps++;
      if (n > 0) instantSteps++;
    } else if (st.type === 'settle') {
      await new Promise(r => setTimeout(r, st.wait));
    } else if (st.type === 'clear') {
      await page.evaluate(() => {
        var inp = document.getElementById('searchInput');
        inp.value = '';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await new Promise(r => setTimeout(r, st.wait));
    }
  }

  await new Promise(r => setTimeout(r, 1200));
  const final = await page.evaluate(() => ({
    calls: window.__calls,
    items: document.querySelectorAll('.item').length
  }));
  await page.close();

  return { calls: final.calls, items: final.items, instantSteps, measuredSteps, errors };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const oldPath = getArg('old', path.join(rootDir, 'scripts', 'bench', 'fixtures', 'SearchBarDialog_old.html'));
const newPath = getArg('new', path.join(rootDir, 'apps', 'gas', 'SearchBarDialog.html'));
for (const p of [oldPath, newPath]) {
  if (!fs.existsSync(p)) { console.error('Tidak ada: ' + p); process.exit(2); }
}

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

console.log('='.repeat(78));
console.log(`BENCHMARK UI — ${SCENARIOS.length} skenario nyata (Chrome headless, 1120x800)`);
console.log(`google.script.run di-stub: ${ROUND_TRIP}ms per round-trip`);
console.log('='.repeat(78));

const DEMO_INDEX = buildClientIndex(150);

const summary = [];
for (const sc of SCENARIOS) {
  const b = await runScenario(browser, oldPath, sc, null);
  const a = await runScenario(browser, newPath, sc, DEMO_INDEX);
  summary.push({ sc, b, a });

  console.log(`\n▸ ${sc.name}`);
  console.log(`  (${sc.note})`);
  console.log('    ' + 'metrik'.padEnd(32) + 'SEBELUM'.padStart(9) + 'SESUDAH'.padStart(9));
  console.log('    ' + '-'.repeat(50));
  const pad = (n, w = 9) => String(n).padStart(w);
  console.log('    ' + 'Panggilan ke server'.padEnd(32) + pad(b.calls) + pad(a.calls));
  console.log('    ' + 'Langkah dgn hasil instan'.padEnd(32) +
    pad(b.instantSteps + '/' + b.measuredSteps) + pad(a.instantSteps + '/' + a.measuredSteps));
  console.log('    ' + 'Hasil akhir tampil'.padEnd(32) + pad(b.items) + pad(a.items));
}

await browser.close();

console.log('\n' + '='.repeat(78));
console.log('RINGKASAN TOTAL');
console.log('='.repeat(78));
console.log('  ' + 'skenario'.padEnd(32) + 'SEBELUM'.padStart(10) + 'SESUDAH'.padStart(10) + 'hemat'.padStart(10));
console.log('  ' + '-'.repeat(62));
let totalBefore = 0, totalAfter = 0;
for (const s of summary) {
  totalBefore += s.b.calls;
  totalAfter += s.a.calls;
  const save = s.b.calls === 0 ? '-' : (s.b.calls - s.a.calls) + 'x';
  console.log('  ' + s.sc.name.padEnd(32) + String(s.b.calls).padStart(10) +
    String(s.a.calls).padStart(10) + String(save).padStart(10));
}
console.log('  ' + '-'.repeat(62));
console.log('  ' + 'TOTAL panggilan server'.padEnd(32) + String(totalBefore).padStart(10) +
  String(totalAfter).padStart(10) +
  String(totalBefore > 0 ? ((totalBefore - totalAfter) / totalBefore * 100).toFixed(0) + '%' : '-').padStart(10));
console.log('\n  Waktu server dihemat: ~' + ((totalBefore - totalAfter) * ROUND_TRIP) + ' ms');
console.log('='.repeat(78));
