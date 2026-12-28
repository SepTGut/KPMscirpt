#!/usr/bin/env node
/**
 * Mengukur ukuran payload index Search Bar yang dikirim ke dialog klien.
 *
 * Tujuannya menjawab satu pertanyaan: pada jumlah baris berapa index masih
 * layak dikirim utuh ke browser? Di atas SEARCH_CLIENT_INDEX_MAX_ROWS (3000),
 * dialog jatuh ke mode hybrid = 250ms round-trip PER KETIKAN.
 *
 * Usage: node scripts/bench/bench_index_payload.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const TOTAL_COLS = 28;

// --- Dataset realistis (mirror bench_search_bar.mjs) ---
const KODES = ['22B58SP83101ASX00', '22D17KU00015GCX00', 'MTR-00123', 'KIPAS-5X5',
  'AUTOSOL-1', 'LED-HIJAU', 'RESISTOR-15K', 'VELCRO-2CM', 'MATA-BOR-5MM',
  'SKUN-FORK', 'STICKER-A3', 'BEARING-6205'];
const SPEKS = ['Connector Housing Harting 09 32 018', 'Skun Fork non Insulated KSP SNB',
  'Bearing 6205 C3', 'Bearing 6206 C3', 'Kipas Fan 5x5cm 24V', 'Autosol Pasta 100gr',
  'LED Hijau 5mm', 'Resistor 1,5k Ohm', 'Velcro 2cm', 'Mata Bor Nachi 5mm'];
const WS = ['Candi Sewu', 'Tiron', 'Sukosari', 'Remul'];
const PIC = ['AANG', 'EKO', 'RULI', 'EGI', 'NUGRAHA', 'TAUFIQ'];
const P = (a, i) => a[i % a.length];

function buildGrid(rows) {
  const grid = [];
  let noLfSeq = 1;
  for (let i = 0; i < rows; i++) {
    const row = new Array(TOTAL_COLS).fill('');
    const isFirstOfGroup = i % 3 === 0;
    if (isFirstOfGroup) noLfSeq++;
    row[0] = i + 1;
    row[1] = '0' + ((i % 28) + 1) + '/11/2026 08:30:00';
    row[2] = isFirstOfGroup ? String(noLfSeq).padStart(3, '0') + '/PPO/LF/XI/2026' : '';
    row[3] = (i % 3) + 1;
    row[4] = P(KODES, i);
    row[5] = P(SPEKS, i);
    row[6] = 'WBS-' + (1000 + (i % 50));
    row[7] = 'Proyek ' + P(['Alpha', 'Beta', 'Gamma'], i);
    row[8] = P(['Pick Up', 'Truk', 'Trailer'], i);
    row[9] = 'BATCH-' + (i % 20);
    row[10] = (i % 40) + 1;
    row[11] = (i % 40) + 1;
    row[12] = P(['PCS', 'SET', 'UNIT', 'M'], i);
    row[13] = 'SN' + (100000 + i);
    row[14] = P(PIC, i);
    row[15] = P(['', 'Urgent', 'Rutin'], i);
    row[16] = P(WS, i);
    row[17] = P(WS, i + 1);
    row[18] = 'Driver ' + (i % 15);
    row[19] = '08:30:00';
    row[20] = '10:15:00';
    row[21] = '01:45:00';
    row[22] = P(['Baru Dibuat', 'Belum Berangkat', 'Jalan', 'Tiba', 'Selesai'], i);
    row[23] = '📷 Foto Asal';
    row[24] = '📷 Foto Tiba';
    row[25] = '🗺️ Buka Rute Maps';
    row[26] = P(PIC, i + 2);
    row[27] = '📸 Bukti Diterima';
    grid.push(row);
  }
  return grid;
}

// --- Muat fungsi SearchBar.gs ke sandbox ---
function loadSearchBar(grid) {
  const sandbox = {
    Logger: { log: () => {} },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    CacheService: {
      getScriptCache: () => ({
        get: () => null, getAll: () => ({}), put: () => {}, putAll: () => {},
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ toast: () => {} }),
      getUi: () => ({ alert: () => {}, showModalDialog: () => {} }),
    },
    HtmlService: {
      createTemplateFromFile: () => ({ evaluate: () => ({ setWidth: () => ({ setHeight: () => {} }) }) }),
    },
  };
  vm.createContext(sandbox);

  // Konstanta kolom dari KPMn.gs dibutuhkan SearchBar.gs
  const kpmn = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'KPMn.gs'), 'utf8');
  vm.runInContext(kpmn, sandbox, { filename: 'KPMn.gs' });
  sandbox.getMonitoringSheet = () => null;

  const searchBar = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBar.gs'), 'utf8');
  vm.runInContext(searchBar, sandbox, { filename: 'SearchBar.gs' });

  // Stub sheet yang mengembalikan grid kita
  const sheet = {
    getName: () => 'Lf Monitor',
    getSheetId: () => 1234,
    getLastRow: () => 9 + grid.length,
    getLastColumn: () => TOTAL_COLS,
    getMaxRows: () => 9 + grid.length + 100,
    getRange(row, col, numRows, numCols) {
      const r = {
        getValues: () => {
          const out = [];
          for (let i = 0; i < numRows; i++) {
            const src = grid[row - 10 + i] || new Array(TOTAL_COLS).fill('');
            out.push(src.slice(col - 1, col - 1 + numCols));
          }
          return out;
        },
        getDisplayValues() { return r.getValues().map((row) => row.map((v) => String(v))); },
        getFormulas: () => {
          const out = [];
          for (let i = 0; i < numRows; i++) out.push(new Array(numCols).fill(''));
          return out;
        },
      };
      return r;
    },
  };

  return { sandbox, sheet };
}

const kb = (n) => (n / 1024).toFixed(0) + ' KB';
const mb = (n) => (n / 1024 / 1024).toFixed(2) + ' MB';

console.log('\n============================================================================');
console.log('UKURAN PAYLOAD INDEX SEARCH BAR (yang dikirim ke dialog klien)');
console.log('============================================================================\n');

const ROW_SET = [500, 1500, 3000, 5000, 10000];

console.log('  baris   JSON mentah   gzip      mode         per-barış');
console.log('  ----------------------------------------------------------------');

for (const rows of ROW_SET) {
  const grid = buildGrid(rows);
  const { sandbox, sheet } = loadSearchBar(grid);

  const index = sandbox.buildSearchIndex_(sheet, 9 + rows, TOTAL_COLS);
  const json = JSON.stringify(index);

  const rawBytes = Buffer.byteLength(json, 'utf8');
  const gzBytes = zlib.gzipSync(Buffer.from(json, 'utf8')).length;
  const mode = index.rows.length <= 3000 ? 'klien (0 RT)' : 'hybrid (250ms/ketik)';

  console.log(
    '  ' + String(rows).padStart(5) +
    '   ' + kb(rawBytes).padStart(9) +
    '   ' + kb(gzBytes).padStart(7) +
    '   ' + mode.padEnd(20) +
    '  ' + Math.round(rawBytes / index.rows.length) + ' B'
  );
}

// ---------------------------------------------------------------------------
// Rincian komposisi payload: field mana yang paling berat?
// ---------------------------------------------------------------------------
{
  const rows = 3000;
  const grid = buildGrid(rows);
  const { sandbox, sheet } = loadSearchBar(grid);
  const index = sandbox.buildSearchIndex_(sheet, 9 + rows, TOTAL_COLS);

  let cBytes = 0, mBytes = 0, dBytes = 0, rBytes = 0, cells = 0;
  for (const row of index.rows) {
    cBytes += Buffer.byteLength(JSON.stringify(row.c), 'utf8');
    mBytes += Buffer.byteLength(JSON.stringify(row.m || ''), 'utf8');
    dBytes += Buffer.byteLength(JSON.stringify(row.d), 'utf8');
    rBytes += String(row.r).length;
    cells += row.c.length;
  }

  const total = cBytes + mBytes + dBytes + rBytes;
  const pct = (n) => ((n / total) * 100).toFixed(1) + '%';

  console.log('\n============================================================================');
  console.log('KOMPOSISI PAYLOAD — 3.000 baris (ambang mode klien)');
  console.log('============================================================================\n');
  console.log(`  rata-rata kolom non-kosong/baris : ${(cells / index.rows.length).toFixed(1)}`);
  console.log(`  total sel ter-index              : ${cells}`);
  console.log('');
  console.log(`  field "c" (compact per kolom)    : ${kb(cBytes).padStart(9)}  ${pct(cBytes)}`);
  console.log(`  field "d" (teks tampilan)        : ${kb(dBytes).padStart(9)}  ${pct(dBytes)}`);
  console.log(`  field "m" (bitmask kolom 28 chr) : ${kb(mBytes).padStart(9)}  ${pct(mBytes)}`);
  console.log(`  field "r" (offset baris)         : ${kb(rBytes).padStart(9)}  ${pct(rBytes)}`);
  console.log(`  ${'─'.repeat(50)}`);
  console.log(`  TOTAL                            : ${kb(total).padStart(9)}`);
  console.log('');
  console.log('  CATATAN: field "m" (bitmask) menggantikan field "i" (array nomor');
  console.log('  kolom) pada skema v4. Nomor kolom kini disimpulkan dari posisi bit.');
}
console.log('');
