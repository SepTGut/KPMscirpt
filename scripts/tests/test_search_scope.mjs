#!/usr/bin/env node
/**
 * Test untuk partisi index Search Bar per bulan (scope 3 bulan terakhir).
 *
 * Fitur ini menyentuh hal berisiko: kalau salah, data lama bisa "hilang" dari
 * pencarian. Test di sini mengunci perilaku yang dijanjikan:
 *
 *   1. Hanya N bulan terakhir yang masuk scope default.
 *   2. Bulan yang dilipat (collapseOldestMonth) otomatis keluar dari scope.
 *   3. Baris tanpa POST DATE tetap disertakan (tidak boleh hilang).
 *   4. Bila SEMUA bulan dilipat, scope tidak boleh kosong (fallback bulan terbaru).
 *   5. Baris di luar scope benar-benar tidak dikirim ke klien.
 *   6. Kunci bulan dihitung dari kolom B memakai parser yang sama dengan RowFilter.
 *
 * Usage: node scripts/tests/test_search_scope.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const TOTAL_COLS = 28;
const START_ROW = 10;
const COL_POST_DATE = 2;

// ---------------------------------------------------------------------------
// Dataset: 6 bulan berbeda, masing-masing beberapa baris
// ---------------------------------------------------------------------------
const POST_DATES = [
  '05/01/2026 08:00:00', // Jan 2026 -> key 2026*12+0
  '06/02/2026 08:00:00',
  '07/03/2026 08:00:00',
  '08/04/2026 08:00:00',
  '09/05/2026 08:00:00',
  '10/06/2026 08:00:00', // Jun 2026 (terbaru)
];

function buildGrid({ rowsPerMonth = 2, includeUndated = false } = {}) {
  const grid = [];
  let n = 0;
  for (let m = 0; m < POST_DATES.length; m++) {
    for (let i = 0; i < rowsPerMonth; i++) {
      const row = new Array(TOTAL_COLS).fill('');
      row[0] = ++n;
      row[1] = POST_DATES[m];
      row[2] = String(m + 1).padStart(3, '0') + '/PPO/LF/' + (m + 1) + '/2026';
      row[3] = i + 1;
      row[4] = 'KODE-' + (m + 1) + '-' + (i + 1);
      row[5] = 'Material bulan ' + (m + 1);
      row[12] = 'PCS';
      row[14] = 'AANG';
      row[16] = 'Tiron';
      row[17] = 'Remul';
      row[22] = 'Baru Dibuat';
      grid.push(row);
    }
  }
  if (includeUndated) {
    const row = new Array(TOTAL_COLS).fill('');
    row[0] = ++n;
    row[1] = '';            // POST DATE kosong
    row[2] = '999/PPO/LF/XII/2026';
    row[4] = 'KODE-TANPA-TANGGAL';
    row[5] = 'Tanpa tanggal';
    grid.push(row);
  }
  return grid;
}

function makeSheet(grid, extra = {}) {
  return {
    getName: () => 'Lf Monitor',
    getSheetId: () => 4242,
    getLastRow: () => START_ROW + grid.length - 1,
    getLastColumn: () => TOTAL_COLS,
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
        getFormulas: () => {
          const o = [];
          for (let i = 0; i < numRows; i++) o.push(new Array(numCols).fill(''));
          return o;
        },
      };
      return r;
    },
    ...extra,
  };
}

function makeSandbox({ sheet, docProps = new Map() }) {
  const toasts = [];
  const sandbox = {
    Logger: { log: () => {} },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    CacheService: {
      getScriptCache: () => ({
        get: () => null, getAll: () => ({}), put: () => {}, putAll: () => {}, remove: () => {}, removeAll: () => {},
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }),
      getDocumentProperties: () => ({
        getProperty: (k) => (docProps.has(k) ? docProps.get(k) : null),
        setProperty: (k, v) => { docProps.set(k, v); },
        deleteProperty: (k) => { docProps.delete(k); },
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ toast: (m, t) => toasts.push({ m, t }) }),
      getUi: () => ({ alert: () => {}, showModalDialog: () => {} }),
    },
    Utilities: { formatDate: () => '04/12/2026 09:00:00' },
  };
  vm.createContext(sandbox);

  // KPMn.gs: konstanta kolom (MONITOR_*)
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'KPMn.gs'), 'utf8'), sandbox, { filename: 'KPMn.gs' });
  sandbox.getMonitoringSheet = () => sheet;

  // RowFilter.gs: parser bulan + state lipatan (dipakai bersama)
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'RowFilter.gs'), 'utf8'), sandbox, { filename: 'RowFilter.gs' });

  // SearchBar.gs
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBar.gs'), 'utf8'), sandbox, { filename: 'SearchBar.gs' });

  return { sandbox, toasts, docProps };
}

let passed = 0;
const ok = (n) => { passed++; console.log('✓ ' + n); };

console.log('\n=== Test partisi scope Search Bar (per bulan) ===\n');

// ---------------------------------------------------------------------------
// Test 1: default hanya 3 bulan terakhir
// ---------------------------------------------------------------------------
{
  const grid = buildGrid({ rowsPerMonth: 2 }); // 6 bulan x 2 baris = 12
  const sheet = makeSheet(grid);
  const { sandbox } = makeSandbox({ sheet });

  const index = sandbox.buildSearchIndex_(sheet, START_ROW + grid.length - 1, TOTAL_COLS);
  assert.strictEqual(index.months.length, 6, 'Harus terdeteksi 6 bulan, dapat ' + index.months.length);
  assert.ok(index.months[0] > index.months[5], 'months harus terurut terbaru dulu');

  const scope = sandbox.resolveSearchMonthScope_(index, sheet);
  assert.strictEqual(scope.scopeMonths.length, 3, 'Default window = 3 bulan');
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(scope.scopeMonths)),
    JSON.parse(JSON.stringify(index.months.slice(0, 3))),
    'Scope harus 3 bulan TERBARU'
  );

  const scopedRows = sandbox.filterIndexRowsByMonths_(index.rows, scope.scopeMonths);
  assert.strictEqual(scopedRows.length, 6, '6 baris (3 bulan x 2) masuk scope, dapat ' + scopedRows.length);
  ok('Test 1: default hanya 3 bulan terbaru masuk scope klien');
}

// ---------------------------------------------------------------------------
// Test 2: bulan yang dilipat otomatis keluar dari scope
// ---------------------------------------------------------------------------
{
  const grid = buildGrid({ rowsPerMonth: 2 });
  const sheet = makeSheet(grid);
  const { sandbox, docProps } = makeSandbox({ sheet });

  const index = sandbox.buildSearchIndex_(sheet, START_ROW + grid.length - 1, TOTAL_COLS);

  // Lipat Januari 2026 (bulan TERTUA) memakai format state tumpukan (v2).
  const jan = index.months[index.months.length - 1];
  docProps.set('COLLAPSED_MONTH_RANGES_V1', JSON.stringify({
    version: 2,
    sheetId: sheet.getSheetId(),
    sheetName: 'Lf Monitor',
    stack: [{
      year: Math.floor(jan / 12),
      month: (jan % 12) + 1,
      label: 'Januari 2026',
      ranges: [[10, 2]],
      rowCount: 2,
      lastRowSnapshot: START_ROW + grid.length - 1,
    }],
  }));

  const scope = sandbox.resolveSearchMonthScope_(index, sheet);
  assert.ok(
    JSON.parse(JSON.stringify(scope.scopeMonths)).indexOf(jan) === -1,
    'Bulan yang dilipat tidak boleh ada di scope'
  );
  assert.ok(
    JSON.parse(JSON.stringify(scope.excluded)).indexOf(jan) !== -1,
    'Bulan yang dilipat harus tercatat sebagai excluded'
  );
  ok('Test 2: bulan yang di-collapse otomatis keluar dari scope pencarian');
}

// ---------------------------------------------------------------------------
// Test 2b: BEBERAPA bulan dilipat (tumpukan) -> semuanya keluar dari scope
// ---------------------------------------------------------------------------
{
  const grid = buildGrid({ rowsPerMonth: 2 });
  const sheet = makeSheet(grid);
  const { sandbox, docProps } = makeSandbox({ sheet });

  const index = sandbox.buildSearchIndex_(sheet, START_ROW + grid.length - 1, TOTAL_COLS);

  // Lipat dua bulan tertua sekaligus (simulasi dua kali collapseOldestMonth).
  const monthsAsc = index.months.slice().reverse(); // tertua dulu
  const a = monthsAsc[0];
  const b = monthsAsc[1];
  docProps.set('COLLAPSED_MONTH_RANGES_V1', JSON.stringify({
    version: 2,
    sheetId: sheet.getSheetId(),
    sheetName: 'Lf Monitor',
    stack: [
      { year: Math.floor(a / 12), month: (a % 12) + 1, label: 'A', ranges: [[10, 2]], rowCount: 2 },
      { year: Math.floor(b / 12), month: (b % 12) + 1, label: 'B', ranges: [[14, 2]], rowCount: 2 },
    ],
  }));

  const scope = sandbox.resolveSearchMonthScope_(index, sheet);
  const scopeArr = JSON.parse(JSON.stringify(scope.scopeMonths));
  const excludedArr = JSON.parse(JSON.stringify(scope.excluded));

  assert.ok(scopeArr.indexOf(a) === -1, 'Bulan terlipat pertama harus keluar dari scope');
  assert.ok(scopeArr.indexOf(b) === -1, 'Bulan terlipat kedua harus keluar dari scope');
  assert.ok(excludedArr.indexOf(a) !== -1, 'Bulan pertama harus tercatat excluded');
  assert.ok(excludedArr.indexOf(b) !== -1, 'Bulan kedua harus tercatat excluded');

  // getCollapsedMonths() harus mengembalikan keduanya
  const collapsedMonths = sandbox.getCollapsedMonths(sheet);
  assert.strictEqual(collapsedMonths.length, 2,
    'getCollapsedMonths() harus mengembalikan seluruh tumpukan, dapat ' + collapsedMonths.length);
  ok('Test 2b: beberapa bulan terlipat (tumpukan) semuanya keluar dari scope');
}

// ---------------------------------------------------------------------------
// Test 3: baris tanpa POST DATE tetap disertakan (tidak boleh hilang)
// ---------------------------------------------------------------------------
{
  const grid = buildGrid({ rowsPerMonth: 2, includeUndated: true });
  const sheet = makeSheet(grid);
  const { sandbox } = makeSandbox({ sheet });

  const index = sandbox.buildSearchIndex_(sheet, START_ROW + grid.length - 1, TOTAL_COLS);
  const scope = sandbox.resolveSearchMonthScope_(index, sheet);
  const scopedRows = sandbox.filterIndexRowsByMonths_(index.rows, scope.scopeMonths);

  const undated = scopedRows.filter((r) => !r.k);
  assert.strictEqual(undated.length, 1,
    'Baris tanpa POST DATE harus tetap ada di scope (tidak boleh hilang), dapat ' + undated.length);
  ok('Test 3: baris tanpa POST DATE tidak hilang dari pencarian');
}

// ---------------------------------------------------------------------------
// Test 4: bila SEMUA bulan dilipat, scope tidak boleh kosong
// ---------------------------------------------------------------------------
{
  const grid = buildGrid({ rowsPerMonth: 2 });
  const sheet = makeSheet(grid);
  const { sandbox } = makeSandbox({ sheet });

  const index = sandbox.buildSearchIndex_(sheet, START_ROW + grid.length - 1, TOTAL_COLS);

  // Lipat "semua" dengan mengaku state bulan yang sama berulang tidak cukup;
  // simulasi langsung: scope harus fallback ke minimal 1 bulan.
  const scope = sandbox.resolveSearchMonthScope_({ rows: index.rows, months: [] }, sheet);
  assert.strictEqual(scope.hasPartition, false, 'Tanpa months => hasPartition false (kirim semua)');
  assert.strictEqual(scope.scopeMonths.length, 0, 'Tanpa months => scope kosong = jangan partisi');

  // Kasus semua dilipat: paksa dengan state tumpukan yang menandai satu-satunya bulan.
  const single = sandbox.buildSearchIndex_(sheet, START_ROW + 3, TOTAL_COLS); // hanya 1 bulan
  const onlyMonth = single.months[0];
  const props2 = new Map();
  props2.set('COLLAPSED_MONTH_RANGES_V1', JSON.stringify({
    version: 2,
    sheetId: sheet.getSheetId(), sheetName: 'Lf Monitor',
    stack: [{
      year: Math.floor(onlyMonth / 12), month: (onlyMonth % 12) + 1,
      label: 'X', ranges: [[10, 2]], rowCount: 2, lastRowSnapshot: 12,
    }],
  }));
  const sb2 = makeSandbox({ sheet, docProps: props2 }).sandbox;
  const scope2 = sb2.resolveSearchMonthScope_(single, sheet);
  assert.ok(scope2.scopeMonths.length >= 1,
    'Bila semua bulan dilipat, scope harus fallback minimal 1 bulan agar pencarian tetap jalan');
  ok('Test 4: tidak ada kondisi yang membuat pencarian kehilangan seluruh data');
}

// ---------------------------------------------------------------------------
// Test 5: baris di luar scope benar-benar tidak dikirim
// ---------------------------------------------------------------------------
{
  const grid = buildGrid({ rowsPerMonth: 2 });
  const sheet = makeSheet(grid);
  const { sandbox } = makeSandbox({ sheet });

  const index = sandbox.buildSearchIndex_(sheet, START_ROW + grid.length - 1, TOTAL_COLS);
  const scope = sandbox.resolveSearchMonthScope_(index, sheet);
  const scopedRows = sandbox.filterIndexRowsByMonths_(index.rows, scope.scopeMonths);

  const scopeSet = new Set(scope.scopeMonths);
  for (const row of scopedRows) {
    if (!row.k) continue;
    assert.ok(scopeSet.has(row.k), 'Baris bulan ' + row.k + ' tidak boleh lolos ke klien');
  }
  assert.ok(scopedRows.length < index.rows.length,
    'Payload klien harus lebih kecil dari total (' + scopedRows.length + ' < ' + index.rows.length + ')');
  ok('Test 5: hanya baris dalam scope yang dikirim ke browser');
}

// ---------------------------------------------------------------------------
// Test 6: kunci bulan memakai parser yang sama dengan RowFilter
// ---------------------------------------------------------------------------
{
  const grid = buildGrid({ rowsPerMonth: 1 });
  const sheet = makeSheet(grid);
  const { sandbox } = makeSandbox({ sheet });

  const index = sandbox.buildSearchIndex_(sheet, START_ROW + grid.length - 1, TOTAL_COLS);

  // Baris pertama = Januari 2026 -> key = 2026 * 12 + 0
  const expectedJan = 2026 * 12 + 0;
  assert.strictEqual(index.rows[0].k, expectedJan,
    'Kunci bulan harus 2026*12+0 untuk Januari 2026, dapat ' + index.rows[0].k);

  // Parser yang sama dipakai RowFilter -> konsistensi antar-modul
  const parsed = sandbox._parsePostDateToMonthKey_('10/06/2026 08:00:00');
  assert.strictEqual(parsed.key, 2026 * 12 + 5, 'Juni 2026 -> 2026*12+5');
  ok('Test 6: kunci bulan Search Bar konsisten dengan parser RowFilter');
}

// ---------------------------------------------------------------------------
// Test 7: index tetap menyimpan field wajib untuk dialog klien
// ---------------------------------------------------------------------------
{
  const grid = buildGrid({ rowsPerMonth: 1 });
  const sheet = makeSheet(grid);
  const { sandbox } = makeSandbox({ sheet });

  const index = sandbox.buildSearchIndex_(sheet, START_ROW + grid.length - 1, TOTAL_COLS);
  const row = index.rows[0];

  assert.strictEqual(typeof row.r, 'number', 'row.r harus ada');
  assert.strictEqual(typeof row.k, 'number', 'row.k harus ada');
  assert.strictEqual(typeof row.m, 'string', 'row.m harus ada');
  assert.strictEqual(row.m.length, 28, 'bitmask 28 karakter');
  assert.ok(Array.isArray(row.c), 'row.c harus array');
  assert.strictEqual(row.c.length, (row.m.match(/1/g) || []).length,
    'jumlah bit 1 = panjang c');
  assert.ok(row.d && row.d.t, 'row.d.t harus ada');
  ok('Test 7: struktur index lengkap & konsisten setelah penambahan field k');
}

console.log(`\n=== ${passed} test passed ===\n`);
