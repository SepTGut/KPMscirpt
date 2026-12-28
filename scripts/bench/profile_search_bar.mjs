#!/usr/bin/env node
/**
 * Profiler fungsi-level SearchBar.gs.
 * Membungkus fungsi internal dengan timer untuk melihat ke mana waktu pergi.
 *
 * Usage: node scripts/bench/profile_search_bar.mjs [--rows=1500]
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { performance } from 'perf_hooks';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const args = process.argv.slice(2);
const ROWS = parseInt((args.find(a => a.startsWith('--rows=')) || '--rows=1500').split('=')[1], 10);
const TOTAL_COLS = 28;

// Dataset (sama seperti benchmark)
const KODES = ['22B58SP83101ASX00','22D17KU00015GCX00','MTR-00123','MTR-00124','KIPAS-5X5',
  'AUTOSOL-1','LED-HIJAU','LED-MERAH','HOUSING-LED','RESISTOR-15K','VELCRO-2CM',
  'MATA-BOR-5MM','SKUN-FORK','STICKER-A3','BEARING-6205'];
const SPEKS = ['Connector Housing Harting 09 32 018','Skun Fork non Insulated KSP SNB',
  'Bearing 6205 C3','Bearing 6206 C3','Kipas Fan 5x5cm 24V','Autosol Pasta 100gr',
  'LED Hijau 5mm','LED Merah 5mm','Housing LED 5mm','Resistor 1,5k Ohm','Velcro 2cm',
  'Mata Bor Nachi 5mm','Sticker A3 Glossy'];
const PILIH = (a, i) => a[i % a.length];

const GRID = (() => {
  const g = [];
  for (let r = 1; r <= 9; r++) g.push(new Array(TOTAL_COLS).fill(''));
  g[7] = ['NO','Post Date','No LF','Item','Kode Material','Spesifikasi','WBS','Proyek','Type Car',
    'TS/Batch/Set','Qty Diminta','Qty Diserahkan','UoM','SN','PIC KPM','Keterangan','Dari/ws awal',
    'Tujuan/ws tujuan','Driver','Waktu Berangkat','Waktu Tiba','Durasi','Status Tracking',
    'Foto Berangkat','Foto Tiba','GPS Track','Penerima','Foto Diterima'];
  g[3][9] = 'bearing 6205';
  const WS = ['Candi Sewu','Tiron','Sukosari','Remul'];
  for (let i = 0; i < ROWS; i++) {
    const row = new Array(TOTAL_COLS).fill('');
    row[1] = '1' + (i % 9 + 1) + '/01/2026';
    row[2] = String(1 + Math.floor(i / 3)).padStart(3, '0') + '/PPO/LF/IX/2026';
    row[3] = (i % 3) + 1;
    row[4] = PILIH(KODES, i);
    row[5] = PILIH(SPEKS, i);
    row[6] = 'WBS-' + (1000 + (i % 50));
    row[7] = PILIH(['Proyek Alpha','Proyek Beta','Proyek Gamma','Proyek Delta','All'], i);
    row[8] = 'Car-' + (i % 5);
    row[9] = 'TS-' + (i % 7);
    row[10] = (i % 9) + 1;
    row[11] = (i % 9) + 1;
    row[12] = 'PCS';
    row[13] = 'SN-' + (100000 + i);
    row[14] = PILIH(['Aang','Budi','Citra','Dewi'], i);
    row[15] = i % 4 === 0 ? 'Catatan item ' + i : '';
    row[16] = PILIH(WS, i);
    row[17] = PILIH(WS, i + 1);
    row[18] = PILIH(['Sutrisno','Wawan','Bagus','Hendra'], i);
    row[19] = '08:00'; row[20] = '09:30'; row[21] = '01:30';
    row[22] = PILIH(['Antri','Jalan','Tiba','Diterima'], i);
    row[23] = 'https://drive.google.com/file/d/1Berangkat' + i + 'AAAAAAAAAAAAAAAAAAAAAAAA/view';
    row[24] = 'https://drive.google.com/file/d/1Tiba' + i + 'BBBBBBBBBBBBBBBBBBBBBBBBBBBB/view';
    row[25] = 'https://maps.google.com/?q=-7.6' + (i % 9) + ',111.5' + (i % 9);
    row[26] = PILIH(['Budi','Aang','Sari','Joko'], i);
    row[27] = 'https://drive.google.com/file/d/1Diterima' + i + 'CCCCCCCCCCCCCCCCCCCCCCCC/view';
    g.push(row);
  }
  return g;
})();

const code = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBar.gs'), 'utf8');

const sheet = {
  getName: () => 'Lf Monitor',
  getSheetId: () => 123456,
  getLastRow: () => GRID.length,
  getLastColumn: () => TOTAL_COLS,
  getMaxRows: () => GRID.length,
  getRange(a, b, c, d) {
    let sr, sc, nr, nc;
    if (typeof a === 'string') {
      const m = a.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
      const tc = (s) => { let n = 0; for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64); return n; };
      sr = parseInt(m[2], 10); sc = tc(m[1]);
      nr = m[4] ? parseInt(m[4], 10) - sr + 1 : 1;
      nc = m[3] ? tc(m[3]) - sc + 1 : 1;
    } else { sr = a; sc = b; nr = c; nc = d; }
    const slice = () => {
      const out = [];
      for (let r = 0; r < nr; r++) {
        const src = GRID[sr + r - 1] || [];
        const row = [];
        for (let cc = 0; cc < nc; cc++) {
          const v = src[sc + cc - 1];
          row.push(v === undefined || v === null ? '' : v);
        }
        out.push(row);
      }
      return out;
    };
    return {
      getValues: slice, getDisplayValues: slice,
      getDisplayValue: () => String((GRID[sr - 1] || [])[sc - 1] || ''),
      getFormulas: () => Array.from({ length: nr }, () => new Array(nc).fill('')),
      activate: () => true, setValues: () => true
    };
  },
  activate: () => {}, setActiveRange: (r) => r,
  getActiveCell: () => ({ getRow: () => 10 })
};

const cacheStore = new Map();
const sandbox = {
  Logger: { log: () => {} },
  CacheService: {
    getScriptCache: () => ({
      get: (k) => cacheStore.get(k) ?? null,
      put: (k, v) => { if (v.length <= 102400) cacheStore.set(k, v); },
      getAll: (ks) => Object.fromEntries(ks.filter(k => cacheStore.has(k)).map(k => [k, cacheStore.get(k)])),
      putAll: (o) => { for (const k in o) cacheStore.set(k, o[k]); },
      remove: (k) => cacheStore.delete(k)
    })
  },
  SpreadsheetApp: {
    BorderStyle: { SOLID: 'SOLID' },
    getActiveSpreadsheet: () => ({ getActiveSheet: () => sheet, getId: () => 'm', toast: () => {} }),
    getUi: () => ({ alert: () => {}, showModalDialog: () => {} })
  },
  HtmlService: { createTemplateFromFile: () => ({ evaluate() { const o = { setWidth(){return o;}, setHeight(){return o;}, getContent(){return '';} }; return o; } }) },
  getMonitoringSheet: () => sheet,
  verifyAppSignature: () => true
};
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'SearchBar.gs' });

// Bungkus fungsi dengan timer
const timers = {};
const counts = {};
const instrumented = [
  'searchNormalize_', 'searchCompact_', 'searchStripZeroPad_',
  'searchScoreCell_', 'searchScorePair_', 'searchLevenshteinRatio_',
  'searchDiceCoefficient_', 'buildSearchTokens_', 'cleanCell_',
  'buildSearchResultItem_', 'readSearchGridCache_', 'readSearchHeaderLabels_'
];

for (const name of instrumented) {
  const orig = sandbox[name];
  if (typeof orig !== 'function') continue;
  timers[name] = 0;
  counts[name] = 0;
  sandbox[name] = function (...a) {
    const t0 = performance.now();
    try { return orig.apply(this, a); }
    finally {
      timers[name] += performance.now() - t0;
      counts[name]++;
    }
  };
}

function reset() { for (const k in timers) { timers[k] = 0; counts[k] = 0; } }

// Warm-up lalu ukur satu pencarian penuh
sandbox.searchKpmRows('bearing 6205', 60);
reset();

const QUERIES = ['bearing 6205', 'mtr-00123', '001/ppo/lf/ix/2026', 'sutrisno', 'antri c3',
  'skun fork', 'aang', 'diterima', 'tiron', 'sticker'];
const TOTAL_RUNS = QUERIES.length;
const t0 = performance.now();
for (const q of QUERIES) sandbox.searchKpmRows(q, 60);
const totalMs = performance.now() - t0;

console.log('='.repeat(78));
console.log(`PROFILE — ${ROWS} baris x ${TOTAL_COLS} kolom, ${TOTAL_RUNS} pencarian`);
console.log(`Total: ${totalMs.toFixed(0)}ms  (${(totalMs / TOTAL_RUNS).toFixed(1)}ms per pencarian)`);
console.log('='.repeat(78));
console.log('\nWaktu per fungsi (NESTED — fungsi luar termasuk waktu fungsi dalam):\n');
console.log('  ' + 'fungsi'.padEnd(28) + 'total(ms)'.padStart(11) + 'panggilan'.padStart(12) + 'per-call(us)'.padStart(13));
console.log('  ' + '-'.repeat(62));

const rows = Object.entries(timers)
  .filter(([, v]) => v > 0.01)
  .sort((a, b) => b[1] - a[1]);

for (const [name, ms] of rows) {
  const c = counts[name];
  const perCall = (ms * 1000) / c;
  console.log('  ' + name.padEnd(28) + ms.toFixed(1).padStart(11) + String(c).padStart(12) + perCall.toFixed(2).padStart(13));
}

console.log('\n  ' + '-'.repeat(62));
console.log(`  Total sel dievaluasi: ${ROWS * TOTAL_COLS} x ${TOTAL_RUNS} = ${(ROWS * TOTAL_COLS * TOTAL_RUNS).toLocaleString()}`);
console.log(`  searchNormalize_ dipanggil ${counts['searchNormalize_']?.toLocaleString() || 0}x`);
console.log(`  searchStripZeroPad_ dipanggil ${counts['searchStripZeroPad_']?.toLocaleString() || 0}x`);
console.log(`  searchScoreCell_ dipanggil ${counts['searchScoreCell_']?.toLocaleString() || 0}x`);
