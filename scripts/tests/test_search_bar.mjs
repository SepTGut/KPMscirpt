#!/usr/bin/env node
/**
 * Test harness untuk fitur Search Bar (apps/gas/SearchBar.gs).
 *
 * Menguji tanpa Google Apps Script runtime:
 *  - Normalisasi keyword (case / format / leading zero tidak sensitif)
 *  - Skoring kemiripan & urutan hasil (terdekat -> terjauh)
 *  - Index + cache chunked benar-benar aktif (bug lama: cache tak pernah dipakai)
 *  - Pembacaan keyword dari range merge J4:L5 & seleksi baris
 *  - Batas kolom A:AB dan baris data mulai baris 10
 *
 * Usage: node scripts/tests/test_search_bar.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const searchBarCode = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBar.gs'), 'utf8');

const TOTAL_COLS = 28;

// ---------------------------------------------------------------------------
// Mock sheet builder
// ---------------------------------------------------------------------------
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
 * @param name sheet name
 * @param grid array of rows (0-based; row N => grid[N-1])
 * @param opts { lastRow, lastColumn, maxRows, sheetId }
 */
function buildMockSheet(name, grid, opts = {}) {
  const state = { activeRange: null, activated: false, rangeReads: 0 };

  const sheet = {
    getName: () => name,
    getSheetId: () => (opts.sheetId !== undefined ? opts.sheetId : 123456),
    getLastRow: () => (opts.lastRow !== undefined ? opts.lastRow : grid.length),
    getLastColumn: () => opts.lastColumn || TOTAL_COLS,
    getMaxRows: () => opts.maxRows || Math.max(opts.lastRow || grid.length, 1000),

    getRange: (a, b, c, d) => {
      let startRow, startCol, numRows, numCols;
      if (typeof a === 'string') {
        const p = a1ToRowCol(a);
        startRow = p.startRow; startCol = p.startCol;
        numRows = p.endRow - p.startRow + 1;
        numCols = p.endCol - p.startCol + 1;
      } else {
        startRow = a; startCol = b; numRows = c; numCols = d;
        state.rangeReads++;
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

    activate: () => { state.activated = true; },
    setActiveRange: (range) => { state.activeRange = range; return range; },
    getActiveCell: () => ({ getRow: () => (state.activeRange ? state.activeRange.startRow : 0) })
  };

  return { sheet, state };
}

// ---------------------------------------------------------------------------
// CacheService asli: batas 100KB per key + TTL
// ---------------------------------------------------------------------------
function makeCacheService() {
  const store = new Map();
  const stats = { gets: 0, puts: 0, rejected: 0, removed: 0 };
  return {
    stats,
    reset() { store.clear(); stats.gets = 0; stats.puts = 0; stats.rejected = 0; stats.removed = 0; },
    keys: () => [...store.keys()],
    api: {
      get(k) {
        stats.gets++;
        const v = store.get(k);
        return v === undefined ? null : v;
      },
      getAll(ks) {
        stats.gets += ks.length;
        const out = {};
        for (const k of ks) if (store.has(k)) out[k] = store.get(k);
        return out;
      },
      put(k, v) {
        stats.puts++;
        if (typeof v === 'string' && v.length > 102400) { stats.rejected++; return; }
        store.set(k, v);
      },
      putAll(obj) {
        for (const k of Object.keys(obj)) {
          stats.puts++;
          if (typeof obj[k] === 'string' && obj[k].length > 102400) { stats.rejected++; continue; }
          store.set(k, obj[k]);
        }
      },
      remove(k) { stats.removed++; store.delete(k); }
    }
  };
}

// ---------------------------------------------------------------------------
// Sandbox: context BARU tiap pemanggilan (meniru GAS execution context)
// ---------------------------------------------------------------------------
function makeSandbox(sheet, cacheSvc, extra = {}) {
  // Document Properties harus BENAR-BENAR menyimpan state: nomor generasi cache
  // disimpan di sana, dan getSearchIndexVersion_ membacanya. Stub yang selalu
  // mengembalikan null akan membuat versi tidak pernah berubah setelah bump.
  const docProps = extra.docProps || (extra.docProps = new Map());
  const sandbox = {
    Logger: { log: () => {} },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    CacheService: { getScriptCache: () => cacheSvc.api },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }),
      getDocumentProperties: () => ({
        getProperty: (k) => (docProps.has(k) ? docProps.get(k) : null),
        setProperty: (k, v) => { docProps.set(k, v); },
        deleteProperty: (k) => { docProps.delete(k); }
      })
    },
    SpreadsheetApp: {
      BorderStyle: { SOLID: 'SOLID' },
      getActiveSpreadsheet: () => ({
        getActiveSheet: () => sheet,
        getId: () => 'mock-spreadsheet-id',
        toast: (msg) => { extra.toasts = extra.toasts || []; extra.toasts.push(msg); }
      }),
      getUi: () => ({ alert: () => {}, showModalDialog: () => {} })
    },
    HtmlService: {
      createTemplateFromFile: (name) => ({
        initialKeywordJson: '""',
        sheetNameJson: '""',
        keywordRangeJson: '""',
        indexVersionJson: '""',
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
    getMonitoringSheet: () => sheet,
    verifyAppSignature: () => true
  };
  vm.createContext(sandbox);
  vm.runInContext(searchBarCode, sandbox, { filename: 'SearchBar.gs' });
  return sandbox;
}

// Simbol konstanta dipakai dari dalam file .gs itu sendiri (var global),
// jadi tidak perlu di-inject.

// ---------------------------------------------------------------------------
// Dataset
// ---------------------------------------------------------------------------
function blankRows(n) {
  return Array.from({ length: n }, () => new Array(TOTAL_COLS).fill(''));
}

function makeRow({ noLf, item, kode, spek, proyek, status, pic, driver, penerima, batch, wbs, sn }) {
  const row = new Array(TOTAL_COLS).fill('');
  row[1] = '12/01/2026';
  row[2] = noLf || '';
  row[3] = item || '';
  row[4] = kode || '';
  row[5] = spek || '';
  row[6] = wbs || '';
  row[7] = proyek || '';
  row[9] = batch || '';
  row[13] = sn || '';
  row[14] = pic || '';
  row[18] = driver || '';
  row[22] = status || '';
  row[26] = penerima || '';
  return row;
}

const headerRow8 = new Array(TOTAL_COLS).fill('');
['NO', 'Post Date', 'No LF', 'Item', 'Kode Material', 'Spesifikasi', 'WBS', 'Proyek',
  'Type Car', 'TS/Batch/Set', 'Qty Diminta', 'Qty Diserahkan', 'UoM', 'SN', 'PIC KPM',
  'Keterangan', 'Dari/ws awal', 'Tujuan/ws tujuan', 'Driver', 'Waktu Berangkat',
  'Waktu Tiba', 'Durasi', 'Status Tracking', 'Foto Berangkat', 'Foto Tiba',
  'GPS Track', 'Penerima', 'Foto Diterima'
].forEach((label, i) => { headerRow8[i] = label; });

const grid = blankRows(9);
grid[7] = headerRow8; // row 8

grid[9] = makeRow({ noLf: '001/PPO/LF/IX/2026', item: '1', kode: '22B58SP83101ASX00',
  spek: 'Connector Housing, Harting 09 32 018', proyek: 'Proyek Alpha',
  status: 'Diterima', pic: 'Aang', driver: 'Sutrisno', penerima: 'Budi', sn: 'SN-100010' });
grid[10] = makeRow({ noLf: '001/PPO/LF/IX/2026', item: '2', kode: '22D17KU00015GCX00',
  spek: 'Skun Fork non Insulated KSP SNB', proyek: 'Proyek Alpha',
  status: 'Diterima', pic: 'Aang', driver: 'Sutrisno', penerima: 'Budi' });
grid[11] = makeRow({ noLf: '002/PPO/LF/IX/2026', item: '1', kode: 'MTR-00123',
  spek: 'Bearing 6205 C3', proyek: 'Proyek Beta', status: 'Jalan', pic: 'Aang', driver: 'Sutrisno' });
grid[12] = makeRow({ noLf: '010/PPO/LF/IX/2026', item: '1', kode: 'MTR-00124',
  spek: 'Bearing 6206 C3', proyek: 'Proyek Gamma', status: 'Antri', pic: 'Budi', driver: 'Wawan' });
grid[13] = makeRow({ noLf: '011/PPO/LF/IX/2026', item: '1', kode: 'KIPAS-5X5',
  spek: 'Kipas Fan 5x5cm 24V', proyek: 'Proyek Delta', status: 'Tiba', pic: 'Aang', driver: 'Sutrisno' });
grid[14] = makeRow({ noLf: '012/PPO/LF/IX/2026', item: '1', kode: 'AUTOSOL-1',
  spek: 'Autosol Pasta 100gr', proyek: 'Proyek Delta', status: 'Diterima', pic: 'Budi', driver: 'Wawan', penerima: 'Aang' });
grid[15] = makeRow({ noLf: '013/PPO/LF/IX/2026', item: '1', kode: 'LED-HIJAU',
  spek: 'LED Hijau 5mm', proyek: 'Proyek Delta', status: 'Antri', pic: 'Aang', driver: 'Sutrisno' });

// Keyword J4:L5 => row4 = grid[3], row5 = grid[4]
grid[3][9] = '  bearing 6205  ';

const mock = buildMockSheet('Lf Monitor', grid, { lastRow: 16, lastColumn: 28 });
const sheetState = mock.state;
const cacheSvc = makeCacheService();
const extra = {};

// Sandbox "utama" — dibuat sekali untuk semua test.
// Catatan: karena GAS membuat context baru per panggilan, cache harus tetap
// jalan hanya lewat CacheService, bukan lewat variabel global. Inilah yang diuji.
const sandbox = makeSandbox(mock.sheet, cacheSvc, extra);

// ---------------------------------------------------------------------------
// Test 1: normalisasi case & format insensitive
// ---------------------------------------------------------------------------
assert.strictEqual(sandbox.searchCompactRaw_('  BEARING  '), 'bearing');
assert.strictEqual(sandbox.searchCompactRaw_('001/PPO/LF/IX/2026'), '001ppolfix2026');
assert.strictEqual(sandbox.searchCompactRaw_('MTR-001.23 / A'), 'mtr00123a');
assert.strictEqual(
  sandbox.searchCompactRaw_('001/PPO/LF/IX/2026'),
  sandbox.searchCompactRaw_(' 001 / ppo / lf / ix / 2026 '),
  'Format berbeda harus jadi compact yang sama'
);
assert.strictEqual(sandbox.searchStripZeroPad_('001ppolfix2026'), '1ppolfix2026');
assert.strictEqual(sandbox.searchStripZeroPad_('mtr000123'), 'mtr123');
assert.strictEqual(sandbox.searchStripZeroPad_('100'), '100', 'Zero di tengah/akhir tidak boleh hilang');
console.log('✓ Test 1 Passed: normalisasi case & format insensitive (001 == 1, tanda baca diabaikan)');

// ---------------------------------------------------------------------------
// Test 2: skor exact = 1000, prefix > substring
// ---------------------------------------------------------------------------
const budget = { lev: 0, levMax: 5000 };
const scoreExact = sandbox.searchScoreCompact_(['bearing6205c3', 'bearing6205c3'], [], 'bearing6205c3', budget);
assert.strictEqual(scoreExact, 1000, 'Exact match harus 1000, dapat ' + scoreExact);

const scorePrefix = sandbox.searchScoreCompact_(['bearing6205c3'], [], 'bearing6205c3longshaft', budget);
const scoreSubstring = sandbox.searchScoreCompact_(['bearingc3'], [], 'sparebearingc3mesin', budget);
assert.ok(scorePrefix > scoreSubstring, `Prefix (${scorePrefix}) harus > substring (${scoreSubstring})`);
assert.ok(scoreExact > scorePrefix, `Exact (${scoreExact}) harus > prefix (${scorePrefix})`);
console.log('✓ Test 2 Passed: urutan skor exact > prefix > substring');

// ---------------------------------------------------------------------------
// Test 3: fuzzy — salah ketik 1 huruf tetap dapat skor wajar; teks jauh = 0
// ---------------------------------------------------------------------------
const fuzzyBudget = { lev: 0, levMax: 5000 };
const scoreFuzzy = sandbox.searchScoreCompact_(['autosol'], [], 'autosl', fuzzyBudget);
assert.ok(scoreFuzzy > 0, 'Fuzzy typo harus dapat skor > 0');
assert.ok(scoreFuzzy < 1000, 'Fuzzy typo tidak boleh dianggap exact');
const scoreFar = sandbox.searchScoreCompact_(['autosol'], [], 'zzzqqq', fuzzyBudget);
assert.strictEqual(scoreFar, 0, 'Teks yang sama sekali tidak mirip harus skor 0');
console.log(`✓ Test 3 Passed: fuzzy typo = ${scoreFuzzy} (1..999), teks jauh = 0`);

// ---------------------------------------------------------------------------
// Test 4: keyword dibaca dari J4:L5 (merge), trim & rapi
// ---------------------------------------------------------------------------
const keyword = sandbox.readSearchKeyword_(mock.sheet);
assert.strictEqual(keyword, 'bearing 6205', 'Keyword dari J4:L5 harus rapi, dapat: [' + keyword + ']');
console.log('✓ Test 4 Passed: readSearchKeyword_ membaca merge J4:L5 => "bearing 6205"');

// ---------------------------------------------------------------------------
// Test 5: searchKpmRows — terurut terdekat -> terjauh, hanya baris 10+
// ---------------------------------------------------------------------------
cacheSvc.reset();
const res = sandbox.searchKpmRows('bearing 6205', 40);
assert.ok(res, 'Respons tidak boleh null');
assert.strictEqual(res.sheet, 'Lf Monitor');
assert.ok(res.results.length >= 2, 'Harus menemukan minimal 2 baris bearing, dapat ' + res.results.length);

const rowsFound = res.results.map((r) => r.row);
assert.ok(rowsFound.indexOf(12) !== -1, 'Baris 12 (Bearing 6205 C3) harus muncul. Dapat: ' + rowsFound.join(','));
assert.ok(rowsFound.indexOf(13) !== -1, 'Baris 13 (Bearing 6206 C3) harus muncul. Dapat: ' + rowsFound.join(','));
assert.strictEqual(res.results[0].row, 12, 'Baris 12 harus peringkat 1, dapat baris ' + res.results[0].row);
for (let i = 1; i < res.results.length; i++) {
  assert.ok(res.results[i - 1].score >= res.results[i].score, 'Skor harus monoton menurun di peringkat ' + (i + 1));
}
for (const r of res.results) {
  assert.ok(r.row >= 10, 'Baris hasil harus >= 10 (data), dapat ' + r.row);
}
console.log(`✓ Test 5 Passed: ${res.results.length} hasil, urut terdekat->terjauh (Row ${rowsFound.join(', ')})`);

// ---------------------------------------------------------------------------
// Test 6: format sensitive — "001/PPO/LF/IX/2026" bisa dicari "1/ppo/lf/ix/2026"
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
// Test 8: limit dihormati & nilai limit aneh ditangani
// ---------------------------------------------------------------------------
const resLimit = sandbox.searchKpmRows('proyek', 1);
assert.strictEqual(resLimit.results.length, 1, 'Limit 1 harus mengembalikan tepat 1 hasil');
assert.ok(resLimit.total >= 1, 'total tetap melaporkan semua kecocokan');
const resBadLimit = sandbox.searchKpmRows('bearing', 'abc');
assert.ok(resBadLimit.results.length > 0, 'Limit tidak valid harus fallback ke default, bukan error');
console.log('✓ Test 8 Passed: limit dihormati dan limit tidak valid di-fallback');

// ---------------------------------------------------------------------------
// Test 9: goToSearchRow memilih baris & scroll
// ---------------------------------------------------------------------------
sheetState.activeRange = null;
sheetState.activated = false;
const goRes = sandbox.goToSearchRow(12);
assert.strictEqual(goRes.ok, true);
assert.strictEqual(goRes.row, 12);
assert.ok(sheetState.activeRange, 'setActiveRange harus dipanggil');
assert.strictEqual(sheetState.activeRange.startRow, 12, 'Range aktif harus di baris 12');
assert.strictEqual(sheetState.activeRange.startCol, 1, 'Range aktif mulai kolom 1');
assert.strictEqual(sheetState.activeRange.numCols, 28, 'Range aktif harus sampai kolom AB (28)');
assert.ok(sheetState.activated, 'sheet.activate() harus dipanggil agar view scroll');
assert.ok((extra.toasts || []).length > 0, 'Toast konfirmasi harus ditampilkan');
console.log(`✓ Test 9 Passed: goToSearchRow(12) memilih baris 12 A:AB (toast: "${extra.toasts[0]}")`);

// ---------------------------------------------------------------------------
// Test 10: goToSearchRow menolak nomor baris tidak valid
// ---------------------------------------------------------------------------
assert.throws(() => sandbox.goToSearchRow('abc'), /tidak valid/i, 'Baris "abc" harus ditolak');
assert.throws(() => sandbox.goToSearchRow(0), /tidak valid/i, 'Baris 0 harus ditolak');
assert.throws(() => sandbox.goToSearchRow(99999), /di luar jangkauan/i, 'Baris di luar sheet harus ditolak');
console.log('✓ Test 10 Passed: goToSearchRow memvalidasi nomor baris (abc/0/99999 ditolak)');

// ---------------------------------------------------------------------------
// Test 11: metadata hasil lengkap (title, detail, percent, colLabel)
// ---------------------------------------------------------------------------
const first = res.results[0];
assert.ok(first.title.length > 0, 'title tidak boleh kosong');
assert.ok(first.title.includes('002/PPO/LF/IX/2026'), 'title harus memuat No LF baris 12, dapat: ' + first.title);
assert.ok(first.detail.includes('Bearing 6205 C3'), 'detail harus memuat spesifikasi, dapat: ' + first.detail);
assert.ok(typeof first.percent === 'number' && first.percent >= 0 && first.percent <= 100, 'percent 0..100');
assert.ok(first.colLabel && first.colLabel.length > 0, 'colLabel harus terisi');
console.log(`✓ Test 11 Passed: metadata lengkap (title="${first.title}", ${first.percent}% di ${first.colLabel})`);

// ---------------------------------------------------------------------------
// Test 12: baris kosong tidak pernah muncul
// ---------------------------------------------------------------------------
for (const row of res.results) {
  assert.ok(row.row < 17, 'Baris kosong 17+ tidak boleh muncul, dapat ' + row.row);
}
console.log('✓ Test 12 Passed: baris kosong tidak masuk daftar hasil');

// ---------------------------------------------------------------------------
// Test 13: pencarian driver case-insensitive
// ---------------------------------------------------------------------------
const resDriver = sandbox.searchKpmRows('sutrisno', 40);
const driverRows = resDriver.results.map((r) => r.row);
assert.ok(driverRows.indexOf(10) !== -1, 'Cari "sutrisno" harus menemukan baris 10. Dapat: ' + driverRows.join(','));
const resDriverUpper = sandbox.searchKpmRows('SUTRISNO', 40);
assert.deepStrictEqual(
  resDriverUpper.results.map((r) => r.row),
  driverRows,
  'Case tidak boleh mempengaruhi hasil'
);
console.log('✓ Test 13 Passed: pencarian driver case-insensitive hasil identik');

// ---------------------------------------------------------------------------
// Test 14: columnLetter_ 1..28 => A..Z, AA, AB
// ---------------------------------------------------------------------------
assert.strictEqual(sandbox.columnLetter_(1), 'A');
assert.strictEqual(sandbox.columnLetter_(26), 'Z');
assert.strictEqual(sandbox.columnLetter_(27), 'AA');
assert.strictEqual(sandbox.columnLetter_(28), 'AB');
console.log('✓ Test 14 Passed: columnLetter_ 1..28 => A..Z, AA, AB');

// ---------------------------------------------------------------------------
// Test 15: urutan kata bebas
// ---------------------------------------------------------------------------
const resMultiToken = sandbox.searchKpmRows('6205 bearing', 40);
assert.ok(resMultiToken.results.length > 0, 'Dua token harus menghasilkan hasil');
assert.ok(resMultiToken.results.map(r => r.row).indexOf(12) !== -1,
  'Urutan "6205 bearing" harus menemukan Baris 12. Dapat: ' + resMultiToken.results.map(r => r.row).join(','));
console.log('✓ Test 15 Passed: urutan kata bebas ("6205 bearing" ketemu Baris 12)');

// ---------------------------------------------------------------------------
// Test 16: safeJsonForScript_ meng-escape karakter pemutus <script>
// ---------------------------------------------------------------------------
const dangerous = 'a</script><b>&"x';
const escaped = sandbox.safeJsonForScript_(dangerous);
assert.ok(escaped.indexOf('</script') === -1, 'Hasil tidak boleh mengandung </script> mentah');
assert.ok(escaped.indexOf('\\u003c') !== -1, 'Karakter < harus jadi \\u003c');
assert.strictEqual(JSON.parse(escaped), dangerous, 'Nilai setelah parse harus sama');
assert.strictEqual(sandbox.safeJsonForScript_(null), 'null');
console.log('✓ Test 16 Passed: safeJsonForScript_ meng-escape </script>, &, <, >');

// ---------------------------------------------------------------------------
// Test 17: CACHE BENAR-BENAR DIPAKAI (bug lama: payload >100KB sehingga put
// selalu ditolak dan setiap ketikan membaca ulang sheet).
// Dengan dataset besar, ketikan kedua WAJIB tidak membaca sheet lagi.
// ---------------------------------------------------------------------------
{
  // Dataset besar: 900 baris x 28 kolom
  const bigCols = TOTAL_COLS;
  const bigGrid = blankRows(9);
  bigGrid[7] = headerRow8.slice();
  const SPEK = ['Connector Housing Harting', 'Skun Fork KSP SNB', 'Bearing 6205 C3',
    'Bearing 6206 C3', 'Kipas Fan 5x5cm 24V', 'Autosol Pasta 100gr', 'LED Hijau 5mm'];
  for (let i = 0; i < 900; i++) {
    const row = new Array(bigCols).fill('');
    row[1] = '12/01/2026';
    row[2] = String(1 + Math.floor(i / 3)).padStart(3, '0') + '/PPO/LF/IX/2026';
    row[3] = (i % 3) + 1;
    row[4] = 'KODE-' + (1000 + i);
    row[5] = SPEK[i % SPEK.length] + ' varian ' + i;
    row[6] = 'WBS-' + (1000 + (i % 50));
    row[7] = 'Proyek ' + (i % 5);
    row[9] = 'TS-' + (i % 7);
    row[13] = 'SN-' + (100000 + i);
    row[14] = ['Aang', 'Budi', 'Citra'][i % 3];
    row[18] = ['Sutrisno', 'Wawan', 'Bagus'][i % 3];
    row[22] = ['Antri', 'Jalan', 'Tiba', 'Diterima'][i % 4];
    row[23] = 'https://drive.google.com/file/d/1B' + i + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAA/view';
    row[24] = 'https://drive.google.com/file/d/1T' + i + 'BBBBBBBBBBBBBBBBBBBBBBBBBBBB/view';
    row[25] = 'https://maps.google.com/?q=-7.6' + (i % 9) + ',111.5' + (i % 9);
    row[26] = ['Budi', 'Aang'][i % 2];
    row[27] = 'https://drive.google.com/file/d/1D' + i + 'CCCCCCCCCCCCCCCCCCCCCCCCCCCC/view';
    bigGrid.push(row);
  }
  const bigMock = buildMockSheet('Lf Monitor', bigGrid, { lastRow: bigGrid.length, lastColumn: bigCols });
  const bigCache = makeCacheService();
  const bigSandbox = makeSandbox(bigMock.sheet, bigCache, {});

  // Ketikan pertama: harus baca sheet + tulis cache
  bigMock.state.rangeReads = 0;
  bigCache.reset();
  const r1 = bigSandbox.searchKpmRows('bearing 6205', 60);
  const reads1 = bigMock.state.rangeReads;
  assert.ok(reads1 >= 1, 'Ketikan pertama harus membaca sheet');
  assert.ok(bigCache.stats.puts > 0, 'Ketikan pertama harus menulis cache');
  assert.strictEqual(bigCache.stats.rejected, 0,
    'TIDAK boleh ada cache yang ditolak karena >100KB (chunking harus mencegahnya)');
  assert.ok(bigCache.keys().length > 1, 'Cache harus dipecah jadi beberapa potongan');

  // Ketikan kedua: TIDAK boleh membaca sheet sama sekali
  bigMock.state.rangeReads = 0;
  const r2 = bigSandbox.searchKpmRows('autosol', 60);
  assert.strictEqual(bigMock.state.rangeReads, 0,
    'Ketikan kedua harus pakai cache (0 read), dapat ' + bigMock.state.rangeReads);
  assert.ok(r2.results.length > 0, 'Hasil dari cache harus tetap benar');
  assert.deepStrictEqual(
    bigSandbox.searchKpmRows('bearing 6205', 60).results.map(r => r.row),
    r1.results.map(r => r.row),
    'Hasil dari cache harus identik dengan hasil baca langsung'
  );

  console.log(`✓ Test 17 Passed: cache chunked AKTIF (${bigCache.keys().length} potongan, 0 rejected); ` +
    `ketikan ke-2 = ${bigMock.state.rangeReads} sheet read`);
}

// ---------------------------------------------------------------------------
// Test 18: clearSearchBarCacheForSheet_ membuang cache
// ---------------------------------------------------------------------------
{
  const smallMock = buildMockSheet('Lf Monitor', grid, { lastRow: 16, lastColumn: 28 });
  const c = makeCacheService();
  // docProps dipakai bersama: generasi cache disimpan di sana, bukan di cache.
  const docProps = new Map();
  const sb = makeSandbox(smallMock.sheet, c, { docProps });
  sb.searchKpmRows('bearing', 40);
  assert.ok(c.keys().length > 0, 'Cache harus terisi setelah pencarian');

  const genBefore = sb.getSearchGeneration_(smallMock.sheet);
  sb.clearSearchBarCacheForSheet_(smallMock.sheet);
  const genAfter = sb.getSearchGeneration_(smallMock.sheet);
  assert.strictEqual(genAfter, genBefore + 1,
    'Generasi cache harus naik 1 (bukan menghapus 1.600 key satu per satu)');

  // Setelah generasi naik, key versi berubah -> pencarian berikutnya baca sheet lagi
  smallMock.state.rangeReads = 0;
  sb.searchKpmRows('bearing', 40);
  assert.ok(smallMock.state.rangeReads >= 1, 'Setelah cache dibersihkan harus baca sheet lagi');
  console.log('✓ Test 18 Passed: clearSearchBarCacheForSheet_ menggugurkan cache via generasi (O(1))');
}

// ---------------------------------------------------------------------------
// Test 19: indexVersion berubah saat dimensi sheet berubah (cache otomatis gugur)
// ---------------------------------------------------------------------------
{
  const m1 = buildMockSheet('Lf Monitor', grid, { lastRow: 16, lastColumn: 28 });
  const c = makeCacheService();
  const sb1 = makeSandbox(m1.sheet, c, {});
  const v1 = sb1.getSearchIndexVersion_(m1.sheet);

  const m2 = buildMockSheet('Lf Monitor', grid, { lastRow: 20, lastColumn: 28 });
  const sb2 = makeSandbox(m2.sheet, c, {});
  const v2 = sb2.getSearchIndexVersion_(m2.sheet);

  assert.notStrictEqual(v1, v2, 'Versi index harus berubah saat lastRow berubah');
  assert.ok(/^v\d+_g\d+_/.test(v1),
    'Versi harus memuat versi skema + nomor generasi, dapat: ' + v1);

  // Cache dari sheet pertama tidak boleh dipakai untuk sheet yang dimensinya beda
  sb1.searchKpmRows('bearing', 40);
  m2.state.rangeReads = 0;
  sb2.searchKpmRows('bearing', 40);
  assert.ok(m2.state.rangeReads >= 1, 'Dimensi berubah harus memaksa baca ulang, bukan pakai cache lama');
  console.log(`✓ Test 19 Passed: indexVersion ${v1} != ${v2}, cache lama tidak dipakai salah`);
}

// ---------------------------------------------------------------------------
// Test 20: splitIntoChunks_ tidak memotong data
// ---------------------------------------------------------------------------
{
  const probe = makeSandbox(mock.sheet, makeCacheService(), {});
  const payload = 'x'.repeat(250);
  const parts = probe.splitIntoChunks_(payload, 100);
  assert.strictEqual(parts.length, 3, '250 char / 100 = 3 potongan, dapat ' + parts.length);
  assert.strictEqual(parts.join(''), payload, 'Gabungan potongan harus identik dengan aslinya');
  for (const p of parts) assert.ok(p.length <= 100, 'Tiap potongan tidak boleh > batas');
  // Catatan: hasil dari VM context berbeda realm, jadi bandingkan panjangnya
  // (deepStrictEqual akan gagal karena Array.prototype berbeda antar-realm).
  assert.strictEqual(probe.splitIntoChunks_('', 100).length, 0, 'String kosong => 0 potongan');
  console.log('✓ Test 20 Passed: splitIntoChunks_ memecah tanpa kehilangan data');
}

// ---------------------------------------------------------------------------
// Test 21: BUGFIX — edit isi sel TANPA mengubah jumlah baris harus
//          menggugurkan cache. Versi lama memakai lastRow+lastColumn sebagai
//          versi, sehingga edit sel tidak pernah menggugurkan cache dan
//          pencarian menyajikan data basi sampai TTL habis.
// ---------------------------------------------------------------------------
{
  const mockSheet = buildMockSheet('Lf Monitor', grid, { lastRow: 16, lastColumn: 28 });
  const c = makeCacheService();
  const docProps = new Map();
  const sb = makeSandbox(mockSheet.sheet, c, { docProps });

  // Populate cache
  const before = sb.searchKpmRows('bearing 6205', 40);
  assert.ok(before.results.length > 0, 'Pencarian awal harus menemukan hasil');

  // Simulasikan user mengedit sel: isi berubah, dimensi TETAP.
  mockSheet.state.rangeReads = 0;
  sb.clearSearchBarCacheForSheet_(mockSheet.sheet); // dipanggil onEdit

  const after = sb.searchKpmRows('bearing 6205', 40);
  assert.ok(mockSheet.state.rangeReads >= 1,
    'Setelah edit sel, index harus dibangun ulang (bukan memakai cache basi). ' +
    'Dapat ' + mockSheet.state.rangeReads + ' read.');

  // Dimensi tidak berubah — pastikan bukan dimensi yang menyelamatkan kita.
  assert.strictEqual(mockSheet.sheet.getLastRow(), 16, 'lastRow tidak berubah pada skenario ini');
  assert.ok(after.results.length > 0, 'Hasil tetap benar setelah rebuild');
  console.log('✓ Test 21 Passed: BUGFIX edit-sel menggugurkan cache walau dimensi tetap');
}

// ---------------------------------------------------------------------------
// Test 22: generasi tidak boleh naik hanya karena MEMBACA (read harus murni)
// ---------------------------------------------------------------------------
{
  const mockSheet = buildMockSheet('Lf Monitor', grid, { lastRow: 16, lastColumn: 28 });
  const c = makeCacheService();
  const docProps = new Map();
  const sb = makeSandbox(mockSheet.sheet, c, { docProps });

  const g0 = sb.getSearchGeneration_(mockSheet.sheet);
  sb.searchKpmRows('bearing', 40);
  sb.searchKpmRows('autosol', 40);
  const g1 = sb.getSearchGeneration_(mockSheet.sheet);

  assert.strictEqual(g1, g0, 'Pencarian (read-only) TIDAK boleh menaikkan generasi cache');
  console.log('✓ Test 22 Passed: pencarian tidak menaikkan generasi (cache tetap hidup)');
}

// ---------------------------------------------------------------------------
console.log('\n✅ Semua 22 test Search Bar LULUS.\n');
