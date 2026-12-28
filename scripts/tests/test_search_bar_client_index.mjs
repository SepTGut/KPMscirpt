#!/usr/bin/env node
/**
 * Test mesin pencarian SISI KLIEN pada apps/gas/SearchBarDialog.html.
 *
 * Fokus utama: hasil pencarian di klien harus SAMA dengan hasil di server,
 * karena keduanya mengimplementasikan skoring yang sama secara terpisah.
 * Ini mencegah divergensi diam-diam saat salah satu diubah.
 *
 * Usage: node scripts/tests/test_search_bar_client_index.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const html = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBarDialog.html'), 'utf8');
const serverCode = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBar.gs'), 'utf8');

const blocks = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
assert.ok(blocks.length >= 1, 'SearchBarDialog.html harus punya blok <script>');

const TOTAL_COLS = 28;

// ---------------------------------------------------------------------------
// Dataset bersama
// ---------------------------------------------------------------------------
const SPEKS = ['Connector Housing Harting 09 32 018', 'Skun Fork non Insulated KSP SNB',
  'Bearing 6205 C3', 'Bearing 6206 C3', 'Kipas Fan 5x5cm 24V', 'Autosol Pasta 100gr',
  'LED Hijau 5mm', 'Bearing Housing 6205 Series'];

function buildGrid(nRows) {
  const grid = [];
  for (let r = 1; r <= 9; r++) grid.push(new Array(TOTAL_COLS).fill(''));
  grid[7] = ['NO', 'Post Date', 'No LF', 'Item', 'Kode Material', 'Spesifikasi', 'WBS', 'Proyek',
    'Type Car', 'TS/Batch/Set', 'Qty Diminta', 'Qty Diserahkan', 'UoM', 'SN', 'PIC KPM',
    'Keterangan', 'Dari/ws awal', 'Tujuan/ws tujuan', 'Driver', 'Waktu Berangkat', 'Waktu Tiba',
    'Durasi', 'Status Tracking', 'Foto Berangkat', 'Foto Tiba', 'GPS Track', 'Penerima', 'Foto Diterima'];
  const WS = ['Candi Sewu', 'Tiron', 'Sukosari'];
  for (let i = 0; i < nRows; i++) {
    const row = new Array(TOTAL_COLS).fill('');
    row[1] = '1' + (i % 9 + 1) + '/01/2026';
    row[2] = String(1 + Math.floor(i / 3)).padStart(3, '0') + '/PPO/LF/IX/2026';
    row[3] = (i % 3) + 1;
    row[4] = 'MTR-' + (100 + i);
    row[5] = SPEKS[i % SPEKS.length] + (i % 5 === 0 ? '' : ' v' + (i % 7));
    row[6] = 'WBS-' + (1000 + (i % 20));
    row[7] = 'Proyek ' + (i % 4);
    row[9] = 'TS-' + (i % 5);
    row[13] = 'SN-' + (100000 + i);
    row[14] = ['Aang', 'Budi', 'Citra'][i % 3];
    row[18] = ['Sutrisno', 'Wawan'][i % 2];
    row[22] = ['Antri', 'Jalan', 'Tiba', 'Diterima'][i % 4];
    row[26] = ['Budi', 'Aang'][i % 2];
    grid.push(row);
  }
  return grid;
}

// ---------------------------------------------------------------------------
// Bangun index dari server (memakai buildSearchIndex_ asli)
// ---------------------------------------------------------------------------
const N_ROWS = 120;
const GRID = buildGrid(N_ROWS);

function makeSheet(grid) {
  return {
    getName: () => 'Lf Monitor',
    getSheetId: () => 1,
    getLastRow: () => grid.length,
    getLastColumn: () => TOTAL_COLS,
    getMaxRows: () => grid.length,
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
          const src = grid[sr + r - 1] || [];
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
        getDisplayValue: () => String((grid[sr - 1] || [])[sc - 1] || ''),
        getFormulas: () => Array.from({ length: nr }, () => new Array(nc).fill('')),
        activate: () => true, setValues: () => true
      };
    },
    activate: () => {}, setActiveRange: (r) => r, getActiveCell: () => ({ getRow: () => 10 })
  };
}

function makeCache() {
  const store = new Map();
  return {
    api: {
      get: (k) => (store.has(k) ? store.get(k) : null),
      getAll: (ks) => { const o = {}; for (const k of ks) if (store.has(k)) o[k] = store.get(k); return o; },
      put: (k, v) => { if (v.length <= 102400) store.set(k, v); },
      putAll: (o) => { for (const k in o) if (o[k].length <= 102400) store.set(k, o[k]); },
      remove: (k) => store.delete(k)
    }
  };
}

const sheet = makeSheet(GRID);
const serverSandbox = {
  Logger: { log: () => {} },
  CacheService: { getScriptCache: () => makeCache().api },
  SpreadsheetApp: {
    BorderStyle: { SOLID: 'SOLID' },
    getActiveSpreadsheet: () => ({ getActiveSheet: () => sheet, getId: () => 'm', toast: () => {} }),
    getUi: () => ({ alert: () => {}, showModalDialog: () => {} })
  },
  HtmlService: { createTemplateFromFile: () => ({ evaluate() { const o = { setWidth() { return o; }, setHeight() { return o; }, getContent() { return ''; } }; return o; } }) },
  getMonitoringSheet: () => sheet,
  verifyAppSignature: () => true
};
vm.createContext(serverSandbox);
vm.runInContext(serverCode, serverSandbox, { filename: 'SearchBar.gs' });

const index = serverSandbox.getSearchIndex_(sheet);
assert.ok(index.rows.length > 0, 'Index server harus terbentuk');

// ---------------------------------------------------------------------------
// Siapkan klien dengan index yang sama
// ---------------------------------------------------------------------------
function buildClientSandbox(clientIndex) {
  let clientCode = blocks[0]
    .replace(/<\?!=?\s*initialKeywordJson\s*\?>/g, JSON.stringify(''))
    .replace(/<\?!=?\s*sheetNameJson\s*\?>/g, JSON.stringify('Lf Monitor'))
    .replace(/<\?!=?\s*keywordRangeJson\s*\?>/g, JSON.stringify('J4:L5'))
    .replace(/<\?!=?\s*indexVersionJson\s*\?>/g, JSON.stringify('v3_test'))
    .replace(/<\?!=?\s*clientIndexJson\s*\?>/g, JSON.stringify(clientIndex));

  assert.ok(clientCode.indexOf('<?') === -1, 'Tidak boleh ada tag template tersisa');

  function makeEl() {
    return {
      value: '', textContent: '', innerHTML: '', className: '', title: '', style: {},
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener() {}, querySelectorAll: () => [], scrollIntoView() {}, focus() {}
    };
  }
  const els = {};
  for (const id of ['searchInput', 'clearBtn', 'listWrap', 'statusText', 'countText', 'sourceTag', 'searchBox']) {
    els[id] = makeEl();
  }
  const sb = {
    document: { getElementById: (id) => els[id] || makeEl(), querySelectorAll: () => [] },
    google: { script: { run: { withSuccessHandler() { return this; }, withFailureHandler() { return this; }, searchKpmRows() {}, goToSearchRow() {} }, host: { close() {} } } },
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout: () => { },
    console: { log: () => {}, error: () => {}, warn: () => {} },
    window: { performance: { now: () => Date.now() } }
  };
  vm.createContext(sb);
  vm.runInContext(clientCode, sb, { filename: 'SearchBarDialog.html#client' });
  return sb;
}

const clientIndexPayload = {
  rows: index.rows,
  columnLabels: index.columnLabels,
  startRow: 10,
  minScore: 300,
  keyCols: [3, 4, 5, 6, 14],
  version: 'v3_test'
};
const client = buildClientSandbox(clientIndexPayload);

assert.strictEqual(vm.runInContext('CLIENT_READY', client), true, 'CLIENT_READY harus true saat index dikirim');

const searchInClientIndex = vm.runInContext('searchInClientIndex', client);
assert.strictEqual(typeof searchInClientIndex, 'function', 'searchInClientIndex harus ada');

// ---------------------------------------------------------------------------
// Test 1: hasil klien == hasil server untuk banyak kata kunci
// ---------------------------------------------------------------------------
const QUERIES = [
  'bearing 6205', 'bearing', 'mtr-100', '001/ppo/lf/ix/2026', 'sutrisno',
  'antri', 'skun fork', 'aang', 'diterima', 'tiron', 'autosol',
  'bearing housing', 'kipas fan', 'led hijau', 'proyek 2',
  'ts-3', 'wbs-1005', 'citra', 'jalan', 'budi', 'sn-100042'
];

let compared = 0;
const mismatches = [];

for (const q of QUERIES) {
  const serverRes = serverSandbox.searchKpmRows(q, 60);
  const clientRes = searchInClientIndex(q, 60);

  const sRows = serverRes.results.map(r => r.row);
  const cRows = clientRes.results.map(r => r.row);

  compared++;
  if (sRows.join(',') !== cRows.join(',')) {
    mismatches.push({
      q,
      serverCount: sRows.length,
      clientCount: cRows.length,
      serverTop: sRows.slice(0, 3),
      clientTop: cRows.slice(0, 3)
    });
  }
}

assert.strictEqual(mismatches.length, 0,
  `Hasil klien harus identik dengan server. Mismatch:\n` +
  mismatches.map(m => `  "${m.q}": server=[${m.serverTop}] (${m.serverCount}) vs client=[${m.clientTop}] (${m.clientCount})`).join('\n'));
console.log(`✓ Test 1 Passed: ${compared} kata kunci -> hasil klien IDENTIK dengan server (baris & urutan)`);

// ---------------------------------------------------------------------------
// Test 2: skor & metadata juga harus sama persis
// ---------------------------------------------------------------------------
for (const q of ['bearing 6205', 'sutrisno', 'mtr-100']) {
  const s = serverSandbox.searchKpmRows(q, 10).results;
  const c = searchInClientIndex(q, 10).results;
  assert.strictEqual(c.length, s.length, `Jumlah hasil "${q}" harus sama`);
  for (let i = 0; i < s.length; i++) {
    assert.strictEqual(c[i].row, s[i].row, `"${q}" baris ke-${i} harus sama`);
    assert.strictEqual(c[i].score, s[i].score, `"${q}" skor ke-${i} harus sama`);
    assert.strictEqual(c[i].percent, s[i].percent, `"${q}" percent ke-${i} harus sama`);
    assert.strictEqual(c[i].col, s[i].col, `"${q}" kolom ke-${i} harus sama`);
    assert.strictEqual(c[i].title, s[i].title, `"${q}" title ke-${i} harus sama`);
    assert.strictEqual(c[i].detail, s[i].detail, `"${q}" detail ke-${i} harus sama`);
  }
}
console.log('✓ Test 2 Passed: skor, percent, kolom, title & detail identik dengan server');

// ---------------------------------------------------------------------------
// Test 3: keyword kosong
// ---------------------------------------------------------------------------
const emptyRes = searchInClientIndex('   ', 60);
assert.strictEqual(emptyRes.results.length, 0);
assert.strictEqual(emptyRes.total, 0);
console.log('✓ Test 3 Passed: keyword kosong -> 0 hasil');

// ---------------------------------------------------------------------------
// Test 4: limit dihormati
// ---------------------------------------------------------------------------
const limRes = searchInClientIndex('bearing', 3);
assert.strictEqual(limRes.results.length, 3, 'Limit 3 harus tepat 3 hasil');
assert.ok(limRes.total >= 3, 'total melaporkan semua kecocokan');
console.log('✓ Test 4 Passed: limit klien dihormati');

// ---------------------------------------------------------------------------
// Test 5: tanpa index (mode hybrid) -> CLIENT_READY false
// ---------------------------------------------------------------------------
{
  const c2 = buildClientSandbox(null);
  assert.strictEqual(vm.runInContext('CLIENT_READY', c2), false,
    'Tanpa index, CLIENT_READY harus false (mode hybrid)');
  console.log('✓ Test 5 Passed: tanpa index -> CLIENT_READY false (fallback hybrid)');
}

// ---------------------------------------------------------------------------
// Test 6: performa klien — pencarian harus < 25ms untuk 120 baris
// ---------------------------------------------------------------------------
{
  const t0 = Date.now();
  const N = 20;
  for (let i = 0; i < N; i++) searchInClientIndex(QUERIES[i % QUERIES.length], 60);
  const perSearch = (Date.now() - t0) / N;
  assert.ok(perSearch < 25, `Pencarian klien harus < 25ms, dapat ${perSearch.toFixed(1)}ms`);
  console.log(`✓ Test 6 Passed: pencarian klien ${perSearch.toFixed(1)}ms per kata kunci (${N_ROWS} baris)`);
}

// ---------------------------------------------------------------------------
console.log('\n✅ Semua 6 test mesin pencari klien LULUS.\n');
