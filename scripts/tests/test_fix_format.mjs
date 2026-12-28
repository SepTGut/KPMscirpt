#!/usr/bin/env node
/**
 * Test untuk FixFormat.gs — resolusi tahun dinamis & normalisasi No LF lintas tahun.
 *
 * Cakupan:
 *   1. normalizeNoLfTo3Digits pada tahun 2026 & simulasi tahun 2027
 *      (termasuk fallback 4-digit non-5-part).
 *   2. resolveExpectedYearForRow_ untuk 7 skenario:
 *      - Native JS Date di Post Date -> "2027"
 *      - String "dd/MM/yyyy ..." dan ISO "yyyy-MM-dd" di Post Date -> "2027"
 *      - Baris historis "28/12/2026" saat script dijalankan di 2027 -> "2026"
 *      - Baris lanjutan multi-item dengan Post Date kosong mengikuti grup 2026 -> "2026"
 *      - Baris historis mandiri tanpa Post Date & No LF /2026 saat dijalankan di 2027 -> "2026"
 *      - Baris dengan Post Date kosong & tahun drag-fill masa depan (/2031) di 2027 -> "2027"
 *      - Baris dengan Post Date kosong & tanpa/corrupt tahun -> fallback tahun berjalan
 *   3. Simulasi penuh fixFormat() pada tahun 2027 dengan baris campuran 2026 & 2027.
 *
 * Usage: node scripts/tests/test_fix_format.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const START_ROW = 10;
const TOTAL_COLS = 28;

function makeMockDateClass(fixedYear, fixedMonthIndex = 0, fixedDay = 15) {
  const RealDate = Date;
  function MockDate(...args) {
    if (args.length === 0) {
      return new RealDate(fixedYear, fixedMonthIndex, fixedDay, 9, 0, 0);
    }
    return new RealDate(...args);
  }
  MockDate.UTC = RealDate.UTC;
  MockDate.parse = RealDate.parse;
  MockDate.now = () => new RealDate(fixedYear, fixedMonthIndex, fixedDay, 9, 0, 0).getTime();
  return MockDate;
}

function makeFakeSheet(initialRows = []) {
  const rows = initialRows.map((r) => {
    const padded = r.slice(0, TOTAL_COLS);
    while (padded.length < TOTAL_COLS) padded.push('');
    return padded;
  });

  let flushed = false;
  const alerts = [];
  const toasts = [];

  const noopRange = {
    setValues(newVals) {
      for (let i = 0; i < newVals.length; i++) {
        rows[i] = newVals[i].slice();
      }
      return noopRange;
    },
    getValues() {
      return rows.map((r) => r.slice());
    },
    getFormulas() {
      return rows.map((r) => r.map(() => ''));
    },
    setVerticalAlignment() { return noopRange; },
    setFontFamily() { return noopRange; },
    setFontSize() { return noopRange; },
    setBackground() { return noopRange; },
    setHorizontalAlignment() { return noopRange; },
    setWrap() { return noopRange; },
    setBorder() { return noopRange; },
  };

  const sheet = {
    getName: () => 'Lf Monitor',
    getLastRow: () => (rows.length > 0 ? START_ROW + rows.length - 1 : START_ROW - 1),
    getRange(row, col, numRows, numCols) {
      if (row === START_ROW && col === 1 && numCols === TOTAL_COLS && numRows === rows.length) {
        return noopRange;
      }
      return noopRange;
    },
  };

  return {
    sheet,
    rows,
    alerts,
    toasts,
    getFlushed: () => flushed,
    markFlushed: () => { flushed = true; },
  };
}

function makeSandbox({ fixedYear = 2026, fixedMonthIndex = 11, fixedDay = 21, sheetSetup = null } = {}) {
  const fake = sheetSetup || makeFakeSheet();
  const sandbox = {
    Date: makeMockDateClass(fixedYear, fixedMonthIndex, fixedDay),
    Logger: { log: () => {} },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    Utilities: { formatDate: () => '15/01/' + fixedYear + ' 09:00:00' },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => null }),
      getDocumentProperties: () => ({ getProperty: () => null, setProperty: () => {} }),
    },
    SpreadsheetApp: {
      BorderStyle: { SOLID: 'SOLID' },
      getActiveSpreadsheet: () => ({
        toast: (msg, title) => fake.toasts.push({ msg, title }),
      }),
      getUi: () => null,
      flush: () => fake.markFlushed(),
    },
  };

  vm.createContext(sandbox);

  const kpmnCode = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'KPMn.gs'), 'utf8');
  vm.runInContext(kpmnCode, sandbox, { filename: 'KPMn.gs' });

  // Override stubs after KPMn.gs loads
  sandbox.verifyAppSignature = () => true;
  sandbox.getMonitoringSheet = () => fake.sheet;
  sandbox.relaxSheetDataValidation = () => {};
  sandbox.invalidateMonitoringCache = () => {};
  sandbox.clearSearchBarCacheForSheet_ = () => {};

  const fixFormatCode = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'FixFormat.gs'), 'utf8');
  vm.runInContext(fixFormatCode, sandbox, { filename: 'FixFormat.gs' });

  return { sandbox, fake };
}

let passed = 0;
function ok(name) {
  passed++;
  console.log(`✓ ${name}`);
}

console.log('\n=== Test FixFormat.gs (dynamic year resolution & normalization) ===\n');

// 1. normalizeNoLfTo3Digits in 2026
{
  const { sandbox } = makeSandbox({ fixedYear: 2026, fixedMonthIndex: 11, fixedDay: 21 });
  assert.strictEqual(
    sandbox.normalizeNoLfTo3Digits('070/PPO/LF/IX/2030'),
    '070/PPO/LF/IX/2026',
    'drag-fill 2030 -> 2026 in 2026'
  );
  assert.strictEqual(
    sandbox.normalizeNoLfTo3Digits('0001/PPO/LF/IX/2026'),
    '001/PPO/LF/IX/2026',
    'over-padded 0001 -> 001'
  );
  assert.strictEqual(
    sandbox.normalizeNoLfTo3Digits('1/PPO/LF/IX/2026'),
    '001/PPO/LF/IX/2026',
    'single digit 1 -> 001'
  );
  assert.strictEqual(
    sandbox.normalizeNoLfTo3Digits('000/PPO/LF/IX/2026'),
    '001/PPO/LF/IX/2026',
    'zero 000 -> 001'
  );
  ok('normalizeNoLfTo3Digits behaves properly in 2026');
}

// 2. normalizeNoLfTo3Digits in mocked 2027 (standard 5-part & trailing 4-digit fallback)
{
  const { sandbox } = makeSandbox({ fixedYear: 2027, fixedMonthIndex: 0, fixedDay: 15 });
  assert.strictEqual(
    sandbox.normalizeNoLfTo3Digits('451/PPO/LF/I/2027'),
    '451/PPO/LF/I/2027',
    '451/PPO/LF/I/2027 preserved in 2027'
  );
  assert.strictEqual(
    sandbox.normalizeNoLfTo3Digits('451/PPO/LF/I/2031'),
    '451/PPO/LF/I/2027',
    'drag-fill 2031 -> 2027 in 2027'
  );
  assert.strictEqual(
    sandbox.normalizeNoLfTo3Digits('070/LF/2027'),
    '070/LF/2027',
    'trailing 4-digit non-5-part 070/LF/2027 preserved in 2027'
  );
  assert.strictEqual(
    sandbox.normalizeNoLfTo3Digits('070/LF/2031'),
    '070/LF/2027',
    'trailing 4-digit non-5-part 070/LF/2031 clamped to 2027 in 2027'
  );
  assert.strictEqual(
    sandbox.normalizeNoLfTo3Digits('450/PPO/LF/XII/2026', '2026'),
    '450/PPO/LF/XII/2026',
    'historical 2026 row stays 2026 when expectedYear is 2026'
  );
  ok('normalizeNoLfTo3Digits behaves properly in mocked 2027');
}

// 3. resolveExpectedYearForRow_ scenarios in mocked 2027
{
  const { sandbox } = makeSandbox({ fixedYear: 2027, fixedMonthIndex: 0, fixedDay: 15 });

  // (a) Native JS Date(2027, 0, 15) in Post Date -> "2027"
  assert.strictEqual(
    sandbox.resolveExpectedYearForRow_(new Date(2027, 0, 15), '451/PPO/LF/I/2031', '', '', 2027),
    '2027',
    'Native JS Date(2027, 0, 15) -> 2027'
  );

  // (b) String "dd/MM/yyyy HH:mm:ss" and ISO "yyyy-MM-dd" in Post Date -> "2027"
  assert.strictEqual(
    sandbox.resolveExpectedYearForRow_('15/01/2027 08:00:00', '451/PPO/LF/I/2031', '', '', 2027),
    '2027',
    'dd/MM/yyyy string -> 2027'
  );
  assert.strictEqual(
    sandbox.resolveExpectedYearForRow_('2027-01-15', '451/PPO/LF/I/2031', '', '', 2027),
    '2027',
    'ISO yyyy-MM-dd string -> 2027'
  );

  // (c) Historical "28/12/2026" in Post Date when running in 2027 -> "2026"
  assert.strictEqual(
    sandbox.resolveExpectedYearForRow_('28/12/2026 10:15:00', '450/PPO/LF/XII/2026', '', '', 2027),
    '2026',
    'Historical Post Date 28/12/2026 preserved in 2027'
  );

  // (d) Multi-item continuation row with blank Post Date and same sequence after active 2026 group -> inherits "2026"
  assert.strictEqual(
    sandbox.resolveExpectedYearForRow_('', '450/PPO/LF/XII/2026', '2026', '450/PPO/LF/XII/2026', 2027),
    '2026',
    'Continuation row with blank Post Date & same seq inherits 2026'
  );
  assert.strictEqual(
    sandbox.resolveExpectedYearForRow_('', '450/PPO/LF/XII/2027', '2026', '450/PPO/LF/XII/2026', 2027),
    '2026',
    'Drag-filled continuation row with blank Post Date & same seq inherits 2026'
  );
  assert.strictEqual(
    sandbox.resolveExpectedYearForRow_('', '', '2026', '450/PPO/LF/XII/2026', 2027),
    '2026',
    'Continuation row with blank Post Date & blank No LF inherits 2026'
  );

  // (e) Standalone historical row with blank Post Date & 450/PPO/LF/XII/2026 when running in 2027 -> "2026"
  assert.strictEqual(
    sandbox.resolveExpectedYearForRow_('', '450/PPO/LF/XII/2026', '2027', '451/PPO/LF/I/2027', 2027),
    '2026',
    'Standalone historical row with different seq & /2026 preserves 2026'
  );

  // (f) Standalone row with blank Post Date & drag-filled /2031 when running in 2027 -> "2027"
  assert.strictEqual(
    sandbox.resolveExpectedYearForRow_('', '451/PPO/LF/I/2031', '2026', '450/PPO/LF/XII/2026', 2027),
    '2027',
    'Standalone row with drag-fill future /2031 clamps to 2027'
  );

  // (g) Blank Post Date and blank/corrupted year -> defaults to currentYearNum
  assert.strictEqual(
    sandbox.resolveExpectedYearForRow_('', 'NO-YEAR', '', '', 2027),
    '2027',
    'Blank Post Date & corrupted No LF falls back to 2027'
  );
  assert.strictEqual(
    sandbox.resolveExpectedYearForRow_('', '', '', '', 2027),
    '2027',
    'Blank Post Date & blank No LF without active group falls back to 2027'
  );

  ok('resolveExpectedYearForRow_ covers all 7 edge cases in 2027');
}

// 4. End-to-end fixFormat() run in mocked 2027 across mixed 2026/2027 rows
{
  const makeRow = ({ postDate = '', noLf = '', item = '', kode = 'K-01', spek = 'Material Test', qty = 1, uom = 'pcs' }) => {
    const r = new Array(TOTAL_COLS).fill('');
    r[1] = postDate;   // MONITOR_COL_POST_DATE (2)
    r[2] = noLf;       // MONITOR_COL_NOLF (3)
    r[3] = item;       // MONITOR_COL_ITEM (4)
    r[4] = kode;       // MONITOR_COL_KODE (5)
    r[5] = spek;       // MONITOR_COL_SPEK (6)
    r[9] = qty;        // MONITOR_COL_QTY (10)
    r[11] = uom;       // MONITOR_COL_UOM (12)
    return r;
  };

  const initialRows = [
    // Historical 2026 Item 1
    makeRow({ postDate: '28/12/2026 14:00:00', noLf: '450/PPO/LF/XII/2026', item: 1, kode: 'K-100' }),
    // Historical 2026 Item 2 (blank Post Date, drag-fill accidentally incremented year to 2027)
    makeRow({ postDate: '', noLf: '450/PPO/LF/XII/2027', item: 2, kode: 'K-101' }),
    // Standalone 2026 row without Post Date
    makeRow({ postDate: '', noLf: '449/PPO/LF/XII/2026', item: 1, kode: 'K-099' }),
    // New 2027 row with native JS Date & drag-fill corrupted /2031
    makeRow({ postDate: new Date(2027, 0, 2), noLf: '451/PPO/LF/I/2031', item: 1, kode: 'K-201' }),
    // New 2027 row with string date
    makeRow({ postDate: '03/01/2027 08:15:00', noLf: '452/PPO/LF/I/2027', item: 1, kode: 'K-202' }),
  ];

  const fake = makeFakeSheet(initialRows);
  const { sandbox } = makeSandbox({ fixedYear: 2027, fixedMonthIndex: 0, fixedDay: 15, sheetSetup: fake });

  sandbox.fixFormat();

  assert.strictEqual(fake.getFlushed(), true, 'SpreadsheetApp.flush() was called');
  assert.strictEqual(fake.rows[0][2], '450/PPO/LF/XII/2026', 'Row 1 keeps /2026');
  assert.strictEqual(fake.rows[1][2], '450/PPO/LF/XII/2026', 'Row 2 inherits /2026 and reverts drag-fill /2027');
  assert.strictEqual(fake.rows[1][3], 2, 'Row 2 stays item 2 under 450/PPO/LF/XII/2026');
  assert.strictEqual(fake.rows[2][2], '449/PPO/LF/XII/2026', 'Row 3 preserves standalone /2026 even without Post Date');
  assert.strictEqual(fake.rows[3][2], '451/PPO/LF/I/2027', 'Row 4 clamps drag-fill /2031 -> /2027 from Post Date');
  assert.strictEqual(fake.rows[4][2], '452/PPO/LF/I/2027', 'Row 5 preserves /2027');
  ok('End-to-end fixFormat() handles 2026->2027 mixed sheet rows cleanly');
}

console.log(`\nSemua ${passed} pengujian FixFormat.gs LULUS!\n`);
