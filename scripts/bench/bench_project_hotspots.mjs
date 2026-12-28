#!/usr/bin/env node
/**
 * Benchmark 2 hotspot project-wide:
 *   A. getKpmMonitoringData() — duplikasi extractHyperlinkUrl per baris
 *   B. searchMaterialDatabase() — toUpperCase() per material per ketikan
 *
 * Usage: node scripts/bench/bench_project_hotspots.mjs [--rows=1500] [--mats=4000]
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { performance } from 'perf_hooks';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');

const args = process.argv.slice(2);
const g = (n, d) => { const h = args.find(a => a.startsWith(`--${n}=`)); return h ? h.split('=')[1] : d; };
const ROWS = parseInt(g('rows', '1500'), 10);
const MATS = parseInt(g('mats', '4000'), 10);

// ---------------------------------------------------------------------------
// A. extractHyperlinkUrl: berapa banyak panggilan per baris?
// ---------------------------------------------------------------------------
console.log('='.repeat(72));
console.log('A. getKpmMonitoringData — pemanggilan extractHyperlinkUrl per baris');
console.log('='.repeat(72));

const monitorCode = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'KpmMonitor.gs'), 'utf8');
const webCfg = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'WebConfig.gs'), 'utf8');
const kpmnHead = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'KPMn.gs'), 'utf8');

// Hitung pemanggilan statis di dalam loop
const loopBody = monitorCode.substring(monitorCode.indexOf('for (var i = 0; i < displayData.length'));
const callCount = (loopBody.match(/extractHyperlinkUrl\(/g) || []).length;
console.log(`  Pemanggilan extractHyperlinkUrl di dalam loop: ${callCount}`);

// Identifikasi duplikat: 4 kolom × 2 blok
const firstBlock = ['rowBuktiBer', 'rowBuktiTib', 'rowGpsTrack', 'rowBuktiDiterima'];
const secondBlock = ['buktiBerangkat', 'buktiTiba', 'gpsTrack', 'buktiDiterima'];
console.log(`  Blok 1 (dalam if rawKpm) : ${firstBlock.join(', ')}`);
console.log(`  Blok 2 (di luar if)      : ${secondBlock.join(', ')}`);
console.log(`  -> Kolom yang sama dihitung DUA KALI untuk baris ber-NoLF.`);

// Ukur biaya nyata
function extractHyperlinkUrl(dispVal, formulaVal, rawVal) {
  if (formulaVal && formulaVal.indexOf("HYPERLINK") !== -1) {
    var match = formulaVal.match(/=HYPERLINK\(\s*"([^"]+)"/i);
    if (match) return match[1];
  }
  var rawStr = String(rawVal || "").trim();
  if (rawStr.indexOf("http") === 0) return rawStr;
  var dispStr = String(dispVal || "").trim();
  if (dispStr.indexOf("http") === 0) return dispStr;
  return "";
}

const HYPER = '=HYPERLINK("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view", "[Link]")';
const rows = [];
for (let i = 0; i < ROWS; i++) {
  rows.push({
    disp: '[Link]',
    formula: HYPER,
  });
}

function measure(duplicateCalls) {
  const t0 = performance.now();
  let sink = 0;
  for (const r of rows) {
    if (duplicateCalls) {
      // 8 panggilan (seperti sekarang)
      extractHyperlinkUrl(r.disp, r.formula, r.disp);
      extractHyperlinkUrl(r.disp, r.formula, r.disp);
      extractHyperlinkUrl(r.disp, r.formula, r.disp);
      extractHyperlinkUrl(r.disp, r.formula, r.disp);
      extractHyperlinkUrl(r.disp, r.formula, r.disp);
      extractHyperlinkUrl(r.disp, r.formula, r.disp);
      extractHyperlinkUrl(r.disp, r.formula, r.disp);
      sink += extractHyperlinkUrl(r.disp, r.formula, r.disp).length;
    } else {
      // 4 panggilan (setelah dedup)
      extractHyperlinkUrl(r.disp, r.formula, r.disp);
      extractHyperlinkUrl(r.disp, r.formula, r.disp);
      extractHyperlinkUrl(r.disp, r.formula, r.disp);
      sink += extractHyperlinkUrl(r.disp, r.formula, r.disp).length;
    }
  }
  return { ms: performance.now() - t0, sink };
}

// warm-up
measure(true); measure(false);
const dup = measure(true);
const ded = measure(false);
console.log(`\n  ${ROWS} baris:`);
console.log(`    SEKARANG (8 panggilan/baris): ${dup.ms.toFixed(1)}ms`);
console.log(`    DEDUP    (4 panggilan/baris): ${ded.ms.toFixed(1)}ms`);
console.log(`    Hemat: ${(dup.ms - ded.ms).toFixed(1)}ms (${((1 - ded.ms / dup.ms) * 100).toFixed(0)}%)`);

// ---------------------------------------------------------------------------
// B. searchMaterialDatabase: toUpperCase per material per ketikan
// ---------------------------------------------------------------------------
console.log('\n' + '='.repeat(72));
console.log(`B. searchMaterialDatabase — ${MATS} material`);
console.log('='.repeat(72));

const codeGs = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'Code.gs'), 'utf8');
// Ambil hanya fungsi searchMaterialDatabase (sampai kurung kurawal penutupnya).
function sliceFunction(src, name) {
  const start = src.indexOf('function ' + name);
  if (start === -1) throw new Error('Fungsi tidak ditemukan: ' + name);
  let i = src.indexOf('{', start);
  let depth = 0;
  let inStr = null;
  for (let p = i; p < src.length; p++) {
    const ch = src[p];
    if (inStr) {
      if (ch === '\\') { p++; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === '/' && src[p + 1] === '/') { while (p < src.length && src[p] !== '\n') p++; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return src.substring(start, p + 1); }
  }
  throw new Error('Kurung tidak tertutup: ' + name);
}
const searchFnSrc = sliceFunction(codeGs, 'searchMaterialDatabase');

// Bangun map material realistis
const map = {};
const PREFIX = ['MTR', 'BRG', 'SKN', 'LMP', 'VLV', 'SNS', 'PMP', 'FLT', 'BLT', 'NUT'];
const NAMES = ['Bearing', 'Skun Fork', 'Lampu LED', 'Valve', 'Sensor', 'Pompa',
  'Filter', 'Baut', 'Mur', 'Kipas', 'Resistor', 'Kapasitor', 'Kabel'];
for (let i = 0; i < MATS; i++) {
  const kode = PREFIX[i % PREFIX.length] + '-' + String(10000 + i);
  map[kode.toUpperCase()] = {
    kode: kode,
    nama: NAMES[i % NAMES.length] + ' Tipe ' + (i % 500) + ' Ukuran ' + (i % 12) + 'mm',
    satuan: 'PCS'
  };
}

function makeSandbox() {
  const sb = {
    Logger: { log: () => {} },
    Utilities: { formatDate: () => '', computeDigest: () => [], DigestAlgorithm: {}, Charset: {} },
    CacheService: { getScriptCache: () => ({ get: () => null, put: () => {}, putAll: () => {}, getAll: () => ({}), remove: () => {} }) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getSheetByName: () => null, getSheets: () => [], getId: () => 'm' }),
      BorderStyle: { SOLID: 'SOLID' }, flush: () => {}
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }), getDocumentProperties: () => ({ getProperty: () => null, setProperty: () => {} }) },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    HtmlService: { createHtmlOutputFromFile: () => ({ setWidth() { return this; }, setHeight() { return this; } }), createTemplateFromFile: () => ({ evaluate() { return { getContent: () => '', setWidth() { return this; }, setHeight() { return this; } }; } }) },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 500, getContentText: () => '' }) },
    ContentService: { createTextOutput: () => ({ setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    DriveApp: { getFileById: () => null },
    getMaterialDatabaseMap: () => map,
    WEB_CONFIG: {}
  };
  vm.createContext(sb);
  // Jalankan hanya fungsi search
  vm.runInContext(searchFnSrc, sb, { filename: 'searchMaterialDatabase' });
  return sb;
}

const sb = makeSandbox();
const searchMaterialDatabase = vm.runInContext('searchMaterialDatabase', sb);
if (typeof searchMaterialDatabase !== 'function') {
  throw new Error('searchMaterialDatabase tidak terdefinisi di sandbox');
}

// Skenario nyata: user mengetik di kolom material, 6 karakter
const TYPING = ['b', 'be', 'bea', 'bear', 'beari', 'bearin'];
function runTyping() {
  const t0 = performance.now();
  let last = 0;
  for (const q of TYPING) last = searchMaterialDatabase(q, 30).length;
  return { ms: performance.now() - t0, last };
}

runTyping(); // warm
const typed = runTyping();
console.log(`  Mengetik "${TYPING[TYPING.length - 1]}" (${TYPING.length} ketikan):`);
console.log(`    Waktu total : ${typed.ms.toFixed(1)}ms`);
console.log(`    Per ketikan : ${(typed.ms / TYPING.length).toFixed(1)}ms`);
console.log(`    Hasil terakhir: ${typed.last} material`);

// Simulasi perbaikan: nama sudah uppercase di-cache
const mapUpper = {};
for (const k of Object.keys(map)) {
  mapUpper[k] = { kode: map[k].kode, nama: map[k].nama, namaUpper: map[k].nama.toUpperCase(), satuan: map[k].satuan };
}
function searchOptimized(query, limit) {
  var q = String(query || "").trim().toUpperCase();
  if (!q) return [];
  var maxResults = Math.min(Math.max(parseInt(limit || "30", 10), 1), 100);
  var results = [];
  var keys = Object.keys(mapUpper);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var mat = mapUpper[k];
    if (!mat) continue;
    if (k.indexOf(q) === 0) {
      results.push(mat);
      if (results.length >= maxResults) return results;
    }
  }
  for (var j = 0; j < keys.length; j++) {
    var kSub = keys[j];
    var matSub = mapUpper[kSub];
    if (!matSub) continue;
    if (kSub.indexOf(q) === 0) continue;
    if (kSub.indexOf(q) !== -1 || (matSub.namaUpper && matSub.namaUpper.indexOf(q) !== -1)) {
      results.push(matSub);
      if (results.length >= maxResults) break;
    }
  }
  return results;
}
function runTypingOpt() {
  const t0 = performance.now();
  let last = 0;
  for (const q of TYPING) last = searchOptimized(q, 30).length;
  return { ms: performance.now() - t0, last };
}
runTypingOpt();
const typedOpt = runTypingOpt();
console.log(`\n  SETELAH nama di-pre-uppercase di cache:`);
console.log(`    Waktu total : ${typedOpt.ms.toFixed(1)}ms`);
console.log(`    Per ketikan : ${(typedOpt.ms / TYPING.length).toFixed(1)}ms`);
console.log(`    Hemat       : ${((1 - typedOpt.ms / typed.ms) * 100).toFixed(0)}%`);
console.log(`    Hasil sama  : ${typed.last === typedOpt.last ? 'YA' : 'TIDAK'}`);

// Hasil harus identik
let identical = true;
for (const q of ['bearing', 'BRG-10000', 'skun', 'led', 'zzz', 'pompa 12']) {
  const a = searchMaterialDatabase(q, 30).map(m => m.kode).join(',');
  const b = searchOptimized(q, 30).map(m => m.kode).join(',');
  if (a !== b) { identical = false; console.log(`    MISMATCH "${q}": ${a.substring(0,60)} vs ${b.substring(0,60)}`); }
}
console.log(`    Semua query identik: ${identical ? 'YA' : 'TIDAK'}`);

console.log('\n' + '='.repeat(72));
