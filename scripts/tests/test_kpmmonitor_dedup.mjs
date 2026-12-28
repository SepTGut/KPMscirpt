#!/usr/bin/env node
/**
 * Test untuk KpmMonitor.gs — memastikan deduplikasi extractHyperlinkUrl
 * TIDAK mengubah hasil yang dikembalikan.
 *
 * Sebelum: 8 panggilan extractHyperlinkUrl per baris (4 di dalam if, 4 lagi
 *          di luar if) — kolom sama diekstrak dua kali.
 * Sesudah: 4 panggilan per baris, hasil ekstraksi dipakai ulang.
 *
 * Test membandingkan output versi lama (dari git) vs versi baru untuk dataset
 * yang sama, lalu menghitung jumlah panggilan.
 *
 * Usage: node scripts/tests/test_kpmmonitor_dedup.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const TOTAL_COLS = 28;
const START_ROW = 10;

// ---------------------------------------------------------------------------
// Dataset: campuran baris ber-NoLF (grup) & baris lanjutan tanpa NoLF
// ---------------------------------------------------------------------------
const LOGO = 'https://drive.google.com/file/d/1LOGO/view';

function buildGrid() {
  const rows = [];
  // 3 grup KPM; grup 1 punya 3 item, grup 2 punya 2 item, grup 3 punya 1 item
  const groups = [
    { noLf: '001/PPO/LF/IX/2026', items: 3, pic: 'Aang', driver: 'Sutrisno', asal: 'Tiron', tuj: 'Candi Sewu', status: 'Jalan' },
    { noLf: '002/PPO/LF/IX/2026', items: 2, pic: 'Budi', driver: 'Wawan', asal: 'Sukosari', tuj: 'Remul', status: 'Tiba' },
    { noLf: '003/PPO/LF/IX/2026', items: 1, pic: 'Citra', driver: 'Bagus', asal: 'Remul', tuj: 'Tiron', status: 'Selesai' }
  ];

  let rowIdx = 0;
  for (const g of groups) {
    for (let it = 1; it <= g.items; it++) {
      const row = new Array(TOTAL_COLS).fill('');
      // No LF hanya di baris pertama setiap grup (seperti pola sheet sebenarnya)
      row[2] = it === 1 ? g.noLf : '';
      row[3] = it;
      row[4] = 'KODE-' + rowIdx;
      row[5] = 'Barang ' + rowIdx;
      row[10] = String(it);
      row[12] = 'PCS';
      row[14] = g.pic;
      row[16] = g.asal;
      row[17] = g.tuj;
      row[18] = g.driver;
      row[22] = g.status;
      row[1] = '12/01/2026';
      rows.push(row);
      rowIdx++;
    }
  }
  return rows;
}

const DATA_ROWS = buildGrid();

// Formula hyperlink per kolom foto/GPS.
// Kolom (1-based): 24=FOTO_BER, 25=FOTO_TIB, 26=GPS_TRACK, 28=FOTO_DITERIMA
const FORMULA_COLS = [24, 25, 26, 28];
const FORMULAS_BY_ROW = DATA_ROWS.map((_, i) => ({
  24: `=HYPERLINK("https://drive.google.com/file/d/1BER${i}/view", "[Link]")`,
  25: `=HYPERLINK("https://drive.google.com/file/d/1TIB${i}/view", "[Link]")`,
  26: `=HYPERLINK("https://maps.google.com/?q=-7.6${i}", "🗺️ Titik Lokasi")`,
  28: `=HYPERLINK("https://drive.google.com/file/d/1TER${i}/view", "📸 Bukti Diterima")`
}));

const DISPLAY = DATA_ROWS.map((r, i) => {
  const copy = r.slice();
  copy[23] = '[Link]';
  copy[24] = '[Link]';
  copy[25] = '🗺️ Titik Lokasi';
  copy[27] = '📸 Bukti Diterima';
  return copy;
});

// ---------------------------------------------------------------------------
// Mock sheet yang melacak jumlah pembacaan
// ---------------------------------------------------------------------------
function makeSheet(tracker) {
  return {
    getName: () => 'Lf Monitor',
    getLastRow: () => START_ROW + DATA_ROWS.length - 1,
    getLastColumn: () => TOTAL_COLS,
    getMaxColumns: () => TOTAL_COLS,
    getMaxRows: () => 1000,
    getRange(a, b, c, d) {
      let sr, sc, nr, nc;
      if (typeof a === 'string') {
        const m = a.match(/^([A-Z]+)(\d+)$/);
        const tc = (s) => { let n = 0; for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64); return n; };
        sr = parseInt(m[2], 10); sc = tc(m[1]); nr = 1; nc = 1;
      } else { sr = a; sc = b; nr = c; nc = d; }
      const r0 = sr - START_ROW;
      return {
        getDisplayValues: () => {
          tracker.displayReads++;
          const out = [];
          for (let r = 0; r < nr; r++) {
            const src = DISPLAY[r0 + r] || new Array(TOTAL_COLS).fill('');
            out.push(src.slice(sc - 1, sc - 1 + nc));
          }
          return out;
        },
        getValues: () => {
          tracker.valueReads++;
          const out = [];
          for (let r = 0; r < nr; r++) {
            const src = DATA_ROWS[r0 + r] || new Array(TOTAL_COLS).fill('');
            out.push(src.slice(sc - 1, sc - 1 + nc));
          }
          return out;
        },
        getFormulas: () => {
          tracker.formulaReads++;
          const out = [];
          for (let r = 0; r < nr; r++) {
            const src = FORMULAS_BY_ROW[r0 + r] || {};
            const rowOut = [];
            for (let c = 0; c < nc; c++) {
              const col = sc + c;
              rowOut.push(FORMULA_COLS.indexOf(col) !== -1 ? (src[col] || '') : '');
            }
            out.push(rowOut);
          }
          return out;
        },
        setValues: () => { tracker.setValueCalls++; },
        getCell: () => ({ getValue: () => '', setValue: () => {} })
      };
    }
  };
}

// ---------------------------------------------------------------------------
// Sandbox dengan penghitung extractHyperlinkUrl
// ---------------------------------------------------------------------------
function makeSandbox(sheet, counter) {
  const sandbox = {
    Logger: { log: () => {} },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    Utilities: { formatDate: () => '', computeDigest: () => [], DigestAlgorithm: {}, Charset: {} },
    CacheService: {
      getScriptCache: () => ({
        get: () => null, put: () => {}, putAll: () => {}, getAll: () => ({}), remove: () => {}
      })
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getActiveSheet: () => sheet,
        getSheetByName: () => null,
        getSheets: () => [sheet],
        getId: () => 'mock',
        toast: () => {}
      }),
      BorderStyle: { SOLID: 'SOLID' },
      flush: () => {}
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {}, deleteProperty: () => {} }),
      getDocumentProperties: () => ({ getProperty: () => null, setProperty: () => {} })
    },
    ContentService: { createTextOutput: () => ({ setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 500, getContentText: () => '' }) },
    HtmlService: {
      createHtmlOutputFromFile: () => ({ setWidth() { return this; }, setHeight() { return this; }, setTitle() { return this; } }),
      createTemplateFromFile: () => ({ evaluate() { const o = { getContent: () => '', setWidth() { return o; }, setHeight() { return o; } }; return o; } })
    },
    DriveApp: { getFileById: () => null, getFilesByName: () => ({ hasNext: () => false }) },
    verifyAppSignature: () => true
  };
  vm.createContext(sandbox);
  return sandbox;
}

// Stub extractHyperlinkUrl sendiri agar bisa dihitung + perilaku sama persis
const EXTRACT_IMPL = `
function extractHyperlinkUrl(dispVal, formulaVal, rawVal) {
  if (formulaVal && formulaVal.indexOf("HYPERLINK") !== -1) {
    var match = formulaVal.match(/=HYPERLINK\\(\\s*"([^"]+)"/i);
    if (match) return match[1];
  }
  var rawStr = String(rawVal || "").trim();
  if (rawStr.indexOf("http") === 0) return rawStr;
  var dispStr = String(dispVal || "").trim();
  if (dispStr.indexOf("http") === 0) return dispStr;
  return "";
}
`;

function runVersion(monitorSource, label) {
  const tracker = { displayReads: 0, valueReads: 0, formulaReads: 0, setValueCalls: 0 };
  const counter = { extract: 0 };
  const sheet = makeSheet(tracker);
  const sandbox = makeSandbox(sheet, counter);

  // Konstanta + helper yang dibutuhkan dari modul lain
  vm.runInContext(`
    var MONITOR_SHEET_NAME = "Lf Monitor";
    var MONITOR_START_ROW = ${START_ROW};
    var MONITOR_TOTAL_COLS = ${TOTAL_COLS};
    var MONITOR_COL_NOLF = 3, MONITOR_COL_SPEK = 6, MONITOR_COL_KODE = 5;
    var MONITOR_COL_QTY = 11, MONITOR_COL_UOM = 13;
    var MONITOR_COL_PIC = 15, MONITOR_COL_DRIVER = 19, MONITOR_COL_PROYEK = 8;
    var MONITOR_COL_POST_DATE = 2, MONITOR_COL_WKT_BERANGKAT = 20, MONITOR_COL_WKT_TIBA = 21;
    var MONITOR_COL_DURASI = 22, MONITOR_COL_STATUS = 23;
    var MONITOR_COL_WSAWAL = 17, MONITOR_COL_WSTUJUAN = 18;
    var MONITOR_COL_FOTO_BER = 24, MONITOR_COL_FOTO_TIB = 25;
    var MONITOR_COL_GPS_TRACK = 26, MONITOR_COL_PENERIMA = 27, MONITOR_COL_FOTO_DITERIMA = 28;
    var KPM_STATUS = { BARU_DIBUAT: 'Baru Dibuat', BERANGKAT: 'Jalan', TIBA: 'Tiba', SELESAI: 'Selesai' };
    var STATUS_CODES = { 'Baru Dibuat': 'BARU_DIBUAT', 'Jalan': 'BERANGKAT', 'Tiba': 'TIBA', 'Selesai': 'SELESAI' };
    function normalizeKpmStatus(v) { return String(v || '').trim(); }
    function isTestRecord() { return false; }
    function formatWaktuDisplay(s) { return s || 'Menunggu update...'; }
    function getMonitoringSheet() { return SpreadsheetApp.getActiveSpreadsheet().getActiveSheet(); }
    function putMonitoringCache() {}
    function getMonitoringCache() { return null; }
  `, sandbox);

  // extractHyperlinkUrl versi penghitung
  vm.runInContext(EXTRACT_IMPL.replace('function extractHyperlinkUrl',
    'function extractHyperlinkUrl_real'), sandbox);
  vm.runInContext(`
    function extractHyperlinkUrl(d, f, r) {
      __counter.extract++;
      return extractHyperlinkUrl_real(d, f, r);
    }
  `, sandbox);
  sandbox.__counter = counter;

  vm.runInContext(monitorSource, sandbox, { filename: label + '/KpmMonitor.gs' });

  const result = sandbox.getKpmMonitoringData(true, true, false);
  return { result, counter, tracker, label };
}

// ---------------------------------------------------------------------------
// Ambil versi LAMA dari git
// ---------------------------------------------------------------------------
let oldSource = null;
const OLD_REF = process.env.OLD_REF || 'c125291';
try {
  oldSource = execSync(`git show ${OLD_REF}:gas/KpmMonitor.gs`, { cwd: rootDir, encoding: 'utf8' });
} catch (e) {
  console.log(`(tidak bisa mengambil versi lama dari ${OLD_REF}: ${e.message})`);
}

const newSource = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'KpmMonitor.gs'), 'utf8');

const after = runVersion(newSource, 'SESUDAH');

// ---------------------------------------------------------------------------
// Test 1: hasil baru tetap benar (3 grup KPM)
// ---------------------------------------------------------------------------
assert.strictEqual(after.result.length, 3,
  `Harus ada 3 KPM, dapat ${after.result.length}`);
const ids = after.result.map(k => k.nomor).sort();
assert.strictEqual(ids.join(','), '001/PPO/LF/IX/2026,002/PPO/LF/IX/2026,003/PPO/LF/IX/2026',
  'Nomor KPM harus lengkap');
console.log(`✓ Test 1 Passed: ${after.result.length} KPM terbentuk dengan benar`);

// ---------------------------------------------------------------------------
// Test 2: daftarBarang & URL tetap benar
// ---------------------------------------------------------------------------
const byId = {};
for (const k of after.result) byId[k.nomor] = k;

assert.strictEqual(byId['001/PPO/LF/IX/2026'].daftarBarang.length, 3,
  'KPM 001 harus punya 3 item');
assert.strictEqual(byId['002/PPO/LF/IX/2026'].daftarBarang.length, 2,
  'KPM 002 harus punya 2 item');
assert.strictEqual(byId['003/PPO/LF/IX/2026'].daftarBarang.length, 1,
  'KPM 003 harus punya 1 item');

for (const k of after.result) {
  assert.ok(k.buktiBerangkat && k.buktiBerangkat.indexOf('https://') === 0,
    `${k.nomor}: buktiBerangkat harus URL, dapat '${k.buktiBerangkat}'`);
  assert.ok(k.buktiTiba && k.buktiTiba.indexOf('https://') === 0,
    `${k.nomor}: buktiTiba harus URL`);
  assert.ok(k.gpsTrack && k.gpsTrack.indexOf('https://') === 0,
    `${k.nomor}: gpsTrack harus URL`);
  assert.ok(k.buktiDiterima && k.buktiDiterima.indexOf('https://') === 0,
    `${k.nomor}: buktiDiterima harus URL`);
}
console.log('✓ Test 2 Passed: daftarBarang & semua URL (berangkat/tiba/GPS/diterima) terisi benar');

// ---------------------------------------------------------------------------
// Test 3: jumlah extractHyperlinkUrl turun (dedup berhasil)
// ---------------------------------------------------------------------------
const rowsProcessed = DATA_ROWS.length;
const callsAfter = after.counter.extract;
const expectedAfter = rowsProcessed * 4;
assert.strictEqual(callsAfter, expectedAfter,
  `Harus ${expectedAfter} panggilan (${rowsProcessed} baris x 4), dapat ${callsAfter}`);
console.log(`✓ Test 3 Passed: ${callsAfter} panggilan extractHyperlinkUrl untuk ${rowsProcessed} baris (= 4/baris)`);

// ---------------------------------------------------------------------------
// Test 4: bandingkan dengan versi LAMA — hasil identik, panggilan lebih sedikit
// ---------------------------------------------------------------------------
if (oldSource) {
  const before = runVersion(oldSource, 'SEBELUM');

  const oldCalls = before.counter.extract;
  assert.strictEqual(callsAfter < oldCalls, true,
    `Versi baru harus lebih sedikit panggilan (${callsAfter} < ${oldCalls})`);

  // Bandingkan struktur hasil secara mendalam
  const norm = (list) => JSON.stringify(list.map(k => ({
    nomor: k.nomor, status: k.status, lokasi: k.lokasi, pic: k.pic, driver: k.driver,
    buktiBerangkat: k.buktiBerangkat, buktiTiba: k.buktiTiba, gpsTrack: k.gpsTrack,
    buktiDiterima: k.buktiDiterima, penerima: k.penerima,
    daftarBarang: k.daftarBarang
  })).sort((a, b) => a.nomor.localeCompare(b.nomor)));

  assert.strictEqual(norm(after.result), norm(before.result),
    'Hasil versi baru harus IDENTIK dengan versi lama');

  const saved = oldCalls - callsAfter;
  const pct = ((saved / oldCalls) * 100).toFixed(0);
  console.log(`✓ Test 4 Passed: hasil IDENTIK dengan versi lama; panggilan ${oldCalls} -> ${callsAfter} (-${saved}, -${pct}%)`);
} else {
  console.log('✓ Test 4 SKIP: versi lama tidak tersedia');
}

// ---------------------------------------------------------------------------
// Test 5: jumlah baca sheet tidak bertambah (tidak ada round-trip tambahan)
// ---------------------------------------------------------------------------
assert.strictEqual(after.tracker.displayReads, 1,
  `Grid harus dibaca SEKALI, dapat ${after.tracker.displayReads}`);
assert.strictEqual(after.tracker.formulaReads, 1,
  `Formula harus dibaca SEKALI, dapat ${after.tracker.formulaReads}`);
console.log(`✓ Test 5 Passed: baca sheet tetap efisien (display=${after.tracker.displayReads}, formula=${after.tracker.formulaReads})`);

// ---------------------------------------------------------------------------
console.log('\n✅ Semua 5 test KpmMonitor dedup LULUS.\n');
