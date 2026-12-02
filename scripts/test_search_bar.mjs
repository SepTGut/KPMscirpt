#!/usr/bin/env node
/**
 * Test harness untuk fitur Search Bar (gas/SearchBar.gs).
 *
 * Menguji tanpa Google Apps Script runtime:
 *  - Normalisasi keyword (case / format / leading zero tidak sensitif)
 *  - Skoring kemiripan & urutan hasil (terdekat -> terjauh)
 *  - Pembacaan keyword dari range merge J4:L5
 *  - Seleksi baris (scroll + setActiveRange)
 *  - Batas kolom A:AB dan baris data mulai baris 10
 *
 * Usage: node scripts/test_search_bar.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const searchBarCode = fs.readFileSync(path.join(rootDir, 'gas', 'SearchBar.gs'), 'utf8');

// ---------------------------------------------------------------------------
// Mock sheet builder
// ---------------------------------------------------------------------------
function colLetter(n) {
  let letters = '';
  let x = n;
  while (x > 0) {
    const rem = (x - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    x = Math.floor((x - 1) / 26);
  }
  return letters;
}

function a1ToRowCol(a1) {
  const m = String(a1).match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
  if (!m) throw new Error('Bad A1: ' + a1);
  const toCol = (letters) => {
    let n = 0;
    for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n;
  };
  return {
    startCol: toCol(m[1]),
    startRow: parseInt(m[2], 10),
    endCol: m[3] ? toCol(m[3]) : toCol(m[1]),
    endRow: m[4] ? parseInt(m[4], 10) : parseInt(m[2], 10)
  };
}

/**
 * Membuat mock sheet. `grid` = array of rows (0-based, row N => grid[N-1]).
 */
function buildMockSheet(name, grid, opts = {}) {
  const lastRowProbe = opts.lastRow || grid.length;
  const state = {
    activeRange: null,
    activated: false,
    toasts: []
  };

  const sheet = {
    getName: () => name,
    getSheetId: () => opts.sheetId !== undefined ? opts.sheetId : 123456,
    getLastRow: () => lastRowProbe,
    getLastColumn: () => opts.lastColumn || 28,
    getMaxRows: () => opts.maxRows || Math.max(lastRowProbe, 1000),

    // A1 notation (dipakai untuk range keyword J4:L5)
    getRange: (a, b, c, d) => {
      let startRow, startCol, numRows, numCols;
      if (typeof a === 'string') {
        const parsed = a1ToRowCol(a);
        startRow = parsed.startRow;
        startCol = parsed.startCol;
        numRows = parsed.endRow - parsed.startRow + 1;
        numCols = parsed.endCol - parsed.startCol + 1;
      } else {
        startRow = a;
        startCol = b;
        numRows = c;
        numCols = d;
      }

      const slice = () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const src = grid[startRow + r - 1] || [];
          const rowOut = [];
          for (let cc = 0; cc < numCols; cc++) {
            const v = src[startCol + cc - 1];
            rowOut.push(v === undefined || v === null ? '' : v);
          }
          out.push(rowOut);
        }
        return out;
      };

      return {
        getValues: slice,
        getDisplayValues: slice,
        getFormulas: () => Array.from({ length: numRows }, () => new Array(numCols).fill('')),
        getDisplayValue: () => String((grid[startRow - 1] || [])[startCol - 1] || ''),
        activate: () => {
          state.activeRange = { startRow, startCol, numRows, numCols };
          state.activated = true;
          return true;
        },
        setValues: () => true
      };
    },

    activate: () => {
      state.activated = true;
    },
    setActiveRange: (range) => {
      state.activeRange = range;
      return range;
    },
    getActiveCell: () => ({ getRow: () => (state.activeRange ? state.activeRange.startRow : 0) })
  };

  return { sheet, state };
}

// ---------------------------------------------------------------------------
// Sandbox setup
// ---------------------------------------------------------------------------
function makeSandbox(sheet, extraSpreadsheet = {}) {
  const sandbox = {
    Logger: { log: () => {} },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    CacheService: {
      _store: {},
      getScriptCache() {
        const store = this._store;
        return {
          get: (k) => (k in store ? store[k] : null),
          put: (k, v) => { store[k] = v; },
          remove: (k) => { delete store[k]; },
          getAll: (keys) => Object.fromEntries(keys.map((k) => [k, store[k] || null])),
          putAll: (obj) => Object.assign(store, obj)
        };
      }
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }),
      getDocumentProperties: () => ({ getProperty: () => null, setProperty: () => {} })
    },
    SpreadsheetApp: {
      BorderStyle: { SOLID: 'SOLID' },
      getActiveSpreadsheet: () => ({
        getActiveSheet: () => sheet,
        getId: () => 'mock-spreadsheet-id',
        toast: (msg) => { extraSpreadsheet.toasts = extraSpreadsheet.toasts || []; extraSpreadsheet.toasts.push(msg); },
        ...extraSpreadsheet
      }),
      getUi: () => ({
        alert: () => {},
        showModalDialog: () => {}
      })
    },
    HtmlService: {
      createTemplateFromFile: (name) => ({
        initialKeywordJson: '""',
        sheetNameJson: '""',
        keywordRangeJson: '""',
        evaluate() {
          const o = {
            setWidth() { return o; },
            setHeight() { return o; },
            getContent() { return 'TEMPLATE:' + name; }
          };
          return o;
        }
      })
    },
    // Konstanta yang dipakai SearchBar.gs
    SEARCH_KEYWORD_RANGE: 'J4:L5',
    SEARCH_HEADER_ROW: 8,
    SEARCH_DATA_START_ROW: 10,
    SEARCH_TOTAL_COLS: 28,
    SEARCH_DEFAULT_LIMIT: 40,
    SEARCH_MAX_LIMIT: 200,
    SEARCH_MAX_CELL_LEN: 180,
    SEARCH_FUZZY_BUDGET: 5000,
    SEARCH_MIN_SCORE: 300,
    SEARCH_KEY_COLS: [3, 4, 5, 6, 14],
    // Modul lain yang direferensikan (di-stub)
    getMonitoringSheet: () => sheet,
    verifyAppSignature: () => true
  };
  return sandbox;
}

// Header row 8 (label kolom) + data mulai baris 10
const TOTAL_COLS = 28;
function blankRows(n) {
  return Array.from({ length: n }, () => new Array(TOTAL_COLS).fill(''));
}

function makeRow({ noLf, item, kode, spek, proyek, status, pic, driver, penerima, batch, wbs }) {
  const row = new Array(TOTAL_COLS).fill('');
  row[1] = '12/01/2026';   // B Post Date
  row[2] = noLf || '';     // C No LF
  row[3] = item || '';     // D Item
  row[4] = kode || '';     // E Kode Material
  row[5] = spek || '';     // F Spesifikasi
  row[6] = wbs || '';      // G WBS
  row[7] = proyek || '';   // H Proyek
  row[9] = batch || '';    // J TS/Batch/Set
  row[13] = '';            // N SN
  row[14] = pic || '';     // O PIC
  row[18] = driver || '';  // S Driver
  row[22] = status || '';  // W Status
  row[26] = penerima || ''; // AA Penerima
  return row;
}

const headerRow8 = new Array(TOTAL_COLS).fill('');
const headerLabels = [
  'NO', 'Post Date', 'No LF', 'Item', 'Kode Material', 'Spesifikasi', 'WBS', 'Proyek',
  'Type Car', 'TS/Batch/Set', 'Qty Diminta', 'Qty Diserahkan', 'UoM', 'SN', 'PIC KPM',
  'Keterangan', 'Dari/ws awal', 'Tujuan/ws tujuan', 'Driver', 'Waktu Berangkat',
  'Waktu Tiba', 'Durasi', 'Status Tracking', 'Foto Berangkat', 'Foto Tiba',
  'GPS Track', 'Penerima', 'Foto Diterima'
];
headerLabels.forEach((label, i) => { headerRow8[i] = label; });

// Grid: rows 1..9 (row8 = header), data at 10+
const grid = blankRows(9);
grid[7] = headerRow8; // row 8

// Baris 10-16 data contoh
grid[9] = makeRow({
  noLf: '001/PPO/LF/IX/2026', item: '1', kode: '22B58SP83101ASX00',
  spek: 'Connector Housing, Harting 09 32 018', proyek: 'Proyek Alpha',
  status: 'Diterima', pic: 'Aang', driver: 'Sutrisno', penerima: 'Budi'
});
grid[10] = makeRow({
  noLf: '001/PPO/LF/IX/2026', item: '2', kode: '22D17KU00015GCX00',
  spek: 'Skun Fork non Insulated KSP SNB', proyek: 'Proyek Alpha',
  status: 'Diterima', pic: 'Aang', driver: 'Sutrisno', penerima: 'Budi'
});
grid[11] = makeRow({
  noLf: '002/PPO/LF/IX/2026', item: '1', kode: 'MTR-00123',
  spek: 'Bearing 6205 C3', proyek: 'Proyek Beta',
  status: 'Jalan', pic: 'Aang', driver: 'Sutrisno'
});
grid[12] = makeRow({
  noLf: '010/PPO/LF/IX/2026', item: '1', kode: 'MTR-00124',
  spek: 'Bearing 6206 C3', proyek: 'Proyek Gamma',
  status: 'Antri', pic: 'Budi', driver: 'Wawan'
});
grid[13] = makeRow({
  noLf: '011/PPO/LF/IX/2026', item: '1', kode: 'KIPAS-5X5',
  spek: 'Kipas Fan 5x5cm 24V', proyek: 'Proyek Delta',
  status: 'Tiba', pic: 'Aang', driver: 'Sutrisno'
});
grid[14] = makeRow({
  noLf: '012/PPO/LF/IX/2026', item: '1', kode: 'AUTOSOL-1',
  spek: 'Autosol Pasta 100gr', proyek: 'Proyek Delta',
  status: 'Diterima', pic: 'Budi', driver: 'Wawan', penerima: 'Aang'
});
grid[15] = makeRow({
  noLf: '013/PPO/LF/IX/2026', item: '1', kode: 'LED-HIJAU',
  spek: 'LED Hijau 5mm', proyek: 'Proyek Delta',
  status: 'Antri', pic: 'Aang', driver: 'Sutrisno'
});
// baris 17-19 dibiarkan kosong (harus tidak muncul di hasil)

// Keyword di J4:L5 (merge) => row 4 = grid[3], row 5 = grid[4]
const KEYWORD_TEXT = '  bearing 6205  ';
grid[3][9] = KEYWORD_TEXT;  // J4
grid[3][10] = '';           // K4
grid[3][11] = '';           // L4
grid[4][9] = '';            // J5
grid[4][10] = '';           // K5
grid[4][11] = '';           // L5

const mock = buildMockSheet('Lf Monitor', grid, { lastRow: 16, lastColumn: 28 });
const sheetState = mock.state;
const spreadsheetExtra = {};
const sandbox = makeSandbox(mock.sheet, spreadsheetExtra);
vm.createContext(sandbox);
vm.runInContext(searchBarCode, sandbox);

// ---------------------------------------------------------------------------
// Test 1: normalisasi case & format insensitive
// ---------------------------------------------------------------------------
assert.strictEqual(sandbox.searchNormalize_('  BEARING  '), 'bearing');
assert.strictEqual(sandbox.searchCompact_('001/PPO/LF/IX/2026'), '001ppolfix2026');
assert.strictEqual(sandbox.searchCompact_('MTR-001.23 / A'), 'mtr00123a');
assert.strictEqual(
  sandbox.searchCompact_('001/PPO/LF/IX/2026'),
  sandbox.searchCompact_(' 001 / ppo / lf / ix / 2026 '),
  'Format berbeda harus jadi compact yang sama'
);
assert.strictEqual(sandbox.searchStripZeroPad_('001ppolfix2026'), '1ppolfix2026');
assert.strictEqual(sandbox.searchStripZeroPad_('mtr000123'), 'mtr123');
assert.strictEqual(sandbox.searchStripZeroPad_('100'), '100', 'Zero di tengah/akhir tidak boleh hilang');
console.log('✓ Test 1 Passed: normalisasi case & format insensitive bekerja (001 == 1, tanda baca diabaikan)');

// ---------------------------------------------------------------------------
// Test 2: skor exact = 1000, prefix > substring
// ---------------------------------------------------------------------------
const budget = { lev: 0, levMax: 5000 };
const qN = sandbox.searchNormalize_('bearing 6205 c3');
const qC = sandbox.searchCompact_(qN);
const qTokens = sandbox.buildSearchTokens_(qN);
const tokens = qTokens.length ? qTokens : [qC];

const scoreExact = sandbox.searchScoreCell_(qN, qC, tokens, sandbox.searchNormalize_('Bearing 6205 C3'), sandbox.searchCompact_('Bearing 6205 C3'), budget);
assert.strictEqual(scoreExact, 1000, 'Exact match (case & format beda) harus 1000, dapat ' + scoreExact);

const scorePrefix = sandbox.searchScoreCell_(qC, qC, tokens, sandbox.searchNormalize_('Bearing 6205 C3 long shaft'), sandbox.searchCompact_('Bearing 6205 C3 long shaft'), budget);
const scoreSubstring = sandbox.searchScoreCell_(qC, qC, tokens, sandbox.searchNormalize_('Spare bearing 6205 c3 mesin'), sandbox.searchCompact_('Spare bearing 6205 c3 mesin'), budget);
assert.ok(scorePrefix > scoreSubstring, `Prefix (${scorePrefix}) harus > substring (${scoreSubstring})`);
assert.ok(scoreExact > scorePrefix, `Exact (${scoreExact}) harus > prefix (${scorePrefix})`);
console.log('✓ Test 2 Passed: urutan skor exact > prefix > substring');

// ---------------------------------------------------------------------------
// Test 3: fuzzy — salah ketik 1 huruf tetap dapat skor wajar
// ---------------------------------------------------------------------------
const fuzzyBudget = { lev: 0, levMax: 5000 };
const scoreFuzzy = sandbox.searchScoreCell_(
  sandbox.searchNormalize_('autosol'), sandbox.searchCompact_('autosol'), [{ compact: 'autosol', norm: 'autosol' }],
  sandbox.searchNormalize_('autosl'), sandbox.searchCompact_('autosl'), fuzzyBudget
);
assert.ok(scoreFuzzy > 0, 'Fuzzy typo harus dapat skor > 0');
assert.ok(scoreFuzzy < 1000, 'Fuzzy typo tidak boleh dianggap exact');
const scoreFar = sandbox.searchScoreCell_(
  sandbox.searchNormalize_('autosol'), sandbox.searchCompact_('autosol'), [{ compact: 'autosol', norm: 'autosol' }],
  sandbox.searchNormalize_('zzz qqq'), sandbox.searchCompact_('zzzqqq'), fuzzyBudget
);
assert.strictEqual(scoreFar, 0, 'Teks yang sama sekali tidak mirip harus skor 0');
console.log(`✓ Test 3 Passed: fuzzy typo mendapat skor ${scoreFuzzy} (antara 1..999), teks jauh = 0`);

// ---------------------------------------------------------------------------
// Test 4: keyword dibaca dari J4:L5 (merge), trim & dinormalisasi
// ---------------------------------------------------------------------------
const keyword = sandbox.readSearchKeyword_(mock.sheet);
assert.strictEqual(keyword, 'bearing 6205', 'Keyword dari J4:L5 harus ter-trim rapi, dapat: [' + keyword + ']');
console.log('✓ Test 4 Passed: readSearchKeyword_ membaca merge J4:L5 => "bearing 6205"');

// ---------------------------------------------------------------------------
// Test 5: searchKpmRows — hasil terurut terdekat -> terjauh, hanya baris 10+
// ---------------------------------------------------------------------------
const res = sandbox.searchKpmRows('bearing 6205', 40);
assert.ok(res, 'Respons tidak boleh null');
assert.strictEqual(res.sheet, 'Lf Monitor');
assert.ok(res.results.length >= 2, 'Harus menemukan minimal 2 baris bearing, dapat ' + res.results.length);

const rowsFound = res.results.map((r) => r.row);
assert.ok(rowsFound.indexOf(12) !== -1, 'Baris 12 (Bearing 6205 C3) harus muncul');
assert.ok(rowsFound.indexOf(13) !== -1, 'Baris 13 (Bearing 6206 C3) harus muncul');
assert.strictEqual(res.results[0].row, 12, 'Baris 12 harus peringkat 1 (exact-ish), dapat baris ' + res.results[0].row);
assert.ok(res.results[0].percent >= res.results[1].percent, 'Urutan harus dari skor tertinggi');
for (let i = 1; i < res.results.length; i++) {
  assert.ok(res.results[i - 1].score >= res.results[i].score, 'Skor harus monoton menurun di peringkat ' + (i + 1));
}
for (const r of res.results) {
  assert.ok(r.row >= 10, 'Baris hasil harus >= 10 (data), dapat ' + r.row);
}
console.log(`✓ Test 5 Passed: searchKpmRows menemukan ${res.results.length} hasil, urut terdekat->terjauh (Row ${res.results.map(r => r.row).join(', ')})`);

// ---------------------------------------------------------------------------
// Test 6: format sensitive — No LF "001/PPO/LF/IX/2026" bisa dicari "1/ppo/lf/ix/2026"
// ---------------------------------------------------------------------------
const resNoLfCompact = sandbox.searchKpmRows('1/ppo/lf/ix/2026', 40);
const noLfRows = resNoLfCompact.results.map((r) => r.row);
assert.ok(noLfRows.indexOf(10) !== -1 || noLfRows.indexOf(11) !== -1,
  'No LF 001/PPO/LF/IX/2026 harus ketemu meski diketik 1/ppo/lf/ix/2026. Dapat: ' + noLfRows.join(','));
console.log('✓ Test 6 Passed: leading zero & case tidak berpengaruh pada No LF');

// ---------------------------------------------------------------------------
// Test 7: keyword kosong => hasil kosong, tidak error
// ---------------------------------------------------------------------------
const resEmpty = sandbox.searchKpmRows('   ', 40);
assert.strictEqual(resEmpty.results.length, 0);
assert.strictEqual(resEmpty.total, 0);
console.log('✓ Test 7 Passed: keyword kosong menghasilkan 0 hasil tanpa error');

// ---------------------------------------------------------------------------
// Test 8: batas limit dihormati & nilai limit aneh ditangani
// ---------------------------------------------------------------------------
const resLimit = sandbox.searchKpmRows('proyek', 1);
assert.strictEqual(resLimit.results.length, 1, 'Limit 1 harus mengembalikan tepat 1 hasil');
assert.ok(resLimit.total >= 1, 'total tetap melaporkan semua kecocokan');
const resBadLimit = sandbox.searchKpmRows('bearing', 'abc');
assert.ok(resBadLimit.results.length > 0, 'Limit tidak valid harus fallback ke default, bukan error');
console.log('✓ Test 8 Passed: limit dihormati dan limit tidak valid di-fallback ke default');

// ---------------------------------------------------------------------------
// Test 9: goToSearchRow memilih baris & scroll (setActiveRange dipanggil)
// ---------------------------------------------------------------------------
sheetState.activeRange = null;
sheetState.activated = false;
const goRes = sandbox.goToSearchRow(12);
assert.strictEqual(goRes.ok, true);
assert.strictEqual(goRes.row, 12);
assert.ok(sheetState.activeRange, 'setActiveRange harus dipanggil');
assert.strictEqual(sheetState.activeRange.startRow, 12, 'Range aktif harus di baris 12');
assert.strictEqual(sheetState.activeRange.startCol, 1, 'Range aktif mulai kolom 1');
assert.strictEqual(sheetState.activeRange.numCols, 28, 'Range aktif harus melebar sampai kolom AB (28)');
assert.ok(sheetState.activated, 'sheet.activate() harus dipanggil agar view scroll ke baris tsb');
assert.ok((spreadsheetExtra.toasts || []).length > 0, 'Toast konfirmasi harus ditampilkan');
console.log(`✓ Test 9 Passed: goToSearchRow(12) memilih baris 12 kolom A:AB dan mengaktifkan sheet (toast: "${spreadsheetExtra.toasts[0]}")`);

// ---------------------------------------------------------------------------
// Test 10: goToSearchRow menolak nomor baris tidak valid
// ---------------------------------------------------------------------------
assert.throws(() => sandbox.goToSearchRow('abc'), /tidak valid/i, 'Baris "abc" harus ditolak');
assert.throws(() => sandbox.goToSearchRow(0), /tidak valid/i, 'Baris 0 harus ditolak');
assert.throws(() => sandbox.goToSearchRow(99999), /di luar jangkauan/i, 'Baris di luar sheet harus ditolak');
console.log('✓ Test 10 Passed: goToSearchRow memvalidasi nomor baris (abc/0/99999 ditolak)');

// ---------------------------------------------------------------------------
// Test 11: hasil menyertakan metadata tampilan (title, detail, percent, colLabel)
// ---------------------------------------------------------------------------
const first = res.results[0];
assert.ok(first.title.length > 0, 'title tidak boleh kosong');
assert.ok(first.title.includes('002/PPO/LF/IX/2026'), 'title harus memuat No LF baris 12, dapat: ' + first.title);
assert.ok(typeof first.percent === 'number' && first.percent >= 0 && first.percent <= 100, 'percent harus 0..100');
assert.ok(first.colLabel && first.colLabel.length > 0, 'colLabel harus terisi');
assert.ok(first.matchedText.length > 0, 'matchedText harus terisi');
console.log(`✓ Test 11 Passed: metadata hasil lengkap (title="${first.title}", ${first.percent}% di kolom ${first.colLabel})`);

// ---------------------------------------------------------------------------
// Test 12: baris kosong tidak pernah muncul di hasil
// ---------------------------------------------------------------------------
for (const row of res.results) {
  assert.ok(row.row < 17, 'Baris kosong 17+ tidak boleh muncul, dapat ' + row.row);
}
console.log('✓ Test 12 Passed: baris kosong tidak masuk daftar hasil');

// ---------------------------------------------------------------------------
// Test 13: kata kunci parsial satu kata (multi-token) tetap jalan
// ---------------------------------------------------------------------------
const resPartial = sandbox.searchKpmRows('sutrisno', 40);
const driverRows = resPartial.results.map((r) => r.row);
assert.ok(driverRows.indexOf(10) !== -1, 'Cari driver "sutrisno" harus menemukan baris 10. Dapat: ' + driverRows.join(','));
const resPartialUpper = sandbox.searchKpmRows('SUTRISNO', 40);
assert.deepStrictEqual(
  resPartialUpper.results.map((r) => r.row),
  driverRows,
  'Case tidak boleh mempengaruhi hasil (SUTRISNO == sutrisno)'
);
console.log('✓ Test 13 Passed: pencarian driver case-insensitive menghasilkan baris identik');

// ---------------------------------------------------------------------------
// Test 14: columnLetter_ konversi kolom 1..28 => A..AB
// ---------------------------------------------------------------------------
assert.strictEqual(sandbox.columnLetter_(1), 'A');
assert.strictEqual(sandbox.columnLetter_(26), 'Z');
assert.strictEqual(sandbox.columnLetter_(27), 'AA');
assert.strictEqual(sandbox.columnLetter_(28), 'AB');
console.log('✓ Test 14 Passed: columnLetter_ 1..28 => A..Z, AA, AB');

// ---------------------------------------------------------------------------
// Test 15: lebih dari satu token (urutan kata bebas)
// ---------------------------------------------------------------------------
const resMultiToken = sandbox.searchKpmRows('6205 bearing', 40);
assert.ok(resMultiToken.results.length > 0, 'Kata kunci dua token harus menghasilkan paling sedikit 1 hasil');
assert.ok(
  resMultiToken.results.map(r => r.row).indexOf(12) !== -1,
  'Urutan kata "6205 bearing" harus tetap menemukan Baris 12. Dapat: ' + resMultiToken.results.map(r => r.row).join(',')
);
console.log('✓ Test 15 Passed: urutan kata bebas ("6205 bearing" ketemu Baris 12)');

// ---------------------------------------------------------------------------
// Test 16: safeJsonForScript_ meng-escape karakter pemutus <script>
// ---------------------------------------------------------------------------
const dangerous = 'a</script><b>&"x';
const escaped = sandbox.safeJsonForScript_(dangerous);
assert.ok(escaped.indexOf('</script') === -1, 'Hasil harus tidak mengandung </script> mentah');
assert.ok(escaped.indexOf('\\u003c') !== -1, 'Karakter < harus di-escape jadi \\u003c');
assert.strictEqual(JSON.parse(escaped), dangerous, 'Nilai setelah di-parse harus sama dengan aslinya');
assert.strictEqual(sandbox.safeJsonForScript_(null), 'null');
console.log('✓ Test 16 Passed: safeJsonForScript_ meng-escape </script>, &, <, > dengan benar');

// ---------------------------------------------------------------------------
// Test 17: cache grid — pemanggilan kedua memakai cache (tidak baca sheet lagi),
// dan clearSearchBarCache_ membuang cache sehingga data dibaca ulang.
// ---------------------------------------------------------------------------
const cacheStore = sandbox.CacheService.getScriptCache();
let readCount = 0;
const originalGetRange = mock.sheet.getRange;
mock.sheet.getRange = function (a, b, c, d) {
  if (typeof a === 'number') readCount++;
  return originalGetRange(a, b, c, d);
};

readCount = 0;
sandbox.clearSearchBarCache_();
// Kosongkan cache secara menyeluruh agar test ini mulai dari kondisi bersih
sandbox.CacheService._store = {};
sandbox.searchKpmRows('bearing', 40);
const firstReads = readCount;
assert.ok(firstReads >= 1, 'Panggilan pertama harus membaca sheet');

readCount = 0;
const cachedRes = sandbox.searchKpmRows('bearing', 40);
assert.strictEqual(readCount, 0, 'Panggilan kedua harus memakai cache tanpa membaca sheet, dapat ' + readCount + ' read');
assert.deepStrictEqual(cachedRes.results.map((r) => r.row), res.results.map((r) => r.row), 'Hasil dari cache harus identik');

sandbox.clearSearchBarCache_();
readCount = 0;
sandbox.searchKpmRows('bearing', 40);
assert.ok(readCount >= 1, 'Setelah cache dibersihkan, sheet harus dibaca ulang');
console.log(`✓ Test 17 Passed: cache grid aktif (panggilan ke-2 = 0 read) dan clearSearchBarCache_ membatalkannya`);

// ---------------------------------------------------------------------------
console.log('\n✅ Semua 17 test Search Bar LULUS.\n');
