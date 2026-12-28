#!/usr/bin/env node
/**
 * Test untuk RowFilter.gs — fitur collapse/expand bulan tertua.
 *
 * Cakupan:
 *   1. Deteksi bulan tertua dari campuran tipe sel (Date asli vs string
 *      "dd/MM/yyyy HH:mm:ss") — sheet ini menyimpan keduanya.
 *   2. Bulan tertua dipilih berdasarkan NILAI, bukan urutan baris.
 *   3. Baris dengan Post Date kosong / tidak valid tidak ikut disembunyikan.
 *   4. hideRows dipanggil per RENTANG, bukan per baris (zero single-cell loop).
 *   5. Baris sebulan yang terpecah dua blok -> dua rentang.
 *   6. Undo memanggil showRows dengan rentang identik saat collapse.
 *   7. Undo tanpa state -> tidak memanggil showRows, tidak throw.
 *   8. Collapse dua kali -> hideRows kedua tidak terjadi.
 *   9. Sheet bukan monitor -> hideRows tidak pernah dipanggil.
 *  10. isRowInCollapsedMonth() benar untuk baris di dalam & di luar rentang.
 *
 * Usage: node scripts/tests/test_row_filter.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

// ---------------------------------------------------------------------------
// Konstanta yang harus sama dengan KPMn.gs
// ---------------------------------------------------------------------------
const START_ROW = 10;
const COL_POST_DATE = 2; // Kolom B
const TOTAL_COLS = 28;

// ---------------------------------------------------------------------------
// Fake Sheet + Fake SpreadsheetApp + Fake PropertiesService
// ---------------------------------------------------------------------------

/**
 * Membuat sheet palsu. `dateColumn` berisi nilai kolom B untuk baris
 * START_ROW..N. Semua pemanggilan API dicatat ke `log`.
 */
function makeSheet({ dateColumn = [], sheetId = 1001, name = 'Lf Monitor', lastRow } = {}) {
  const log = { hideRows: [], showRows: [], reads: [] };

  const actualLastRow =
    lastRow !== undefined ? lastRow : START_ROW + dateColumn.length - 1;

  const sheet = {
    getSheetId: () => sheetId,
    getName: () => name,
    getLastRow: () => actualLastRow,
    getLastColumn: () => TOTAL_COLS,
    getMaxRows: () => Math.max(actualLastRow, START_ROW) + 500,

    /**
     * Hanya mendukung pola pembacaan kolom Post Date:
     * getRange(MONITOR_START_ROW, MONITOR_COL_POST_DATE, numRows, 1).getValues()
     */
    getRange(row, col, numRows, numCols) {
      log.reads.push([row, col, numRows, numCols]);
      const range = {
        getValues() {
          const out = [];
          for (let i = 0; i < numRows; i++) {
            out.push([dateColumn[i] !== undefined ? dateColumn[i] : '']);
          }
          return out;
        },
        getDisplayValues() {
          return range.getValues().map((r) => r.map((v) => String(v)));
        },
      };
      return range;
    },

    hideRows(start, count) {
      log.hideRows.push([start, count]);
    },
    showRows(start, count) {
      log.showRows.push([start, count]);
    },
  };

  return { sheet, log };
}

/**
 * Menyiapkan sandbox vm dengan RowFilter.gs + KPMn.gs (untuk konstanta &
 * getMonitoringSheet) + stub service Google Apps Script.
 */
function makeSandbox({ sheet, storage = new Map() }) {
  const toasts = [];
  const alerts = [];
  const errors = [];

  const sandbox = {
    Logger: { log: (m) => errors.push(m) },

    // Integritas selalu lolos pada test
    verifyAppSignature: () => true,

    // KPMn.gs::getCachedScriptTimeZone() memanggil Session.getScriptTimeZone(),
    // jadi yang perlu di-stub adalah Session (bukan getCachedScriptTimeZone).
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },

    Utilities: {
      formatDate: () => '04/12/2026 09:00:00',
    },

    PropertiesService: {
      getDocumentProperties: () => ({
        getProperty: (k) => (storage.has(k) ? storage.get(k) : null),
        setProperty: (k, v) => storage.set(k, v),
        deleteProperty: (k) => storage.delete(k),
      }),
    },

    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        toast: (msg, title) => toasts.push({ msg, title }),
      }),
      getUi: () => ({
        alert: (title, msg) => alerts.push({ title, msg }),
        ButtonSet: { OK: 'OK' },
      }),
    },
  };

  vm.createContext(sandbox);

  // KPMn.gs mendefinisikan konstanta kolom (MONITOR_COL_*, MONITOR_START_ROW, ...)
  // yang dipakai RowFilter.gs. Ia tidak punya statement eksekusi top-level
  // sehingga aman dimuat utuh.
  const kpmnCode = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'KPMn.gs'), 'utf8');
  vm.runInContext(kpmnCode, sandbox, { filename: 'KPMn.gs' });

  // WAJIB di-override SETELAH KPMn.gs dimuat: KPMn.gs mendefinisikan
  // getMonitoringSheet() sendiri, yang akan menimpa stub dan mencoba memanggil
  // ss.getSheetByName(). Kita arahkan langsung ke sheet palsu.
  sandbox.getMonitoringSheet = () => sheet;

  const rowFilterCode = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'RowFilter.gs'), 'utf8');
  vm.runInContext(rowFilterCode, sandbox, { filename: 'RowFilter.gs' });

  // `storage` adalah Map bersama yang bisa dibaca/ditulis test, dipakai untuk
  // memeriksa state tumpukan dan menyuntik state format lama (v1).
  return { sandbox, toasts, alerts, errors, docProps: storage };
}

// ---------------------------------------------------------------------------
// Helper dataset
// ---------------------------------------------------------------------------

/** String persis seperti yang ditulis KpmAction.gs. */
const strDate = (d, m, y, hh = '08', mm = '30', ss = '00') =>
  `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y} ${hh}:${mm}:${ss}`;

/** Date asli seperti yang ditulis DummyData.gs (ctx.today). */
const jsDate = (d, m, y) => new Date(y, m - 1, d);

let passed = 0;
function ok(name) {
  passed++;
  console.log(`✓ ${name}`);
}

console.log('\n=== Test RowFilter.gs (collapse/expand bulan tertua) ===\n');

// ---------------------------------------------------------------------------
// Test 1: deteksi bulan tertua dari campuran Date & string
// ---------------------------------------------------------------------------
{
  // Baris 10-12 : Januari (Date asli)
  // Baris 13-14 : Maret (string)
  // Baris 15    : Desember (string)
  const dateColumn = [
    jsDate(5, 1, 2026),
    jsDate(6, 1, 2026),
    jsDate(7, 1, 2026),
    strDate(3, 3, 2026),
    strDate(9, 3, 2026),
    strDate(1, 12, 2026),
  ];

  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });
  sandbox.collapseOldestMonth();

  assert.deepStrictEqual(log.hideRows, [[START_ROW, 3]],
    'Januari (3 baris berurutan) harus disembunyikan dalam SATU rentang');
  ok('Test 1: Bulan tertua dideteksi dari campuran Date asli & string dd/MM/yyyy');
}

// ---------------------------------------------------------------------------
// Test 2: bulan tertua berdasarkan nilai, bukan urutan baris
// ---------------------------------------------------------------------------
{
  // Baris pertama justru Desember; Januari ada di tengah.
  const dateColumn = [
    strDate(1, 12, 2026),
    strDate(2, 12, 2026),
    strDate(4, 1, 2026),
    strDate(5, 1, 2026),
    strDate(6, 6, 2026),
  ];

  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });
  sandbox.collapseOldestMonth();

  assert.deepStrictEqual(log.hideRows, [[START_ROW + 2, 2]],
    'Januari harus dipilih walau bukan baris paling atas');
  ok('Test 2: Bulan tertua dipilih berdasarkan nilai, bukan urutan baris');
}

// ---------------------------------------------------------------------------
// Test 3: baris Post Date kosong / tidak valid diabaikan
// ---------------------------------------------------------------------------
{
  const dateColumn = [
    strDate(4, 2, 2026),  // Februari (tertua)
    '',                   // kosong -> jangan sembunyikan
    strDate(5, 2, 2026),  // Februari
    'bukan tanggal',      // tidak valid -> jangan sembunyikan
    strDate(1, 7, 2026),  // Juli
  ];

  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });
  sandbox.collapseOldestMonth();

  assert.deepStrictEqual(log.hideRows, [
    [START_ROW, 1],
    [START_ROW + 2, 1],
  ], 'Hanya baris ber-Post Date valid milik Februari yang disembunyikan');
  ok('Test 3: Baris Post Date kosong/tidak valid tidak ikut disembunyikan');
}

// ---------------------------------------------------------------------------
// Test 4: 30 baris satu bulan -> tepat SATU panggilan hideRows
// ---------------------------------------------------------------------------
{
  const dateColumn = [];
  for (let i = 0; i < 30; i++) dateColumn.push(strDate((i % 28) + 1, 1, 2026));
  dateColumn.push(strDate(1, 5, 2026)); // bulan lain supaya bukan satu-satunya

  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });
  sandbox.collapseOldestMonth();

  assert.strictEqual(log.hideRows.length, 1,
    `hideRows harus dipanggil 1x untuk 30 baris berurutan, bukan 30x (dapat ${log.hideRows.length})`);
  assert.deepStrictEqual(log.hideRows[0], [START_ROW, 30]);
  ok('Test 4: Zero single-cell loop — 30 baris = 1 panggilan hideRows');
}

// ---------------------------------------------------------------------------
// Test 5: satu bulan terpecah dua blok -> dua rentang
// ---------------------------------------------------------------------------
{
  const dateColumn = [
    strDate(1, 3, 2026),  // Maret blok 1
    strDate(2, 3, 2026),
    strDate(3, 8, 2026),  // Agustus menyela
    strDate(4, 3, 2026),  // Maret blok 2
    strDate(5, 3, 2026),
  ];

  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });
  sandbox.collapseOldestMonth();

  assert.deepStrictEqual(log.hideRows, [
    [START_ROW, 2],
    [START_ROW + 3, 2],
  ], 'Bulan yang terpecah harus jadi dua rentang terpisah');
  ok('Test 5: Bulan terpecah dua blok -> dua rentang terpisah');
}

// ---------------------------------------------------------------------------
// Test 6: undo memakai rentang identik dengan saat collapse
// ---------------------------------------------------------------------------
{
  const dateColumn = [
    jsDate(10, 1, 2026),
    jsDate(11, 1, 2026),
    jsDate(12, 1, 2026),
    jsDate(15, 9, 2026),
  ];

  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });

  sandbox.collapseOldestMonth();
  const hiddenRanges = log.hideRows.slice();

  sandbox.expandCollapsedMonth();

  assert.deepStrictEqual(log.showRows, hiddenRanges,
    'showRows harus memakai rentang yang persis sama dengan hideRows');
  ok('Test 6: Undo mengembalikan tepat rentang yang disembunyikan');
}

// ---------------------------------------------------------------------------
// Test 7: undo tanpa state -> tidak memanggil showRows, tidak throw
// ---------------------------------------------------------------------------
{
  const { sheet, log } = makeSheet({ dateColumn: [jsDate(1, 1, 2026)] });
  const { sandbox, toasts } = makeSandbox({ sheet });

  assert.doesNotThrow(() => sandbox.expandCollapsedMonth(),
    'expandCollapsedMonth() tanpa state tidak boleh throw');
  assert.deepStrictEqual(log.showRows, [],
    'Tidak boleh ada showRows bila tidak ada lipatan aktif');
  assert.ok(toasts.some((t) => /tidak ada lipatan/i.test(t.msg)),
    'User harus diberi tahu bahwa tidak ada lipatan aktif');
  ok('Test 7: Undo tanpa state aman & tidak menyentuh baris apa pun');
}

// ---------------------------------------------------------------------------
// Test 8: collapse BERKALI-KALI menumpuk — tiap panggilan melipat satu bulan
//         berikutnya (bukan menolak panggilan kedua).
// ---------------------------------------------------------------------------
{
  // Jan, Feb, Jun 2026 -> 3 bulan berbeda
  const dateColumn = [
    jsDate(1, 1, 2026),  // baris 10 (Jan)
    jsDate(2, 2, 2026),  // baris 11 (Feb)
    jsDate(1, 6, 2026),  // baris 12 (Jun)
  ];

  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });

  // Panggilan 1 -> Januari
  sandbox.collapseOldestMonth();
  assert.deepStrictEqual(log.hideRows, [[START_ROW, 1]],
    'Collapse pertama harus melipat Januari saja');

  // Panggilan 2 -> Februari (Januari tidak dipilih lagi)
  sandbox.collapseOldestMonth();
  assert.deepStrictEqual(log.hideRows, [
    [START_ROW, 1],
    [START_ROW + 1, 1],
  ], 'Collapse kedua harus melipat Februari, bukan mengulang Januari');

  // Panggilan 3 -> Juni
  sandbox.collapseOldestMonth();
  assert.deepStrictEqual(log.hideRows, [
    [START_ROW, 1],
    [START_ROW + 1, 1],
    [START_ROW + 2, 1],
  ], 'Collapse ketiga harus melipat Juni');

  ok('Test 8: Collapse berulang menumpuk satu bulan per panggilan');
}

// ---------------------------------------------------------------------------
// Test 8b: setelah semua bulan dilipat, collapse berikutnya tidak melakukan apa-apa
// ---------------------------------------------------------------------------
{
  const dateColumn = [jsDate(1, 1, 2026), jsDate(1, 6, 2026)];
  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox, toasts } = makeSandbox({ sheet });

  sandbox.collapseOldestMonth(); // Jan
  sandbox.collapseOldestMonth(); // Jun
  const afterTwo = log.hideRows.length;
  assert.strictEqual(afterTwo, 2, 'Dua bulan -> dua panggilan hideRows');

  sandbox.collapseOldestMonth(); // tidak ada bulan tersisa
  assert.strictEqual(log.hideRows.length, afterTwo,
    'Tidak boleh ada hideRows tambahan saat semua bulan sudah dilipat');
  assert.ok(toasts.some((t) => /semua bulan sudah dilipat/i.test(t.msg)),
    'User harus diberi tahu bahwa semua bulan sudah dilipat');
  ok('Test 8b: Semua bulan dilipat -> panggilan lanjutan tidak mengubah apa pun');
}

// ---------------------------------------------------------------------------
// Test 8c: expand membuka SATU bulan per panggilan (undo berlapis)
// ---------------------------------------------------------------------------
{
  const dateColumn = [
    jsDate(1, 1, 2026),  // Jan
    jsDate(2, 2, 2026),  // Feb
    jsDate(1, 6, 2026),  // Jun
  ];

  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });

  sandbox.collapseOldestMonth(); // Jan
  sandbox.collapseOldestMonth(); // Feb
  sandbox.collapseOldestMonth(); // Jun
  assert.strictEqual(log.hideRows.length, 3, 'Tiga bulan terlipat');

  // Undo 1 -> buka Jun (terakhir dilipat), Jan & Feb tetap terlipat
  sandbox.expandCollapsedMonth();
  assert.deepStrictEqual(log.showRows, [[START_ROW + 2, 1]],
    'Undo pertama harus membuka Juni (bulan terakhir dilipat)');

  // Undo 2 -> buka Feb
  sandbox.expandCollapsedMonth();
  assert.deepStrictEqual(log.showRows, [
    [START_ROW + 2, 1],
    [START_ROW + 1, 1],
  ], 'Undo kedua harus membuka Februari');

  // Undo 3 -> buka Jan
  sandbox.expandCollapsedMonth();
  assert.deepStrictEqual(log.showRows, [
    [START_ROW + 2, 1],
    [START_ROW + 1, 1],
    [START_ROW, 1],
  ], 'Undo ketiga harus membuka Januari');

  // Undo 4 -> tidak ada apa-apa
  const before = log.showRows.length;
  sandbox.expandCollapsedMonth();
  assert.strictEqual(log.showRows.length, before,
    'Undo saat tumpukan kosong tidak boleh memanggil showRows');
  ok('Test 8c: Expand membuka satu bulan per panggilan (urutan terbalik / LIFO)');
}

// ---------------------------------------------------------------------------
// Test 9: setelah undo, collapse bisa dijalankan lagi
// ---------------------------------------------------------------------------
{
  const dateColumn = [
    jsDate(1, 1, 2026),
    jsDate(2, 1, 2026),
    jsDate(1, 6, 2026),
  ];

  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });

  sandbox.collapseOldestMonth();
  sandbox.expandCollapsedMonth();
  sandbox.collapseOldestMonth();

  assert.strictEqual(log.hideRows.length, 2,
    'Setelah undo, collapse harus bisa dijalankan kembali');
  ok('Test 9: Siklus collapse -> expand -> collapse berjalan');
}

// ---------------------------------------------------------------------------
// Test 10: sheet monitor tidak ditemukan -> tidak menyentuh apa pun
// ---------------------------------------------------------------------------
{
  const { sheet, log } = makeSheet({ dateColumn: [jsDate(1, 1, 2026)] });
  const { sandbox, alerts } = makeSandbox({ sheet });
  sandbox.getMonitoringSheet = () => null;

  sandbox.collapseOldestMonth();

  assert.deepStrictEqual(log.hideRows, [],
    'Tanpa sheet monitor, hideRows tidak boleh dipanggil');
  assert.ok(alerts.length > 0, 'User harus diberi tahu sheet tidak ditemukan');
  ok('Test 10: Sheet monitor tidak ada -> tidak ada perubahan apa pun');
}

// ---------------------------------------------------------------------------
// Test 11: isRowInCollapsedMonth() akurat di dalam & di luar rentang
// ---------------------------------------------------------------------------
{
  const dateColumn = [
    jsDate(1, 1, 2026), // baris 10
    jsDate(2, 1, 2026), // baris 11
    jsDate(1, 7, 2026), // baris 12
  ];

  const { sheet } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });

  sandbox.collapseOldestMonth();

  assert.strictEqual(sandbox.isRowInCollapsedMonth(sheet, START_ROW), true,
    'Baris pertama bulan terlipat harus terdeteksi di dalam rentang');
  assert.strictEqual(sandbox.isRowInCollapsedMonth(sheet, START_ROW + 1), true,
    'Baris terakhir bulan terlipat harus terdeteksi di dalam rentang');
  assert.strictEqual(sandbox.isRowInCollapsedMonth(sheet, START_ROW + 2), false,
    'Baris bulan lain harus terdeteksi di luar rentang');
  assert.strictEqual(sandbox.isRowInCollapsedMonth(sheet, START_ROW - 1), false,
    'Baris header tidak boleh dianggap terlipat');

  // Setelah undo, tidak ada baris yang dianggap terlipat.
  sandbox.expandCollapsedMonth();
  assert.strictEqual(sandbox.isRowInCollapsedMonth(sheet, START_ROW), false,
    'Setelah undo, tidak ada rentang terlipat tersisa');
  ok('Test 11: isRowInCollapsedMonth() akurat untuk baris dalam/luar rentang');
}

// ---------------------------------------------------------------------------
// Test 12: bulan tertua lintas tahun (Des 2025 vs Jan 2026)
// ---------------------------------------------------------------------------
{
  const dateColumn = [
    strDate(15, 12, 2025), // tertua: Desember 2025
    strDate(20, 12, 2025),
    strDate(5, 1, 2026),
    strDate(6, 1, 2026),
  ];

  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });
  sandbox.collapseOldestMonth();

  assert.deepStrictEqual(log.hideRows, [[START_ROW, 2]],
    'Desember 2025 harus dipilih sebagai tertua, bukan Januari 2026');
  ok('Test 12: Perbandingan bulan benar lintas tahun (Des 2025 < Jan 2026)');
}

// ---------------------------------------------------------------------------
// Test 13: _toContiguousRanges_ unit test
// ---------------------------------------------------------------------------
{
  const { sheet } = makeSheet({ dateColumn: [jsDate(1, 1, 2026)] });
  const { sandbox } = makeSandbox({ sheet });
  const toRangesRaw = sandbox._toContiguousRanges_;

  // Array yang dibuat di dalam konteks vm punya prototype Array yang berbeda,
  // sehingga deepStrictEqual gagal walau isinya identik. Normalisasi dulu.
  const toRanges = (input) => JSON.parse(JSON.stringify(toRangesRaw(input)));

  assert.deepStrictEqual(toRanges([]), [], 'Array kosong -> tidak ada rentang');
  assert.deepStrictEqual(toRanges([10]), [[10, 1]], 'Satu baris -> satu rentang 1 baris');
  assert.deepStrictEqual(toRanges([10, 11, 12]), [[10, 3]], 'Berurutan -> satu rentang');
  assert.deepStrictEqual(toRanges([12, 10, 11]), [[10, 3]], 'Tidak terurut -> tetap digabung');
  assert.deepStrictEqual(toRanges([10, 12]), [[10, 1], [12, 1]], 'Terputus -> dua rentang');
  assert.deepStrictEqual(toRanges([10, 10, 11]), [[10, 2]], 'Duplikat diabaikan');
  ok('Test 13: _toContiguousRanges_ menggabungkan baris berurutan dengan benar');
}

// ---------------------------------------------------------------------------
// Test 14: migrasi state v1 (satu bulan) -> v2 (tumpukan)
// ---------------------------------------------------------------------------
{
  const dateColumn = [jsDate(1, 1, 2026), jsDate(1, 6, 2026)];
  const { sheet, log } = makeSheet({ dateColumn });
  const { sandbox, docProps } = makeSandbox({ sheet });

  // State format LAMA (v1): satu bulan langsung di root, tanpa `stack`.
  docProps.set('COLLAPSED_MONTH_RANGES_V1', JSON.stringify({
    sheetId: sheet.getSheetId(),
    sheetName: 'Lf Monitor',
    year: 2026,
    month: 1,
    label: 'Januari 2026',
    ranges: [[START_ROW, 1]],
    rowCount: 1,
    lastRowSnapshot: START_ROW + 1,
    collapsedAt: '01/12/2026 10:00:00',
  }));

  // Harus terbaca sebagai tumpukan berisi 1 entri
  const stack = sandbox._loadCollapsedStack_(sheet);
  assert.strictEqual(stack.length, 1, 'State v1 harus dimigrasikan jadi 1 entri tumpukan');
  assert.strictEqual(stack[0].year, 2026);
  assert.strictEqual(stack[0].month, 1);

  // Undo harus bisa membuka lipatan lama itu
  sandbox.expandCollapsedMonth();
  assert.deepStrictEqual(log.showRows, [[START_ROW, 1]],
    'Lipatan format lama harus tetap bisa dibuka setelah pembaruan');

  // Setelah undo, tumpukan kosong
  assert.strictEqual(sandbox._loadCollapsedStack_(sheet).length, 0,
    'Tumpukan harus kosong setelah undo terakhir');
  ok('Test 14: State v1 (satu bulan) dimigrasikan otomatis ke v2 (tumpukan)');
}

// ---------------------------------------------------------------------------
// Test 15: getCollapsedMonths() mengembalikan seluruh tumpukan
// ---------------------------------------------------------------------------
{
  const dateColumn = [jsDate(1, 1, 2026), jsDate(1, 2, 2026), jsDate(1, 6, 2026)];
  const { sheet } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });

  sandbox.collapseOldestMonth(); // Jan
  sandbox.collapseOldestMonth(); // Feb

  const months = sandbox.getCollapsedMonths(sheet);
  assert.strictEqual(months.length, 2, 'Harus ada 2 bulan terlipat, dapat ' + months.length);
  assert.strictEqual(months[0].key, 2026 * 12 + 0, 'Entri pertama = Januari');
  assert.strictEqual(months[1].key, 2026 * 12 + 1, 'Entri kedua = Februari');
  ok('Test 15: getCollapsedMonths() mengembalikan seluruh bulan terlipat');
}

// ---------------------------------------------------------------------------
// Test 16: isRowInCollapsedMonth() mengenali baris di lapisan mana pun
// ---------------------------------------------------------------------------
{
  const dateColumn = [jsDate(1, 1, 2026), jsDate(1, 2, 2026), jsDate(1, 6, 2026)];
  const { sheet } = makeSheet({ dateColumn });
  const { sandbox } = makeSandbox({ sheet });

  sandbox.collapseOldestMonth(); // Jan (baris 10)
  sandbox.collapseOldestMonth(); // Feb (baris 11)

  assert.strictEqual(sandbox.isRowInCollapsedMonth(sheet, START_ROW), true,
    'Baris Januari (lapisan bawah) harus terdeteksi terlipat');
  assert.strictEqual(sandbox.isRowInCollapsedMonth(sheet, START_ROW + 1), true,
    'Baris Februari (lapisan atas) harus terdeteksi terlipat');
  assert.strictEqual(sandbox.isRowInCollapsedMonth(sheet, START_ROW + 2), false,
    'Baris Juni tidak terlipat');
  ok('Test 16: isRowInCollapsedMonth() memeriksa semua lapisan, bukan hanya teratas');
}

console.log(`\n=== ${passed} test passed ===\n`);
