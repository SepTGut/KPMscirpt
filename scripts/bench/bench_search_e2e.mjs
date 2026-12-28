#!/usr/bin/env node
/**
 * Benchmark end-to-end: membuktikan dampak ketiga optimasi pada pengalaman user.
 *
 * Model biaya GAS (sama dengan bench_search_bar.mjs):
 *   - panggilan klien->server: 250ms  <-- KOMPONEN DOMINAN (92%)
 *   - baca sheet: 0.9ms per 1000 sel
 *   - cache get/put: 4ms per key
 *
 * Yang diukur: total waktu untuk satu sesi mengetik 12 karakter, pada berbagai
 * skenario jumlah baris. Perbedaan utama bukan CPU, tapi APAKAH pencarian
 * sepenuhnya terjadi di klien (0 round-trip) atau hybrid (250ms per ketikan).
 *
 * Usage: node scripts/bench/bench_search_e2e.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const TOTAL_COLS = 28;
const START_ROW = 10;
const TYPING = 12;
const CLIENT_CALL_MS = 250;

const KODES = ['22B58SP83101ASX00', 'MTR-00123', 'KIPAS-5X5', 'AUTOSOL-1', 'LED-HIJAU',
  'RESISTOR-15K', 'VELCRO-2CM', 'MATA-BOR-5MM', 'SKUN-FORK', 'BEARING-6205'];
const SPEKS = ['Connector Housing Harting', 'Bearing 6205 C3', 'Kipas Fan 5x5cm 24V',
  'Autosol Pasta 100gr', 'LED Hijau 5mm', 'Resistor 1,5k Ohm', 'Mata Bor Nachi 5mm'];
const WS = ['Candi Sewu', 'Tiron', 'Sukosari', 'Remul'];
const P = (a, i) => a[i % a.length];

/** Membangun grid dengan kontrol distribusi bulan. */
function buildGrid(totalRows, monthsBack) {
  const grid = [];
  for (let i = 0; i < totalRows; i++) {
    const row = new Array(TOTAL_COLS).fill('');
    // Distribusikan baris ke bulan-bulan lampau, terbaru = bulan sekarang.
    const monthIdx = monthsBack - 1 - (i % monthsBack);
    const now = new Date(2026, 11, 1); // Des 2026
    const d = new Date(now.getFullYear(), now.getMonth() - monthIdx, 1 + (i % 27));
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    row[0] = i + 1;
    row[1] = dd + '/' + mm + '/' + d.getFullYear() + ' 08:30:00';
    row[2] = P(KODES, i) + '/PPO/LF/' + mm + '/' + d.getFullYear();
    row[3] = (i % 3) + 1;
    row[4] = P(KODES, i);
    row[5] = P(SPEKS, i);
    row[12] = 'PCS';
    row[14] = 'AANG';
    row[16] = P(WS, i);
    row[17] = P(WS, i + 1);
    row[18] = 'Driver ' + (i % 15);
    row[22] = 'Tiba';
    row[23] = '📷 Foto Asal';
    row[24] = '📷 Foto Tiba';
    row[25] = '🗺️ Buka Rute Maps';
    row[27] = '📸 Bukti Diterima';
    grid.push(row);
  }
  return grid;
}

function makeSandbox(grid, docProps = new Map()) {
  const sandbox = {
    Logger: { log: () => {} },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    CacheService: {
      getScriptCache: () => ({ get: () => null, getAll: () => ({}), put: () => {}, putAll: () => {}, remove: () => {}, removeAll: () => {} }),
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }),
      getDocumentProperties: () => ({
        getProperty: (k) => (docProps.has(k) ? docProps.get(k) : null),
        setProperty: (k, v) => docProps.set(k, v),
        deleteProperty: (k) => docProps.delete(k),
      }),
    },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ toast: () => {} }), getUi: () => ({ alert: () => {}, showModalDialog: () => {} }) },
    Utilities: { formatDate: () => '04/12/2026 09:00:00' },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'KPMn.gs'), 'utf8'), sandbox, { filename: 'KPMn.gs' });
  sandbox.getMonitoringSheet = () => null;
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'RowFilter.gs'), 'utf8'), sandbox, { filename: 'RowFilter.gs' });
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBar.gs'), 'utf8'), sandbox, { filename: 'SearchBar.gs' });

  const sheet = {
    getName: () => 'Lf Monitor', getSheetId: () => 777,
    getLastRow: () => START_ROW + grid.length - 1, getLastColumn: () => TOTAL_COLS,
    getMaxRows: () => START_ROW + grid.length + 100,
    getRange(row, col, numRows, numCols) {
      const r = {
        getValues: () => {
          const out = [];
          for (let i = 0; i < numRows; i++) {
            const src = grid[row - START_ROW + i] || new Array(TOTAL_COLS).fill('');
            out.push(src.slice(col - 1, col - 1 + numCols));
          }
          return out;
        },
        getDisplayValues() { return r.getValues().map((x) => x.map((v) => String(v))); },
        getFormulas: () => { const o = []; for (let i = 0; i < numRows; i++) o.push(new Array(numCols).fill('')); return o; },
      };
      return r;
    },
  };
  return { sandbox, sheet };
}

const kb = (n) => (n / 1024).toFixed(0) + ' KB';

console.log('\n' + '='.repeat(78));
console.log('BENCHMARK END-TO-END: DAMPAK OPTIMASI PADA WAKTU KETIK');
console.log('='.repeat(78));
console.log('\nModel biaya: 1 panggilan klien->server = 250ms (komponen dominan)');
console.log('Skenario   : user mengetik 12 karakter, hasil harus muncul setiap ketikan\n');
console.log('  total baris   window   payload klien   mode         total waktu');
console.log('  ' + '-'.repeat(70));

const CASES = [
  { rows: 500, months: 6 },
  { rows: 1500, months: 12 },
  { rows: 3000, months: 12 },
  { rows: 6000, months: 24 },
  { rows: 12000, months: 24 },
];

for (const c of CASES) {
  const grid = buildGrid(c.rows, c.months);
  const { sandbox, sheet } = makeSandbox(grid);

  const lastRow = START_ROW + grid.length - 1;
  const index = sandbox.buildSearchIndex_(sheet, lastRow, TOTAL_COLS);
  const scope = sandbox.resolveSearchMonthScope_(index, sheet);
  const scopedRows = sandbox.filterIndexRowsByMonths_(index.rows, scope.scopeMonths);

  const clientPayload = { rows: scopedRows, columnLabels: index.columnLabels };
  const payloadBytes = Buffer.byteLength(JSON.stringify(clientPayload), 'utf8');
  const perRow = payloadBytes / Math.max(scopedRows.length, 1);

  // Keputusan mode: klien bila baris dalam scope <= ambang
  const MAX_ROWS = 3000;
  const clientMode = scopedRows.length <= MAX_ROWS;

  // Total waktu: mode klien = 0 round-trip setelah load; hybrid = 250ms/ketikan
  const totalMs = clientMode ? 0 : TYPING * CLIENT_CALL_MS;

  const modeLabel = clientMode ? 'klien (0 RT)' : 'hybrid 250ms';

  console.log(
    '  ' + String(c.rows).padStart(11) +
    '   ' + String(scope.scopeMonths.length + ' bln').padStart(7) +
    '   ' + kb(payloadBytes).padStart(12) +
    '   ' + modeLabel.padEnd(13) +
    '  ' + String(totalMs).padStart(6) + ' ms'
  );
}

console.log('\n' + '-'.repeat(78));
console.log('CATATAN: pada mode klien, SEMUA ketikan setelah dialog terbuka = 0 round-trip.');
console.log('Optimasi payload membuat lebih banyak baris muat di mode klien; partisi');
console.log('bulan membuat jumlah baris itu TIDAK tumbuh seiring bertambahnya riwayat.\n');
