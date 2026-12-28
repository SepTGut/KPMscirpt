#!/usr/bin/env node
/**
 * Benchmark PERBANDINGAN: SearchBar versi lama vs versi baru.
 *
 * Memakai model biaya GAS yang realistis (lihat bench_search_bar.mjs) dan
 * menjalankan skenario mengetik yang sama pada kedua versi, lalu membandingkan:
 *   - jumlah round-trip ke server (dominan: 250ms per panggilan)
 *   - jumlah pembacaan sheet
 *   - apakah cache benar-benar dipakai
 *   - total waktu per skenario
 *
 * Usage: node scripts/bench/bench_compare.mjs [--rows=1500]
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

const COST = {
  sheetPerKCell: 0.0009,
  cacheGet: 4,
  cacheGetAll: 6,
  cachePut: 4,
  cachePutAll: 8,
  clientCall: 250
};

// ---------------------------------------------------------------------------
// Dataset
// ---------------------------------------------------------------------------
const KODES = ['22B58SP83101ASX00','22D17KU00015GCX00','MTR-00123','MTR-00124','KIPAS-5X5',
  'AUTOSOL-1','LED-HIJAU','LED-MERAH','HOUSING-LED','RESISTOR-15K','VELCRO-2CM',
  'MATA-BOR-5MM','SKUN-FORK','STICKER-A3','BEARING-6205'];
const SPEKS = ['Connector Housing Harting 09 32 018','Skun Fork non Insulated KSP SNB',
  'Bearing 6205 C3','Bearing 6206 C3','Kipas Fan 5x5cm 24V','Autosol Pasta 100gr',
  'LED Hijau 5mm','LED Merah 5mm','Housing LED 5mm','Resistor 1,5k Ohm','Velcro 2cm',
  'Mata Bor Nachi 5mm','Sticker A3 Glossy'];
const PILIH = (a,i) => a[i % a.length];
const WS = ['Candi Sewu','Tiron','Sukosari','Remul'];

const GRID = (() => {
  const g = [];
  for (let r = 1; r <= 9; r++) g.push(new Array(TOTAL_COLS).fill(''));
  g[7] = ['NO','Post Date','No LF','Item','Kode Material','Spesifikasi','WBS','Proyek','Type Car',
    'TS/Batch/Set','Qty Diminta','Qty Diserahkan','UoM','SN','PIC KPM','Keterangan','Dari/ws awal',
    'Tujuan/ws tujuan','Driver','Waktu Berangkat','Waktu Tiba','Durasi','Status Tracking',
    'Foto Berangkat','Foto Tiba','GPS Track','Penerima','Foto Diterima'];
  g[3][9] = 'bearing 6205';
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
    row[10] = (i % 9) + 1; row[11] = (i % 9) + 1; row[12] = 'PCS';
    row[13] = 'SN-' + (100000 + i);
    row[14] = PILIH(['Aang','Budi','Citra','Dewi'], i);
    row[15] = i % 4 === 0 ? 'Catatan item ' + i : '';
    row[16] = PILIH(WS, i); row[17] = PILIH(WS, i + 1);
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

// ---------------------------------------------------------------------------
// Infrastruktur ukur
// ---------------------------------------------------------------------------
function makeCache() {
  const store = new Map();
  const cost = { cache: 0, rejected: 0, puts: 0, gets: 0, keys: 0 };
  return {
    cost,
    reset() { store.clear(); cost.cache = 0; cost.rejected = 0; cost.puts = 0; cost.gets = 0; cost.keys = 0; },
    api: {
      get(k) { cost.gets++; cost.cache += COST.cacheGet; const v = store.get(k); return v === undefined ? null : v; },
      getAll(ks) { cost.gets += ks.length; cost.cache += COST.cacheGetAll;
        const o = {}; for (const k of ks) if (store.has(k)) o[k] = store.get(k); return o; },
      put(k,v) { cost.puts++; cost.cache += COST.cachePut;
        if (typeof v === 'string' && v.length > 102400) { cost.rejected++; return; } store.set(k,v); cost.keys = store.size; },
      putAll(o) { cost.puts++; cost.cache += COST.cachePutAll;
        for (const k in o) { if (typeof o[k] === 'string' && o[k].length > 102400) { cost.rejected++; continue; } store.set(k,o[k]); }
        cost.keys = store.size; },
      remove(k) { store.delete(k); cost.keys = store.size; }
    }
  };
}

function makeSheet(meter) {
  const s = { reads: 0 };
  s.obj = {
    getName: () => 'Lf Monitor', getSheetId: () => 123456,
    getLastRow: () => GRID.length, getLastColumn: () => TOTAL_COLS,
    getMaxRows: () => GRID.length,
    getRange(a,b,c,d) {
      let sr,sc,nr,nc;
      if (typeof a === 'string') {
        const m = a.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
        const tc = (x)=>{let n=0;for(const ch of x)n=n*26+(ch.charCodeAt(0)-64);return n;};
        sr=parseInt(m[2],10); sc=tc(m[1]);
        nr=m[4]?parseInt(m[4],10)-sr+1:1; nc=m[3]?tc(m[3])-sc+1:1;
      } else { sr=a; sc=b; nr=c; nc=d; }
      const cells = nr*nc;
      const slice = () => {
        s.reads++; meter.sheet += cells * COST.sheetPerKCell;
        const out=[];
        for(let r=0;r<nr;r++){ const src=GRID[sr+r-1]||[]; const row=[];
          for(let cc=0;cc<nc;cc++){ const v=src[sc+cc-1]; row.push(v==null?'':v); } out.push(row); }
        return out;
      };
      return { getValues: slice, getDisplayValues: slice,
        getDisplayValue: () => { s.reads++; meter.sheet += COST.sheetPerKCell;
          return String((GRID[sr-1]||[])[sc-1]||''); },
        getFormulas: () => Array.from({length:nr},()=>new Array(nc).fill('')),
        activate: () => true, setValues: () => true };
    },
    activate: () => {}, setActiveRange: (r) => r, getActiveCell: () => ({ getRow: () => 10 })
  };
  return s;
}

function newSandbox(codeText, cache, meter, sheet) {
  const sb = {
    Logger: { log: () => {} },
    CacheService: { getScriptCache: () => cache.api },
    SpreadsheetApp: {
      BorderStyle: { SOLID: 'SOLID' },
      getActiveSpreadsheet: () => ({ getActiveSheet: () => sheet.obj, getId: () => 'm', toast: () => {} }),
      getUi: () => ({ alert: () => {}, showModalDialog: () => {} })
    },
    HtmlService: { createTemplateFromFile: () => ({ evaluate(){ const o={setWidth(){return o;},setHeight(){return o;},getContent(){return '';}}; return o; } }) },
    getMonitoringSheet: () => sheet.obj,
    verifyAppSignature: () => true
  };
  vm.createContext(sb);
  vm.runInContext(codeText, sb, { filename: 'SearchBar.gs' });
  return sb;
}

// ---------------------------------------------------------------------------
// Skenario: mengetik "bearing 6205" huruf per huruf
// ---------------------------------------------------------------------------
function typingSteps(word) {
  const out = [];
  for (let i = 1; i <= word.length; i++) out.push(word.substring(0, i));
  return out;
}

function measure(label, codeText, word) {
  const cache = makeCache();
  const meter = { sheet: 0 };
  const sheet = makeSheet(meter);
  cache.reset();

  let cpu = 0;
  const steps = typingSteps(word);
  const resultsPerStep = [];

  for (const kw of steps) {
    const t0 = performance.now();
    const sb = newSandbox(codeText, cache, meter, sheet);
    let n = 0;
    try {
      const res = sb.searchKpmRows(kw, 60);
      n = (res && res.results) ? res.results.length : 0;
    } catch (e) {
      n = -1;
    }
    cpu += performance.now() - t0;
    resultsPerStep.push({ kw, n });
  }

  const calls = steps.length;
  const clientMs = calls * COST.clientCall;
  const total = clientMs + meter.sheet + cache.cost.cache + cpu;

  return { label, calls, clientMs, sheet: meter.sheet, cache: cache.cost.cache,
    cpu, total, reads: sheet.reads, rejected: cache.cost.rejected,
    cacheKeys: cache.cost.keys, steps: resultsPerStep };
}

const oldCode = fs.readFileSync(path.join(rootDir, 'scripts', 'bench', 'fixtures', 'SearchBar_old.gs'), 'utf8');
const newCode = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBar.gs'), 'utf8');
const WORD = 'bearing 6205';

const before = measure('SEBELUM', oldCode, WORD);
const after = measure('SESUDAH', newCode, WORD);

function pad(n, w = 9) { return String(n).padStart(w); }
function row(name, unit, b, a, lowerIsBetter = true) {
  const better = lowerIsBetter ? (a < b) : (a > b);
  const pct = b === 0 ? 0 : ((a - b) / b) * 100;
  const sign = pct > 0 ? '+' : '';
  console.log('  ' + name.padEnd(24) + pad(b) + pad(a) + pad(sign + pct.toFixed(0) + '%'));
}

console.log('='.repeat(78));
console.log(`PERBANDINGAN SEBELUM vs SESUDAH — ${ROWS.toLocaleString()} baris x 28 kolom`);
console.log(`Skenario: mengetik "${WORD}" huruf per huruf (${typingSteps(WORD).length} ketikan)`);
console.log('='.repeat(78));

console.log('\n  ' + 'metrik'.padEnd(24) + 'SEBELUM'.padStart(9) + 'SESUDAH'.padStart(9) + 'selisih'.padStart(9));
console.log('  ' + '-'.repeat(50));

row('Panggilan ke server', 'x', before.calls, after.calls);
row('Baca sheet (kali)', 'x', before.reads, after.reads);
row('Cache ditolak (>100KB)', 'x', before.rejected, after.rejected);
row('Waktu baca sheet (ms)', 'ms', Math.round(before.sheet), Math.round(after.sheet));
row('Waktu cache (ms)', 'ms', Math.round(before.cache), Math.round(after.cache));
row('CPU JS (ms)', 'ms', Math.round(before.cpu), Math.round(after.cpu));
row('TOTAL (ms)', 'ms', Math.round(before.total), Math.round(after.total));

console.log('\n' + '='.repeat(78));
console.log('HASIL PER KETIKAN (jumlah hasil yang dikembalikan):');
console.log('='.repeat(78));
console.log('  ' + 'ketikan'.padEnd(16) + 'SEBELUM'.padStart(10) + 'SESUDAH'.padStart(10));
console.log('  ' + '-'.repeat(36));
for (let i = 0; i < before.steps.length; i++) {
  const b = before.steps[i], a = after.steps[i];
  console.log('  "' + b.kw.padEnd(13) + '"' + pad(b.n, 10) + pad(a.n, 10));
}

console.log('\n' + '='.repeat(78));
const speedup = before.total / after.total;
console.log(`TOTAL: ${Math.round(before.total)} ms -> ${Math.round(after.total)} ms  (${speedup.toFixed(1)}x lebih cepat)`);
console.log('='.repeat(78));
