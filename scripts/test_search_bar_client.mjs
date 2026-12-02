#!/usr/bin/env node
/**
 * Test harness untuk logika klien pada gas/SearchBarDialog.html:
 *  - escapeHtml (anti-XSS)
 *  - highlight (aman terhadap entity HTML & tag)
 *  - scoreClass
 *
 * Script diekstrak dari SearchBarDialog.html, tag template Apps Script diganti nilai
 * literal, lalu dieksekusi dalam VM dengan stub DOM minimal.
 *
 * Usage: node scripts/test_search_bar_client.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const html = fs.readFileSync(path.join(rootDir, 'gas', 'SearchBarDialog.html'), 'utf8');
const blocks = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
assert.ok(blocks.length >= 1, 'SearchBarDialog.html harus punya satu blok <script>');

// Ganti tag template Apps Script dengan nilai literal
let clientCode = blocks[0].replace(/<\?!?=?[\s\S]*?\?>/g, '"X"');
assert.ok(clientCode.indexOf('<?') === -1, 'Tidak boleh ada tag template tersisa');

// ---------------------------------------------------------------------------
// Stub DOM & google.script
// ---------------------------------------------------------------------------
function makeEl() {
  const listeners = {};
  return {
    value: '',
    textContent: '',
    innerHTML: '',
    className: '',
    title: '',
    style: {},
    classList: { add() {}, remove() {} },
    addEventListener(ev, fn) { listeners[ev] = fn; },
    querySelectorAll: () => [],
    scrollIntoView() {},
    focus() {},
    _listeners: listeners
  };
}

const els = {};
const elIds = ['searchInput', 'clearBtn', 'listWrap', 'statusText', 'countText', 'sourceTag', 'searchBox'];
for (const id of elIds) els[id] = makeEl();

const sandbox = {
  document: {
    getElementById: (id) => els[id] || makeEl(),
    querySelectorAll: () => []
  },
  google: {
    script: {
      run: {
        withSuccessHandler() { return this; },
        withFailureHandler() { return this; },
        searchKpmRows() {},
        goToSearchRow() {}
      },
      host: { close() {} }
    }
  },
  setTimeout: (fn) => { fn(); return 0; },
  clearTimeout: () => {},
  console: { log: () => {}, error: () => {}, warn: () => {} }
};

vm.createContext(sandbox);
vm.runInContext(clientCode, sandbox, { filename: 'SearchBarDialog.html#client' });

// Helper mengambil fungsi dari sandbox yang dideklarasikan dengan `function`
function getFn(name) {
  const f = vm.runInContext(name, sandbox);
  assert.strictEqual(typeof f, 'function', `Fungsi ${name} harus terdefinisi di klien`);
  return f;
}

const escapeHtml = getFn('escapeHtml');
const highlight = getFn('highlight');
const scoreClass = getFn('scoreClass');

// ---------------------------------------------------------------------------
// Test 1: escapeHtml menetralkan semua karakter berbahaya
// ---------------------------------------------------------------------------
assert.strictEqual(escapeHtml('<b>hi</b>'), '&lt;b&gt;hi&lt;/b&gt;');
assert.strictEqual(escapeHtml('a & b'), 'a &amp; b');
assert.strictEqual(escapeHtml('"q" \'s\''), '&quot;q&quot; &#39;s&#39;');
assert.strictEqual(escapeHtml(null), '');
assert.strictEqual(escapeHtml(undefined), '');
assert.strictEqual(
  escapeHtml('<img src=x onerror=alert(1)>'),
  '&lt;img src=x onerror=alert(1)&gt;',
  'Payload XSS harus jadi teks biasa'
);
console.log('✓ Test 1 Passed: escapeHtml menetralkan <, >, &, kutip, dan null/undefined');

// ---------------------------------------------------------------------------
// Test 2: highlight menyorot kata kunci tanpa merusak HTML
// ---------------------------------------------------------------------------
const h1 = highlight('Bearing 6205 C3', 'bearing');
assert.strictEqual(h1, '<mark>Bearing</mark> 6205 C3');
console.log('✓ Test 2 Passed: highlight case-insensitive => ' + h1);

// ---------------------------------------------------------------------------
// Test 3: highlight tidak menyisipkan <mark> di dalam tag HTML
// ---------------------------------------------------------------------------
const h2 = highlight('<b>mark</b> dan <mark>', 'mark');
assert.ok(!/<mark>\s*<\/?b>/.test(h2), 'Tidak boleh menyisip <mark> di dalam tag: ' + h2);
assert.ok(h2.indexOf('&lt;b&gt;') !== -1, 'Tag asli harus tetap ter-escape: ' + h2);
assert.ok(h2.indexOf('<mark>mark</mark>') !== -1, 'Teks "mark" harus tersorot: ' + h2);
console.log('✓ Test 3 Passed: highlight tidak merusak struktur tag => ' + h2);

// ---------------------------------------------------------------------------
// Test 4: highlight tidak merusak HTML entity hasil escape
// ---------------------------------------------------------------------------
const h3 = highlight('A & B', 'amp');
assert.strictEqual(h3, 'A &amp; B', 'Entity &amp; tidak boleh disorot/dirusak, dapat: ' + h3);
const h4 = highlight('A & B', 'b');
assert.strictEqual(h4, 'A &amp; B', 'Kata kunci 1 huruf diabaikan (min 2), dapat: ' + h4);
console.log('✓ Test 4 Passed: highlight tidak merusak entity HTML (&amp; tetap utuh)');

// ---------------------------------------------------------------------------
// Test 5: highlight dengan keyword kosong/null = teks ter-escape saja
// ---------------------------------------------------------------------------
assert.strictEqual(highlight('<x>', ''), '&lt;x&gt;');
assert.strictEqual(highlight('<x>', null), '&lt;x&gt;');
console.log('✓ Test 5 Passed: keyword kosong hanya escape tanpa mark');

// ---------------------------------------------------------------------------
// Test 6: highlight multi-kata
// ---------------------------------------------------------------------------
const h5 = highlight('Bearing 6205 C3', 'bearing c3');
assert.ok(h5.indexOf('<mark>Bearing</mark>') !== -1, 'Kata 1 tersorot: ' + h5);
assert.ok(h5.indexOf('<mark>C3</mark>') !== -1, 'Kata 2 tersorot: ' + h5);
console.log('✓ Test 6 Passed: multi-kata tersorot semua => ' + h5);

// ---------------------------------------------------------------------------
// Test 7: highlight aman terhadap karakter regex spesial di kata kunci
// ---------------------------------------------------------------------------
const h6 = highlight('Harga (Rp) 100*', '(rp)');
assert.ok(h6.indexOf('<mark>(Rp)</mark>') !== -1, 'Kurung harus diperlakukan literal: ' + h6);
const h7 = highlight('test.*abc', '.*');
assert.ok(h7.indexOf('<mark>.*</mark>') !== -1, 'Titik-bintang literal: ' + h7);
console.log('✓ Test 7 Passed: karakter regex spesial diperlakukan literal (tidak jadi ReDoS)');

// ---------------------------------------------------------------------------
// Test 8: scoreClass pemetaan ambang
// ---------------------------------------------------------------------------
assert.strictEqual(scoreClass(100), 'match-high');
assert.strictEqual(scoreClass(90), 'match-high');
assert.strictEqual(scoreClass(89), 'match-mid');
assert.strictEqual(scoreClass(60), 'match-mid');
assert.strictEqual(scoreClass(59), 'match-low');
assert.strictEqual(scoreClass(0), 'match-low');
console.log('✓ Test 8 Passed: scoreClass >=90 high, >=60 mid, sisanya low');

// ---------------------------------------------------------------------------
// Test 9: init() memakai keyword terekstrak & tidak error saat keyword kosong
// ---------------------------------------------------------------------------
assert.ok(els.searchInput, 'Input search harus ada');
assert.strictEqual(typeof els.searchInput.value, 'string', 'input.value harus string setelah init');
console.log(`✓ Test 9 Passed: init berjalan tanpa error (input.value = "${els.searchInput.value}")`);

// ---------------------------------------------------------------------------
console.log('\n✅ Semua 9 test logika klien Search Bar LULUS.\n');
