#!/usr/bin/env node
/**
 * Benchmark Search Bar dengan MODEL BIAYA REALISTIS Google Apps Script.
 *
 * Kenapa perlu model biaya?
 * Di GAS, `getDisplayValues()` pada grid besar memakan ~500-2000ms (baca Sheets
 * API), sedangkan komputasi JS murni jauh lebih murah. Benchmark murni-CPU
 * menyesatkan karena mengabaikan round-trip yang sebenarnya mendominasi.
 *
 * Model biaya yang dipakai (dikalibrasi dari pengalaman umum GAS):
 *   - getDisplayValues() grid: 0.9ms per 1000 sel  (≈ 1000ms untuk 42k sel)
 *   - CacheService get/put per key: 4ms (round-trip)
 *   - CacheService getAll(n keys): 6ms (satu round-trip)
 *   - Setiap pemanggilan function dari klien (google.script.run): 250ms overhead
 *
 * Usage: node scripts/bench/bench_search_bar.mjs [--rows=1500] [--typing=6]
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
const getArg = (n, d) => {
  const hit = args.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.split('=')[1] : d;
};
const ROWS = parseInt(getArg('rows', '1500'), 10);
const TYPING = parseInt(getArg('typing', '6'), 10);

// --- Model biaya GAS (ms) ---
const COST = {
  sheetPerKCell: 0.0009,   // 0.9ms per 1000 sel
  cacheGet: 4,
  cacheGetAll: 6,
  cachePut: 4,
  cachePutAll: 8,
  clientCall: 250
};

const TOTAL_COLS = 28;

// ---------------------------------------------------------------------------
// Dataset
// ---------------------------------------------------------------------------
const KODES = ['22B58SP83101ASX00', '22D17KU00015GCX00', 'MTR-00123', 'MTR-00124',
  'KIPAS-5X5', 'AUTOSOL-1', 'LED-HIJAU', 'LED-MERAH', 'HOUSING-LED', 'RESISTOR-15K',
  'VELCRO-2CM', 'MATA-BOR-5MM', 'SKUN-FORK', 'STICKER-A3', 'BEARING-6205'];
const SPEKS = ['Connector Housing Harting 09 32 018', 'Skun Fork non Insulated KSP SNB',
  'Bearing 6205 C3', 'Bearing 6206 C3', 'Kipas Fan 5x5cm 24V', 'Autosol Pasta 100gr',
  'LED Hijau 5mm', 'LED Merah 5mm', 'Housing LED 5mm', 'Resistor 1,5k Ohm', 'Velcro 2cm',
  'Mata Bor Nachi 5mm', 'Sticker A3 Glossy'];
const PILIH = (a, i) => a[i % a.length];
const WS = ['Candi Sewu', 'Tiron', 'Sukosari', 'Remul'];

const GRID = (() => {
  const g = [];
  for (let r = 1; r <= 9; r++) g.push(new Array(TOTAL_COLS).fill(''));
  g[7] = ['NO', 'Post Date', 'No LF', 'Item', 'Kode Material', 'Spesifikasi', 'WBS', 'Proyek',
    'Type Car', 'TS/Batch/Set', 'Qty Diminta', 'Qty Diserahkan', 'UoM', 'SN', 'PIC KPM',
    'Keterangan', 'Dari/ws awal', 'Tujuan/ws tujuan', 'Driver', 'Waktu Berangkat', 'Waktu Tiba',
    'Durasi', 'Status Tracking', 'Foto Berangkat', 'Foto Tiba', 'GPS Track', 'Penerima', 'Foto Diterima'];
  g[3][9] = 'bearing 6205';
  for (let i = 0; i < ROWS; i++) {
    const row = new Array(TOTAL_COLS).fill('');
    row[1] = '1' + (i % 9 + 1) + '/01/2026';
    row[2] = String(1 + Math.floor(i / 3)).padStart(3, '0') + '/PPO/LF/IX/2026';
    row[3] = (i % 3) + 1;
    row[4] = PILIH(KODES, i);
    row[5] = PILIH(SPEKS, i);
    row[6] = 'WBS-' + (1000 + (i % 50));
    row[7] = PILIH(['Proyek Alpha', 'Proyek Beta', 'Proyek Gamma', 'Proyek Delta', 'All'], i);
    row[8] = 'Car-' + (i % 5);
    row[9] = 'TS-' + (i % 7);
    row[10] = (i % 9) + 1;
    row[11] = (i % 9) + 1;
    row[12] = 'PCS';
    row[13] = 'SN-' + (100000 + i);
    row[14] = PILIH(['Aang', 'Budi', 'Citra', 'Dewi'], i);
    row[15] = i % 4 === 0 ? 'Catatan item ' + i : '';
    row[16] = PILIH(WS, i);
    row[17] = PILIH(WS, i + 1);
    row[18] = PILIH(['Sutrisno', 'Wawan', 'Bagus', 'Hendra'], i);
    row[19] = '08:00'; row[20] = '09:30'; row[21] = '01:30';
    row[22] = PILIH(['Antri', 'Jalan', 'Tiba', 'Diterima'], i);
    row[23] = 'https://drive.google.com/file/d/1Berangkat' + i + 'AAAAAAAAAAAAAAAAAAAAAAAA/view';
    row[24] = 'https://drive.google.com/file/d/1Tiba' + i + 'BBBBBBBBBBBBBBBBBBBBBBBBBBBB/view';
    row[25] = 'https://maps.google.com/?q=-7.6' + (i % 9) + ',111.5' + (i % 9);
    row[26] = PILIH(['Budi', 'Aang', 'Sari', 'Joko'], i);
    row[27] = 'https://drive.google.com/file/d/1Diterima' + i + 'CCCCCCCCCCCCCCCCCCCCCCCC/view';
    g.push(row);
  }
  return g;
})();

// ---------------------------------------------------------------------------
// CacheService tiruan yang JUGA menghitung biaya model
// ---------------------------------------------------------------------------
function makeCache() {
  const store = new Map();
  const cost = { total: 0 };
  return {
    store, cost,
    reset() { store.clear(); cost.total = 0; },
    api: {
      get(k) {
        cost.total += COST.cacheGet;
        const v = store.get(k);
        return v === undefined ? null : v;
      },
      getAll(ks) {
        cost.total += COST.cacheGetAll;
        const out = {};
        for (const k of ks) if (store.has(k)) out[k] = store.get(k);
        return out;
      },
      put(k, v) {
        cost.total += COST.cachePut;
        if (typeof v === 'string' && v.length > 102400) return;
        store.set(k, v);
      },
      putAll(obj) {
        cost.total += COST.cachePutAll;
        for (const k of Object.keys(obj)) {
          if (typeof obj[k] === 'string' && obj[k].length > 102400) continue;
          store.set(k, obj[k]);
        }
      },
      remove(k) { store.delete(k); }
    }
  };
}

// ---------------------------------------------------------------------------
// Sandbox per panggilan (context baru seperti GAS)
// ---------------------------------------------------------------------------
const code = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBar.gs'), 'utf8');

function buildSheet(costMeter) {
  return {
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
      const cells = nr * nc;
      const slice = () => {
        costMeter.sheet += cells * COST.sheetPerKCell;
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
        getDisplayValue: () => {
          costMeter.sheet += COST.sheetPerKCell;
          return String((GRID[sr - 1] || [])[sc - 1] || '');
        },
        getFormulas: () => Array.from({ length: nr }, () => new Array(nc).fill('')),
        activate: () => true, setValues: () => true
      };
    },
    activate: () => {}, setActiveRange: (r) => r, getActiveCell: () => ({ getRow: () => 10 })
  };
}

function newSandbox(cache, costMeter) {
  const sheet = buildSheet(costMeter);
  const sb = {
    Logger: { log: () => {} },
    CacheService: { getScriptCache: () => cache.api },
    SpreadsheetApp: {
      BorderStyle: { SOLID: 'SOLID' },
      getActiveSpreadsheet: () => ({ getActiveSheet: () => sheet, getId: () => 'm', toast: () => {} }),
      getUi: () => ({ alert: () => {}, showModalDialog: () => {} })
    },
    HtmlService: { createTemplateFromFile: () => ({ evaluate() { const o = { setWidth() { return o; }, setHeight() { return o; }, getContent() { return ''; } }; return o; } }) },
    getMonitoringSheet: () => sheet,
    verifyAppSignature: () => true
  };
  vm.createContext(sb);
  vm.runInContext(code, sb, { filename: 'SearchBar.gs' });
  return sb;
}

// ---------------------------------------------------------------------------
// Skenario: user mengetik berurutan
// ---------------------------------------------------------------------------
const FULL = 'bearing 6205';
const typingSteps = [];
for (let i = 1; i <= FULL.length; i++) typingSteps.push(FULL.substring(0, i));

function runScenario(label, cache, costMeter) {
  costMeter.sheet = 0;
  costMeter.cpu = 0;
  cache.reset();

  const perKeystroke = [];
  let totalCalls = 0;

  for (const kw of typingSteps) {
    const t0 = performance.now();
    const sb = newSandbox(cache, costMeter);
    sb.searchKpmRows(kw, 60);
    const t1 = performance.now();
    costMeter.cpu += (t1 - t0);
    totalCalls++;
    perKeystroke.push({ kw, cpu: t1 - t0 });
  }

  const totalMs = costMeter.sheet + cache.cost.total + costMeter.cpu + totalCalls * COST.clientCall;
  return { label, totalMs, perKeystroke, calls: totalCalls, sheet: costMeter.sheet, cache: cache.cost.total, cpu: costMeter.cpu };
}

const cache = makeCache();
const costMeter = { sheet: 0, cpu: 0 };
const result = runScenario('typing', cache, costMeter);

console.log('='.repeat(76));
console.log(`BENCHMARK SEARCH BAR — ${ROWS.toLocaleString()} baris x ${TOTAL_COLS} kolom (${(ROWS * TOTAL_COLS).toLocaleString()} sel)`);
console.log('='.repeat(76));
console.log('\nModel biaya GAS: sheet 0.9ms/1000sel, cache get 4ms, getAll 6ms, putAll 8ms,');
console.log('                 tiap panggilan klien->server 250ms\n');

console.log(`Skenario: user mengetik "${FULL}" huruf per huruf (${typingSteps.length} ketikan)\n`);
console.log('  ketikan        CPU(ms)');
console.log('  ' + '-'.repeat(30));
for (const s of result.perKeystroke) {
  console.log('  "' + s.kw.padEnd(12) + '"' + s.cpu.toFixed(1).padStart(10));
}

console.log('\n' + '='.repeat(76));
console.log('TOTAL WAKTU (model):');
console.log('='.repeat(76));
console.log(`  panggilan klien : ${String(result.calls).padStart(4)} x ${COST.clientCall}ms = ${(result.calls * COST.clientCall).toFixed(0).padStart(7)} ms`);
console.log(`  baca sheet      : ${result.sheet.toFixed(0).padStart(4)} ms`);
console.log(`  cache           : ${result.cache.toFixed(0).padStart(4)} ms`);
console.log(`  CPU JS          : ${result.cpu.toFixed(0).padStart(4)} ms`);
console.log('  ' + '-'.repeat(50));
console.log(`  TOTAL           : ${result.totalMs.toFixed(0).padStart(4)} ms`);
console.log('='.repeat(76));
console.log(`\n  Sheet dibaca ulang: ${result.sheet > 0 ? '1x (wajar)' : '0x'}`);
console.log(`  Rata-rata per ketikan: ${(result.totalMs / typingSteps.length).toFixed(0)} ms`);
