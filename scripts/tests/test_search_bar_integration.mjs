#!/usr/bin/env node
/**
 * TEST INTEGRASI ALUR PENUH: openSearchBar() -> cari -> pilih -> baris terpilih.
 *
 * Test unit memanggil fungsi satu per satu. Test ini menyambungkannya seperti
 * pemakaian nyata di Google Sheets, untuk menangkap bug yang hanya muncul saat
 * fungsi-fungsi dirangkai:
 *
 *   1. openSearchBar() membaca keyword J4:L5 dan menyiapkan template (termasuk
 *      index klien yang dikirim ke dialog).
 *   2. Template benar-benar ter-render dengan JSON yang valid & aman.
 *   3. searchKpmRows() memberi hasil yang sama dengan yang akan dihitung klien.
 *   4. goToSearchRow() memilih baris yang benar di sheet.
 *   5. Cache tetap konsisten sepanjang alur (tidak ada baca berulang).
 *
 * Usage: node scripts/tests/test_search_bar_integration.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const serverCode = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBar.gs'), 'utf8');
const dialogHtml = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'SearchBarDialog.html'), 'utf8');
const codeGs = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'Code.gs'), 'utf8');
const macrosGs = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'macros.gs'), 'utf8');

const TOTAL_COLS = 28;

// ---------------------------------------------------------------------------
// Dataset: 60 baris data, keyword di J4:L5
// ---------------------------------------------------------------------------
const SPEKS = ['Bearing 6205 C3', 'Bearing 6206 C3', 'Skun Fork KSP', 'Kipas Fan 5x5cm 24V',
  'Autosol Pasta 100gr', 'LED Hijau 5mm', 'Connector Housing Harting'];

function buildGrid() {
  const g = [];
  for (let r = 1; r <= 9; r++) g.push(new Array(TOTAL_COLS).fill(''));
  g[7] = ['NO', 'Post Date', 'No LF', 'Item', 'Kode Material', 'Spesifikasi', 'WBS', 'Proyek',
    'Type Car', 'TS/Batch/Set', 'Qty Diminta', 'Qty Diserahkan', 'UoM', 'SN', 'PIC KPM',
    'Keterangan', 'Dari/ws awal', 'Tujuan/ws tujuan', 'Driver', 'Waktu Berangkat', 'Waktu Tiba',
    'Durasi', 'Status Tracking', 'Foto Berangkat', 'Foto Tiba', 'GPS Track', 'Penerima', 'Foto Diterima'];
  // Keyword di sel merge J4:L5 (hanya J4 terisi, sisanya kosong seperti aslinya)
  g[3][9] = '  bearing 6205  ';

  for (let i = 0; i < 60; i++) {
    const row = new Array(TOTAL_COLS).fill('');
    row[1] = '12/01/2026';
    row[2] = String(1 + Math.floor(i / 3)).padStart(3, '0') + '/PPO/LF/IX/2026';
    row[3] = (i % 3) + 1;
    row[4] = 'MTR-' + (100 + i);
    row[5] = SPEKS[i % SPEKS.length];
    row[6] = 'WBS-' + (1000 + (i % 10));
    row[7] = 'Proyek ' + (i % 4);
    row[13] = 'SN-' + (100000 + i);
    row[14] = ['Aang', 'Budi', 'Citra'][i % 3];
    row[18] = ['Sutrisno', 'Wawan'][i % 2];
    row[22] = ['Antri', 'Jalan', 'Tiba', 'Diterima'][i % 4];
    row[26] = ['Budi', 'Aang'][i % 2];
    g.push(row);
  }
  return g;
}

const GRID = buildGrid();

// ---------------------------------------------------------------------------
// Mock sheet
// ---------------------------------------------------------------------------
function makeSheet(grid) {
  const state = { activeRange: null, activated: false, reads: 0 };
  return {
    state,
    obj: {
      getName: () => 'Lf Monitor',
      getSheetId: () => 777,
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
          state.reads++;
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
          activate: () => { state.activeRange = { sr, sc, nr, nc }; return true; },
          setValues: () => true
        };
      },
      activate: () => { state.activated = true; },
      setActiveRange: (r) => { state.activeRange = r; return r; },
      getActiveCell: () => ({ getRow: () => (state.activeRange ? state.activeRange.sr : 0) })
    }
  };
}

function makeCache() {
  const store = new Map();
  const stats = { puts: 0, rejects: 0, gets: 0 };
  return {
    store, stats,
    api: {
      get(k) { stats.gets++; return store.has(k) ? store.get(k) : null; },
      getAll(ks) { stats.gets += ks.length; const o = {}; for (const k of ks) if (store.has(k)) o[k] = store.get(k); return o; },
      put(k, v) { stats.puts++; if (typeof v === 'string' && v.length > 102400) { stats.rejects++; return; } store.set(k, v); },
      putAll(o) { for (const k in o) { stats.puts++; if (typeof o[k] === 'string' && o[k].length > 102400) { stats.rejects++; continue; } store.set(k, o[k]); } },
      remove(k) { store.delete(k); }
    }
  };
}

// ---------------------------------------------------------------------------
// Sandbox server, dengan template & UI asli ditangkap
// ---------------------------------------------------------------------------
function setup() {
  const sheet = makeSheet(GRID);
  const cache = makeCache();
  const captured = { template: null, dialog: null, dialogs: [] };

  const sandbox = {
    Logger: { log: () => {} },
    CacheService: { getScriptCache: () => cache.api },
    SpreadsheetApp: {
      BorderStyle: { SOLID: 'SOLID' },
      getActiveSpreadsheet: () => ({
        getActiveSheet: () => sheet.obj,
        getId: () => 'ss-integration',
        toast: () => {}
      }),
      getUi: () => ({
        alert: () => {},
        showModalDialog: (html, title) => {
          captured.dialog = { html, title };
          captured.dialogs.push({ html, title });
        }
      })
    },
    HtmlService: {
      createTemplateFromFile: (name) => {
        const tpl = { _name: name };
        tpl.evaluate = () => {
          captured.template = tpl;
          const out = {
            _w: 0, _h: 0,
            setWidth(w) { out._w = w; return out; },
            setHeight(h) { out._h = h; return out; },
            getContent() { return 'RENDERED'; }
          };
          return out;
        };
        return tpl;
      }
    },
    getMonitoringSheet: () => sheet.obj,
    verifyAppSignature: () => true
  };
  vm.createContext(sandbox);
  vm.runInContext(serverCode, sandbox, { filename: 'SearchBar.gs' });
  return { sandbox, sheet, cache, captured };
}

// ---------------------------------------------------------------------------
// Test 1: openSearchBar() membaca keyword dari J4:L5 dan membuka dialog
// ---------------------------------------------------------------------------
const { sandbox, sheet, cache, captured } = setup();

const before = sheet.state.reads;
const payload = sandbox.openSearchBar();
const readsDuringOpen = sheet.state.reads - before;

assert.ok(payload, 'openSearchBar() harus mengembalikan payload');
assert.strictEqual(payload.initialKeyword, 'bearing 6205', 'Keyword harus dari J4:L5, dapat: ' + payload.initialKeyword);
assert.strictEqual(payload.sheetName, 'Lf Monitor');
assert.strictEqual(payload.keywordRange, 'J4:L5');
assert.strictEqual(payload.foundKeyword, true);

assert.ok(captured.dialog, 'Dialog harus ditampilkan');
assert.strictEqual(captured.dialog.title, '🔎 Pencarian Cepat KPM');
console.log(`✓ Test 1 Passed: openSearchBar() -> keyword "bearing 6205" dari J4:L5, dialog terbuka (${readsDuringOpen} baca sheet)`);

// ---------------------------------------------------------------------------
// Test 2: template ter-render dengan ukuran benar & variabel ter-inject
// ---------------------------------------------------------------------------
const tpl = captured.template;
assert.ok(tpl, 'Template harus dievaluasi');
for (const key of ['initialKeywordJson', 'sheetNameJson', 'keywordRangeJson', 'indexVersionJson', 'clientIndexJson']) {
  assert.ok(Object.prototype.hasOwnProperty.call(tpl, key),
    'Template harus meng-inject variabel ' + key);
}

assert.strictEqual(tpl.initialKeywordJson, '"bearing 6205"', 'initialKeywordJson harus JSON valid');
assert.strictEqual(tpl.sheetNameJson, '"Lf Monitor"');
assert.strictEqual(tpl.keywordRangeJson, '"J4:L5"');
assert.ok(/^"v\d+_g\d+_/.test(tpl.indexVersionJson),
  'indexVersion harus memuat skema cache + generasi, dapat: ' + tpl.indexVersionJson);

// clientIndex harus JSON valid dan berisi index yang bisa dipakai klien
const clientIndex = JSON.parse(tpl.clientIndexJson);
assert.ok(clientIndex, 'clientIndex harus dikirim (sheet kecil -> mode klien)');
assert.ok(Array.isArray(clientIndex.rows) && clientIndex.rows.length > 0, 'clientIndex.rows harus terisi');
assert.deepStrictEqual(clientIndex.keyCols, [3, 4, 5, 6, 14], 'keyCols harus ikut dikirim');
assert.strictEqual(clientIndex.startRow, 10, 'startRow harus 10');
assert.strictEqual(clientIndex.minScore, 300, 'minScore harus ikut dikirim');
assert.ok(Array.isArray(clientIndex.columnLabels), 'columnLabels harus dikirim');

// Setiap baris index harus punya bentuk yang dipakai klien: {r, m, c[], d:{t,x}}
for (const row of clientIndex.rows.slice(0, 5)) {
  assert.strictEqual(typeof row.r, 'number', 'row.r harus number');
  assert.ok(Array.isArray(row.c), 'row.c harus array');
  assert.strictEqual(typeof row.m, 'string', 'row.m harus string bitmask');
  assert.strictEqual(row.m.length, 28, 'bitmask harus 28 karakter (A..AB), dapat ' + row.m.length);
  assert.ok(/^[01]+$/.test(row.m), 'bitmask hanya boleh 0/1: ' + row.m);
  // Jumlah bit '1' harus sama dengan jumlah compact -> penunjuk kolom sinkron.
  const ones = (row.m.match(/1/g) || []).length;
  assert.strictEqual(row.c.length, ones, 'jumlah bit 1 harus = panjang c');
  assert.ok(row.d && typeof row.d.t === 'string' && typeof row.d.x === 'string', 'row.d harus {t,x}');
  // compact hanya boleh huruf kecil & angka
  for (const cp of row.c) assert.ok(/^[a-z0-9]+$/.test(cp), 'compact harus lowercase alfanumerik: ' + cp);
  // Kolom label hyperlink (X=24, Y=25, Z=26, AB=28) harus SELALU '0'
  for (const col of [24, 25, 26, 28]) {
    assert.strictEqual(row.m.charAt(col - 1), '0',
      'kolom ' + col + ' (label hyperlink konstan) tidak boleh diindeks');
  }
}
console.log(`✓ Test 2 Passed: template ter-render, 5 variabel ter-inject, index ${clientIndex.rows.length} baris valid (skema bitmask v4)`);

// ---------------------------------------------------------------------------
// Test 3: ukuran dialog sesuai permintaan (1120x800) & payload index wajar
// ---------------------------------------------------------------------------
const dialogObj = captured.dialog.html;
assert.ok(dialogObj && typeof dialogObj === 'object', 'Dialog object harus tertangkap');
assert.strictEqual(dialogObj._w, 1120, 'Lebar dialog harus 1120 (sudah diperbesar)');
assert.strictEqual(dialogObj._h, 800, 'Tinggi dialog harus 800 (sudah diperbesar)');
assert.strictEqual(dialogObj.getContent(), 'RENDERED');

const payloadBytes = tpl.clientIndexJson.length;
assert.ok(payloadBytes < 3 * 1024 * 1024,
  `Payload index harus < 3MB untuk 60 baris, dapat ${(payloadBytes / 1024).toFixed(0)}KB`);
console.log(`✓ Test 3 Passed: dialog ${dialogObj._w}x${dialogObj._h}, payload index ${(payloadBytes / 1024).toFixed(1)}KB untuk ${clientIndex.rows.length} baris`);

// ---------------------------------------------------------------------------
// Test 4: searchKpmRows() memakai cache (tidak baca sheet lagi)
// ---------------------------------------------------------------------------
const readsBeforeSearch = sheet.state.reads;
const res1 = sandbox.searchKpmRows('bearing 6205', 60);
const readsSearch1 = sheet.state.reads - readsBeforeSearch;

assert.ok(res1.results.length > 0, 'Pencarian harus memberi hasil');
assert.strictEqual(readsSearch1, 0,
  'Setelah openSearchBar() mengisi cache, searchKpmRows harus 0 baca sheet. Dapat ' + readsSearch1);
assert.strictEqual(cache.stats.rejects, 0, 'Tidak boleh ada cache yang ditolak');

const readsBeforeSearch2 = sheet.state.reads;
const res2 = sandbox.searchKpmRows('autosol', 60);
const readsSearch2 = sheet.state.reads - readsBeforeSearch2;
assert.strictEqual(readsSearch2, 0, 'Pencarian kedua juga harus 0 baca sheet');
console.log(`✓ Test 4 Passed: pencarian setelah openSearchBar = ${readsSearch1} & ${readsSearch2} baca sheet (cache dipakai)`);

// ---------------------------------------------------------------------------
// Test 5: hasil server == hasil klien (memakai dialog HTML asli)
// ---------------------------------------------------------------------------
const blocks = [...dialogHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
let clientCode = blocks[0]
  .replace(/<\?!=?\s*initialKeywordJson\s*\?>/g, tpl.initialKeywordJson)
  .replace(/<\?!=?\s*sheetNameJson\s*\?>/g, tpl.sheetNameJson)
  .replace(/<\?!=?\s*keywordRangeJson\s*\?>/g, tpl.keywordRangeJson)
  .replace(/<\?!=?\s*indexVersionJson\s*\?>/g, tpl.indexVersionJson)
  .replace(/<\?!=?\s*clientIndexJson\s*\?>/g, tpl.clientIndexJson);
assert.ok(clientCode.indexOf('<?') === -1, 'Semua tag template harus tergantikan');

function makeEl() {
  return {
    value: '', textContent: '', innerHTML: '', className: '', title: '', style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, querySelectorAll: () => [], scrollIntoView() {}, focus() {}
  };
}
const els = {};
for (const id of ['searchInput', 'clearBtn', 'listWrap', 'statusText', 'countText', 'sourceTag', 'searchBox']) els[id] = makeEl();

const clientSandbox = {
  document: { getElementById: (id) => els[id] || makeEl(), querySelectorAll: () => [] },
  google: { script: { run: { withSuccessHandler() { return this; }, withFailureHandler() { return this; }, searchKpmRows() {}, goToSearchRow() {} }, host: { close() {} } } },
  setTimeout: (fn) => { fn(); return 0; }, clearTimeout: () => {},
  console: { log: () => {}, error: () => {}, warn: () => {} },
  window: { performance: { now: () => Date.now() } }
};
vm.createContext(clientSandbox);
vm.runInContext(clientCode, clientSandbox, { filename: 'dialog#client' });

assert.strictEqual(vm.runInContext('CLIENT_READY', clientSandbox), true,
  'Klien harus siap karena openSearchBar mengirim index');
assert.ok(vm.runInContext('INITIAL_KEYWORD', clientSandbox) === 'bearing 6205',
  'Keyword awal di klien harus dari J4:L5');

const searchInClientIndex = vm.runInContext('searchInClientIndex', clientSandbox);
const QUERIES = ['bearing 6205', 'autosol', 'sutrisno', 'mtr-100', 'antri', '001/ppo/lf/ix/2026'];
for (const q of QUERIES) {
  const s = sandbox.searchKpmRows(q, 60).results;
  const c = searchInClientIndex(q, 60).results;
  assert.strictEqual(c.length, s.length, `Jumlah hasil "${q}" harus sama (server ${s.length} vs klien ${c.length})`);
  // Bandingkan sebagai string: objek dari VM context berbeda realm, sehingga
  // deepStrictEqual gagal pada Array.prototype walau isinya identik.
  assert.strictEqual(c.map(x => x.row).join(','), s.map(x => x.row).join(','),
    `Baris hasil "${q}" harus identik`);
  assert.strictEqual(c.map(x => x.score).join(','), s.map(x => x.score).join(','),
    `Skor "${q}" harus identik`);
  assert.strictEqual(c.map(x => x.title).join('|'), s.map(x => x.title).join('|'),
    `Title "${q}" harus identik`);
}
console.log(`✓ Test 5 Passed: alur penuh -> klien & server identik untuk ${QUERIES.length} kata kunci`);

// ---------------------------------------------------------------------------
// Test 6: pilih hasil -> baris benar-benar terpilih di sheet
// ---------------------------------------------------------------------------
const target = res1.results[0];
sheet.state.activeRange = null;
sheet.state.activated = false;

const goRes = sandbox.goToSearchRow(target.row);
assert.strictEqual(goRes.ok, true);
assert.strictEqual(goRes.row, target.row);
assert.ok(sheet.state.activated, 'Sheet harus diaktifkan agar view scroll');
assert.ok(sheet.state.activeRange, 'Range aktif harus diset');
assert.strictEqual(sheet.state.activeRange.sr || sheet.state.activeRange.startRow, target.row,
  'Baris aktif harus sama dengan baris hasil yang dipilih');
console.log(`✓ Test 6 Passed: pilih hasil -> sheet memilih baris ${target.row} (toast: "${goRes.note}")`);

// ---------------------------------------------------------------------------
// Test 7: goToSearchRow tidak menambah baca sheet (pakai cache)
// ---------------------------------------------------------------------------
const readsBeforeGo = sheet.state.reads;
sandbox.goToSearchRow(target.row);
const readsGo = sheet.state.reads - readsBeforeGo;
assert.strictEqual(readsGo, 0,
  'goToSearchRow harus memakai cache index, bukan baca sheet lagi. Dapat ' + readsGo);
console.log(`✓ Test 7 Passed: goToSearchRow = ${readsGo} baca sheet (label dari cache)`);

// ---------------------------------------------------------------------------
// Test 8: menu & macro terdaftar (agar fitur bisa dipanggil user)
// ---------------------------------------------------------------------------
assert.ok(codeGs.indexOf("'openSearchBar'") !== -1,
  'Code.gs harus mendaftarkan openSearchBar di menu');
assert.ok(/createMenu\([^)]*\)[\s\S]{0,400}'openSearchBar'/.test(codeGs),
  'openSearchBar harus ada di dalam struktur menu');
assert.ok(macrosGs.indexOf('macroOpenSearchBar') !== -1,
  'macros.gs harus menyediakan macroOpenSearchBar');
assert.ok(/function macroOpenSearchBar[\s\S]{0,300}openSearchBar\(\)/.test(macrosGs),
  'macroOpenSearchBar harus memanggil openSearchBar()');
console.log('✓ Test 8 Passed: menu (Code.gs) & macro (macros.gs) terdaftar dengan benar');

// ---------------------------------------------------------------------------
// Test 9: keyword kosong di J4:L5 -> dialog tetap terbuka, tanpa crash
// ---------------------------------------------------------------------------
{
  const s2 = setup();
  // Kosongkan J4
  GRID[3][9] = '';
  const p2 = s2.sandbox.openSearchBar();
  assert.strictEqual(p2.initialKeyword, '', 'Keyword kosong harus terdeteksi kosong');
  assert.strictEqual(p2.foundKeyword, false, 'foundKeyword harus false');
  assert.ok(s2.captured.dialog, 'Dialog harus tetap terbuka meski keyword kosong');
  const ci = JSON.parse(s2.captured.template.clientIndexJson);
  assert.ok(ci && ci.rows.length > 0, 'Index tetap harus dikirim agar user bisa mengetik');
  GRID[3][9] = '  bearing 6205  '; // pulihkan
  console.log('✓ Test 9 Passed: keyword kosong -> dialog tetap jalan, index tetap dikirim');
}

// ---------------------------------------------------------------------------
// Test 10: konsistensi total baca sheet sepanjang SATU sesi penuh
// ---------------------------------------------------------------------------
{
  const s3 = setup();
  s3.sandbox.openSearchBar();          // buka dialog
  for (let i = 0; i < 5; i++) s3.sandbox.searchKpmRows('bearing 620' + i, 60);
  s3.sandbox.goToSearchRow(10);
  const totalReads = s3.sheet.state.reads;
  // 1x keyword J4:L5 + 1x grid index + 1x header labels = maksimal 3
  assert.ok(totalReads <= 3,
    `Satu sesi penuh harus maksimal 3 baca sheet, dapat ${totalReads}`);
  assert.ok(s3.cache.stats.gets > 0, 'Cache harus dibaca');
  console.log(`✓ Test 10 Passed: 1 sesi penuh (open + 5 cari + pilih) = ${totalReads} baca sheet, cache aktif`);
}

// ---------------------------------------------------------------------------
console.log('\n✅ Semua 10 test INTEGRASI ALUR PENUH LULUS.\n');
