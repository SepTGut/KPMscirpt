#!/usr/bin/env node
/**
 * Mengukur dampak konkret dari tiga kandidat optimasi index Search Bar.
 *
 * Kandidat:
 *   A. Kecualikan kolom label hyperlink konstan (X=24, Y=25, Z=26, AB=28).
 *      Kolom ini berisi teks SAMA di setiap baris ("📷 Foto Asal", ...),
 *      jadi mengindeksnya hanya membuang payload + memicu false match.
 *   B. Buang field "i" (nomor kolom) dengan skema kolumnar ber-bitmask.
 *   C. Ringkas field "d" (teks tampilan) — hanya untuk verifikasi proporsi.
 *
 * Usage: node scripts/bench/bench_index_optimize.mjs  (bandingkan sebelum/sesudah)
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

// Kolom yang isinya label hyperlink KONSTAN per baris (lihat createHyperlinkFormula)
const LINK_LABEL_COLS = [24, 25, 26, 28]; // X Foto Berangkat, Y Foto Tiba, Z GPS, AB Foto Diterima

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
  let seq = 1;
  for (let i = 0; i < rows; i++) {
    const row = new Array(TOTAL_COLS).fill('');
    const first = i % 3 === 0;
    if (first) seq++;
    row[0] = i + 1;
    row[1] = '0' + ((i % 28) + 1) + '/11/2026 08:30:00';
    row[2] = first ? String(seq).padStart(3, '0') + '/PPO/LF/XI/2026' : '';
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
    // Kolom hyperlink: label KONSTAN di semua baris
    row[23] = '📷 Foto Asal';
    row[24] = '📷 Foto Tiba';
    row[25] = '🗺️ Buka Rute Maps';
    row[26] = P(PIC, i + 2);
    row[27] = '📸 Bukti Diterima';
    grid.push(row);
  }
  return grid;
}

function loadSearchBar(grid) {
  const sandbox = {
    Logger: { log: () => {} },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    CacheService: { getScriptCache: () => ({ get: () => null, getAll: () => ({}), put: () => {}, putAll: () => {} }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ toast: () => {} }), getUi: () => ({ alert: () => {}, showModalDialog: () => {} }) },
    HtmlService: { createTemplateFromFile: () => ({ evaluate: () => ({ setWidth: () => ({ setHeight: () => {} }) }) }) },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'KPMn.gs'), 'utf8'), sandbox, { filename: 'KPMn.gs' });
  sandbox.getMonitoringSheet = () => null;
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBar.gs'), 'utf8'), sandbox, { filename: 'SearchBar.gs' });

  const sheet = {
    getName: () => 'Lf Monitor', getSheetId: () => 1234,
    getLastRow: () => 9 + grid.length, getLastColumn: () => TOTAL_COLS,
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
        getDisplayValues() { return r.getValues().map((x) => x.map((v) => String(v))); },
        getFormulas: () => { const o = []; for (let i = 0; i < numRows; i++) o.push(new Array(numCols).fill('')); return o; },
      };
      return r;
    },
  };
  return { sandbox, sheet };
}

const kb = (n) => (n / 1024).toFixed(0) + ' KB';

/**
 * Skema usulan: kolom disimpan sebagai string ber-bitmask.
 *  - "m": 28 karakter, '0'/'1' menandai ada/tidaknya nilai (menggantikan field "i").
 *  - "c": array compact hanya untuk kolom yang bertanda 1.
 *  - "d": teks tampilan (dipertahankan).
 */
function transformToProposed(index) {
  const rows = [];
  for (const row of index.rows) {
    let mask = '';
    const present = {};
    for (let k = 0; k < row.i.length; k++) present[row.i[k]] = row.c[k];
    for (let col = 1; col <= TOTAL_COLS; col++) {
      if (LINK_LABEL_COLS.indexOf(col) !== -1) { mask += '0'; continue; }
      mask += present[col] !== undefined ? '1' : '0';
    }
    const compact = [];
    for (let col = 1; col <= TOTAL_COLS; col++) {
      if (mask[col - 1] === '1') compact.push(present[col]);
    }
    if (!compact.length) continue;
    rows.push({ r: row.r, m: mask, c: compact, d: row.d });
  }
  return { rows, tokens: index.tokens, columnLabels: index.columnLabels };
}

console.log('\n============================================================================');
console.log('DAMPAK KANDIDAT OPTIMASI PADA PAYLOAD INDEX');
console.log('============================================================================\n');

for (const rows of [1500, 3000, 5000]) {
  const grid = buildGrid(rows);
  const { sandbox, sheet } = loadSearchBar(grid);

  const current = sandbox.buildSearchIndex_(sheet, 9 + rows, TOTAL_COLS);
  const proposed = transformToProposed(current);

  const curJson = JSON.stringify(current);
  const proJson = JSON.stringify(proposed);

  const curB = Buffer.byteLength(curJson, 'utf8');
  const proB = Buffer.byteLength(proJson, 'utf8');
  const curGz = zlib.gzipSync(Buffer.from(curJson, 'utf8')).length;
  const proGz = zlib.gzipSync(Buffer.from(proJson, 'utf8')).length;

  const perRow = (b) => Math.round(b / current.rows.length);

  console.log(`  ${rows} baris`);
  console.log(`    sekarang : ${kb(curB).padStart(8)} mentah / ${kb(curGz).padStart(6)} gzip  (${perRow(curB)} B/baris)`);
  console.log(`    usulan   : ${kb(proB).padStart(8)} mentah / ${kb(proGz).padStart(6)} gzip  (${perRow(proB)} B/baris)`);
  console.log(`    selisih  : ${(((proB - curB) / curB) * 100).toFixed(1)}%`);
  console.log('');
}

// ---------------------------------------------------------------------------
// Berapa baris yang bisa masuk ambang 3000 setelah optimasi?
// ---------------------------------------------------------------------------
{
  const rows = 3000;
  const grid = buildGrid(rows);
  const { sandbox, sheet } = loadSearchBar(grid);
  const current = sandbox.buildSearchIndex_(sheet, 9 + rows, TOTAL_COLS);
  const proposed = transformToProposed(current);
  const perRowCur = Buffer.byteLength(JSON.stringify(current)) / current.rows.length;
  const perRowPro = Buffer.byteLength(JSON.stringify(proposed)) / proposed.rows.length;

  // Anggap batas praktis adalah ukuran payload saat ini di 3000 baris
  const budgetBytes = perRowCur * 3000;
  const proCapacity = Math.floor(budgetBytes / perRowPro);

  console.log('============================================================================');
  console.log('EFEK PADA AMBANG MODE KLIEN (batas 3.000 baris saat ini)');
  console.log('============================================================================\n');
  console.log(`  payload/baris sekarang : ${Math.round(perRowCur)} B`);
  console.log(`  payload/baris usulan   : ${Math.round(perRowPro)} B`);
  console.log(`  Dengan anggaran payload yang SAMA, mode klien bisa menampung`);
  console.log(`  ${proCapacity} baris (naik ${(((proCapacity - 3000) / 3000) * 100).toFixed(0)}% dari 3.000).`);
  console.log('');
  console.log('  Di atas ambang itu, tiap ketikan = 1 round-trip ~250ms.');
  console.log('  Artinya setiap kenaikan kapasitas = kecepatan ketik yang tetap instan.');
  console.log('');
}
