#!/usr/bin/env node
/**
 * Test untuk getWebAppBaseUrl() dan pemakaiannya di short link / QR login.
 *
 * Kenapa ini penting: URL ini tertanam di QR code yang DICETAK FISIK. Kalau
 * resolver salah, setiap KPM yang dicetak menghasilkan QR yang tidak bisa
 * dipindai — dan itu baru ketahuan saat orang di lapangan mencoba scan.
 *
 * Cakupan:
 *   1. Default memakai WEB_CONFIG.DEFAULT_WEB_APP_BASE_URL.
 *   2. Script Property WEB_APP_BASE_URL menang atas default.
 *   3. Trailing slash dinormalisasi (tidak jadi "//kpm/confirm").
 *   4. Property kosong / whitespace diabaikan (jatuh ke default).
 *   5. ShortLink.gs memakai resolver, bukan nilai tetap.
 *   6. Auth.gs membentuk URL QR login dari resolver.
 *   7. setWebAppBaseUrl() menolak URL tidak valid.
 *
 * Usage: node scripts/tests/test_web_base_url.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

function makeSandbox({ props = new Map() } = {}) {
  const sandbox = {
    Logger: { log: () => {} },
    Session: { getScriptTimeZone: () => 'Asia/Jakarta' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => { props.set(k, v); },
        deleteProperty: (k) => { props.delete(k); },
      }),
      getDocumentProperties: () => ({
        getProperty: () => null, setProperty: () => {}, deleteProperty: () => {},
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ toast: () => {} }),
      getUi: () => ({ alert: () => {} }),
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, getAll: () => ({}), put: () => {}, putAll: () => {}, remove: () => {}, removeAll: () => {} }),
    },
    Utilities: { formatDate: () => '04/12/2026 09:00:00' },
    Firebase: { getDatabaseUrl: () => '' },
  };
  vm.createContext(sandbox);

  // WebConfig.gs berisi WEB_CONFIG + getWebAppBaseUrl + setWebAppBaseUrl
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'WebConfig.gs'), 'utf8'), sandbox, { filename: 'WebConfig.gs' });
  return { sandbox, props };
}

let passed = 0;
const ok = (n) => { passed++; console.log('✓ ' + n); };

console.log('\n=== Test Web App Base URL resolver ===\n');

// ---------------------------------------------------------------------------
// Test 1: default tanpa Script Property
// ---------------------------------------------------------------------------
{
  const { sandbox } = makeSandbox();
  const url = sandbox.getWebAppBaseUrl();
  assert.strictEqual(url, 'https://lnfd.vercel.app',
    'Tanpa property, harus pakai default dari WEB_CONFIG');
  assert.ok(!url.endsWith('/'), 'Tidak boleh ada trailing slash');
  ok('Test 1: default memakai WEB_CONFIG.DEFAULT_WEB_APP_BASE_URL');
}

// ---------------------------------------------------------------------------
// Test 2: Script Property menang atas default
// ---------------------------------------------------------------------------
{
  const props = new Map([['WEB_APP_BASE_URL', 'https://kpm.baru.example']]);
  const { sandbox } = makeSandbox({ props });
  assert.strictEqual(sandbox.getWebAppBaseUrl(), 'https://kpm.baru.example',
    'Script Property harus meng-override default');
  ok('Test 2: Script Property WEB_APP_BASE_URL menang atas default');
}

// ---------------------------------------------------------------------------
// Test 3: trailing slash dinormalisasi
// ---------------------------------------------------------------------------
{
  const props = new Map([['WEB_APP_BASE_URL', 'https://kpm.baru.example///']]);
  const { sandbox } = makeSandbox({ props });
  const url = sandbox.getWebAppBaseUrl();
  assert.strictEqual(url, 'https://kpm.baru.example',
    'Semua trailing slash harus dibuang agar penggabungan path aman');
  ok('Test 3: trailing slash dinormalisasi (tidak menghasilkan //kpm)');
}

// ---------------------------------------------------------------------------
// Test 4: property kosong / whitespace diabaikan
// ---------------------------------------------------------------------------
{
  for (const blank of ['', '   ', '\t']) {
    const props = new Map([['WEB_APP_BASE_URL', blank]]);
    const { sandbox } = makeSandbox({ props });
    assert.strictEqual(sandbox.getWebAppBaseUrl(), 'https://lnfd.vercel.app',
      'Property kosong/whitespace harus jatuh ke default, bukan menghasilkan URL rusak');
  }
  ok('Test 4: property kosong atau whitespace diabaikan');
}

// ---------------------------------------------------------------------------
// Test 5: ShortLink.gs memakai resolver, bukan nilai tetap
// ---------------------------------------------------------------------------
{
  const props = new Map([['WEB_APP_BASE_URL', 'https://pindah.example']]);
  const { sandbox } = makeSandbox({ props });

  // ShortLink.gs butuh beberapa stub untuk dimuat
  sandbox.SpreadsheetApp.getActiveSpreadsheet = () => ({
    getSheetByName: () => null,
    insertSheet: () => ({ getRange: () => ({ setValues: () => {}, setFontWeight: () => ({ setBackground: () => {} }) }), setFrozenRows: () => {} }),
    toast: () => {},
  });
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'ShortLink.gs'), 'utf8'), sandbox, { filename: 'ShortLink.gs' });

  // createShortRecipientLink dengan nomor kosong -> base + /kpm/confirm
  const baseUrl = sandbox.createShortRecipientLink('');
  assert.strictEqual(baseUrl, 'https://pindah.example/kpm/confirm',
    'Short link harus mengikuti base URL terkonfigurasi, dapat: ' + baseUrl);

  const baseGate = sandbox.createShortSecurityLink('');
  assert.strictEqual(baseGate, 'https://pindah.example/kpm/gate',
    'Security link harus mengikuti base URL terkonfigurasi, dapat: ' + baseGate);
  ok('Test 5: ShortLink.gs mengikuti base URL terkonfigurasi (bukan hardcoded)');
}

// ---------------------------------------------------------------------------
// Test 6: Auth.gs membentuk URL QR login dari resolver
// ---------------------------------------------------------------------------
{
  const props = new Map([['WEB_APP_BASE_URL', 'https://pindah.example']]);
  const { sandbox } = makeSandbox({ props });
  vm.runInContext(fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'Auth.gs'), 'utf8'), sandbox, { filename: 'Auth.gs' });

  const base = sandbox.getKpmWebBaseUrl_();
  assert.strictEqual(base, 'https://pindah.example/kpm',
    'QR login harus memakai base URL terkonfigurasi, dapat: ' + base);
  ok('Test 6: Auth.gs membentuk URL QR login dari resolver');
}

// ---------------------------------------------------------------------------
// Test 7: setWebAppBaseUrl() memvalidasi input
// ---------------------------------------------------------------------------
{
  const { sandbox, props } = makeSandbox();

  // URL valid -> tersimpan, trailing slash dibuang
  const saved = sandbox.setWebAppBaseUrl('https://baru.example/');
  assert.strictEqual(saved, 'https://baru.example', 'Trailing slash dibuang saat menyimpan');
  assert.strictEqual(props.get('WEB_APP_BASE_URL'), 'https://baru.example', 'Tersimpan ke properties');
  assert.strictEqual(sandbox.getWebAppBaseUrl(), 'https://baru.example', 'Resolver membaca nilai baru');

  // URL tidak valid -> ditolak
  assert.throws(() => sandbox.setWebAppBaseUrl(''), /tidak boleh kosong/i,
    'URL kosong harus ditolak');
  assert.throws(() => sandbox.setWebAppBaseUrl('bukan-url'), /http/i,
    'URL tanpa skema http(s) harus ditolak');
  ok('Test 7: setWebAppBaseUrl() memvalidasi dan menormalisasi input');
}

console.log(`\n=== ${passed} test passed ===\n`);
