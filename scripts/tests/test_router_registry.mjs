#!/usr/bin/env node
/**
 * Test untuk Router.gs setelah refactor ke satu registry action.
 *
 * Refactor mengganti 4 daftar action yang terpisah (MUTATION_ACTIONS,
 * allowedGetActions, WRITE_ACTIONS, allowedPostActions) dengan satu objek
 * API_ACTIONS + dispatcher tunggal. Test ini memastikan perilaku keamanan
 * TIDAK berubah dan tidak ada action yang hilang.
 *
 * Usage: node scripts/tests/test_router_registry.mjs
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const routerCode = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'Router.gs'), 'utf8');
const webCfg = fs.readFileSync(path.join(rootDir, 'apps', 'gas', 'WebConfig.gs'), 'utf8');

// ---------------------------------------------------------------------------
// Daftar lama (dari git sebelum refactor) untuk membandingkan cakupan
// ---------------------------------------------------------------------------
const OLD_MUTATION = ["createKpm", "archiveKpm", "updateStatus", "adminUpdateStatus",
  "editLatestKpmItems", "saveUser", "toggleUserStatus", "stageArrival",
  "confirmArrivalReceipt", "cleanOrphanedAndTestRows", "stageDeparture",
  "confirmDepartureSecurity", "rejectDepartureSecurity", "setupMaterialDb", "setupLogKedatangan"];

const OLD_GET = ["getMasterData", "getDeliveries", "getMonitoring", "login",
  "getUsersList", "getRecipients", "checkArrivalStatus", "checkDepartureStatus",
  "resolveShortLink", "searchMaterials", "getLogKedatangan", "searchLogKedatangan"];

const OLD_POST = ["createKpm", "archiveKpm", "updateStatus", "adminUpdateStatus",
  "editLatestKpmItems", "getMasterData", "getDeliveries", "getMonitoring", "login",
  "getUsersList", "saveUser", "toggleUserStatus", "runSystemDiagnostics", "stageArrival",
  "confirmArrivalReceipt", "getRecipients", "checkArrivalStatus", "resolveShortLink",
  "cleanOrphanedAndTestRows", "stageDeparture", "confirmDepartureSecurity",
  "rejectDepartureSecurity", "checkDepartureStatus", "searchMaterials", "setupMaterialDb",
  "setupLogKedatangan", "getLogKedatangan", "searchLogKedatangan"];

// ---------------------------------------------------------------------------
// Sandbox: hanya registry + helper, dispatcher diuji secara terpisah
// ---------------------------------------------------------------------------
function makeSandbox() {
  const calls = [];
  const sandbox = {
    Logger: { log: () => {} },
    // Stub semua handler agar dispatcher bisa diuji tanpa spreadsheet
    getMasterData: (...a) => { calls.push(['getMasterData', a]); return 'masterData'; },
    getAvailableDeliveries: (...a) => { calls.push(['getAvailableDeliveries', a]); return 'deliveries'; },
    getRecipientsList: (...a) => { calls.push(['getRecipientsList', a]); return ['R']; },
    getUsersList: (...a) => { calls.push(['getUsersList', a]); return ['U']; },
    getLogKedatanganData: (...a) => { calls.push(['getLogKedatanganData', a]); return ['L']; },
    searchMaterialDatabase: (...a) => { calls.push(['searchMaterialDatabase', a]); return ['M']; },
    searchLogKedatanganData: (...a) => { calls.push(['searchLogKedatanganData', a]); return ['S']; },
    resolveShortLink: (...a) => { calls.push(['resolveShortLink', a]); return 'resolved'; },
    loginUser: (...a) => { calls.push(['loginUser', a]); return 'login'; },
    checkArrivalStatus: (...a) => { calls.push(['checkArrivalStatus', a]); return 'arrival'; },
    checkDepartureStatus: (...a) => { calls.push(['checkDepartureStatus', a]); return 'departure'; },
    getKpmMonitoringData: (...a) => { calls.push(['getKpmMonitoringData', a]); return ['K']; },
    runSystemDiagnostics: (...a) => { calls.push(['runSystemDiagnostics', a]); return 'diag'; },
    validateAndCreateKpm: (...a) => { calls.push(['validateAndCreateKpm', a]); return 'created'; },
    archiveKpm: (...a) => { calls.push(['archiveKpm', a]); return 'archived'; },
    validateAndUpdateStatus: (...a) => { calls.push(['validateAndUpdateStatus', a]); return 'updated'; },
    adminUpdateStatus: (...a) => { calls.push(['adminUpdateStatus', a]); return 'adminUpdated'; },
    editLatestKpmItems: (...a) => { calls.push(['editLatestKpmItems', a]); return 'edited'; },
    saveUser: (...a) => { calls.push(['saveUser', a]); return 'saved'; },
    toggleUserStatus: (...a) => { calls.push(['toggleUserStatus', a]); return 'toggled'; },
    stageArrival: (...a) => { calls.push(['stageArrival', a]); return 'arrivalStaged'; },
    confirmArrivalReceipt: (...a) => { calls.push(['confirmArrivalReceipt', a]); return 'receiptConfirmed'; },
    stageDeparture: (...a) => { calls.push(['stageDeparture', a]); return 'departureStaged'; },
    confirmDepartureSecurity: (...a) => { calls.push(['confirmDepartureSecurity', a]); return 'securityConfirmed'; },
    rejectDepartureSecurity: (...a) => { calls.push(['rejectDepartureSecurity', a]); return 'securityRejected'; },
    cleanOrphanedRows: (...a) => { calls.push(['cleanOrphanedRows', a]); return 'cleaned'; },
    setupMaterialDatabaseImportRange: (...a) => { calls.push(['setupMaterialDatabaseImportRange', a]); return 'matSetup'; },
    setupLogKedatanganImportRange: (...a) => { calls.push(['setupLogKedatanganImportRange', a]); return 'logSetup'; },
    KPM_STATUS: { SELESAI: 'Selesai' },
    normalizeKpmStatus: (v) => String(v || '').trim()
  };
  vm.createContext(sandbox);
  vm.runInContext(routerCode, sandbox, { filename: 'Router.gs' });
  return { sandbox, calls };
}

const { sandbox, calls } = makeSandbox();

// ---------------------------------------------------------------------------
// Test 1: semua action lama masih terdaftar (tidak ada yang hilang)
// ---------------------------------------------------------------------------
const allOld = new Set([...OLD_MUTATION, ...OLD_GET, ...OLD_POST]);
const isKnown = vm.runInContext('isKnownAction_', sandbox);

const missing = [];
for (const action of allOld) {
  if (!isKnown(action)) missing.push(action);
}
assert.strictEqual(missing.length, 0,
  `Action yang hilang setelah refactor: ${missing.join(', ')}`);
console.log(`✓ Test 1 Passed: ${allOld.size} action lama semuanya masih terdaftar (tidak ada yang hilang)`);

// ---------------------------------------------------------------------------
// Test 2: mutation actions TIDAK boleh lewat GET (CSRF)
// ---------------------------------------------------------------------------
const isWrite = vm.runInContext('isWriteAction_', sandbox);
const isGet = vm.runInContext('isGetAction_', sandbox);

for (const action of OLD_MUTATION) {
  assert.strictEqual(isWrite(action), true,
    `'${action}' harus terdeteksi sebagai write action`);
  assert.strictEqual(isGet(action), false,
    `'${action}' TIDAK boleh diizinkan via GET (celah CSRF)`);
}
console.log(`✓ Test 2 Passed: ${OLD_MUTATION.length} mutation action tidak bisa dipanggil via GET (CSRF aman)`);

// ---------------------------------------------------------------------------
// Test 3: read actions tidak butuh lock
// ---------------------------------------------------------------------------
for (const action of OLD_GET) {
  assert.strictEqual(isWrite(action), false,
    `'${action}' read-only, TIDAK boleh butuh lock`);
  assert.strictEqual(isGet(action), true,
    `'${action}' harus diizinkan via GET`);
}
console.log(`✓ Test 3 Passed: ${OLD_GET.length} read action tidak memicu lock & tetap bisa GET`);

// ---------------------------------------------------------------------------
// Test 4: action publik (tanpa token) tetap publik
// ---------------------------------------------------------------------------
const isPublic = vm.runInContext('isPublicAction_', sandbox);
const shouldBePublic = ['getRecipients', 'confirmArrivalReceipt', 'checkArrivalStatus',
  'confirmDepartureSecurity', 'checkDepartureStatus', 'rejectDepartureSecurity',
  'resolveShortLink', 'login'];
for (const action of shouldBePublic) {
  assert.strictEqual(isPublic(action), true,
    `'${action}' harus tetap dapat diakses tanpa token (halaman publik/QR)`);
}
console.log(`✓ Test 4 Passed: ${shouldBePublic.length} action publik tetap publik (alur QR/penerima tidak rusak)`);

// ---------------------------------------------------------------------------
// Test 5: action sensitif TIDAK publik
// ---------------------------------------------------------------------------
const mustNotBePublic = ['getUsersList', 'saveUser', 'toggleUserStatus',
  'adminUpdateStatus', 'runSystemDiagnostics', 'cleanOrphanedAndTestRows',
  'setupMaterialDb', 'setupLogKedatangan', 'getMasterData', 'getMonitoring'];
for (const action of mustNotBePublic) {
  assert.strictEqual(isPublic(action), false,
    `'${action}' TIDAK boleh publik (butuh token)`);
}
console.log(`✓ Test 5 Passed: ${mustNotBePublic.length} action sensitif tetap wajib token`);

// ---------------------------------------------------------------------------
// Test 6: dispatcher memanggil handler yang benar untuk SETIAP action
// ---------------------------------------------------------------------------
const dispatch = vm.runInContext('dispatchApiAction_', sandbox);

const EXPECTED_HANDLER = {
  getMasterData: 'getMasterData',
  getDeliveries: 'getAvailableDeliveries',
  getRecipients: 'getRecipientsList',
  getUsersList: 'getUsersList',
  getLogKedatangan: 'getLogKedatanganData',
  searchMaterials: 'searchMaterialDatabase',
  searchLogKedatangan: 'searchLogKedatanganData',
  resolveShortLink: 'resolveShortLink',
  login: 'loginUser',
  checkArrivalStatus: 'checkArrivalStatus',
  checkDepartureStatus: 'checkDepartureStatus',
  getMonitoring: 'getKpmMonitoringData',
  runSystemDiagnostics: 'runSystemDiagnostics',
  createKpm: 'validateAndCreateKpm',
  archiveKpm: 'archiveKpm',
  updateStatus: 'validateAndUpdateStatus',
  adminUpdateStatus: 'adminUpdateStatus',
  editLatestKpmItems: 'editLatestKpmItems',
  saveUser: 'saveUser',
  toggleUserStatus: 'toggleUserStatus',
  stageArrival: 'stageArrival',
  confirmArrivalReceipt: 'confirmArrivalReceipt',
  stageDeparture: 'stageDeparture',
  confirmDepartureSecurity: 'confirmDepartureSecurity',
  rejectDepartureSecurity: 'rejectDepartureSecurity',
  cleanOrphanedAndTestRows: 'cleanOrphanedRows',
  setupMaterialDb: 'setupMaterialDatabaseImportRange',
  setupLogKedatangan: 'setupLogKedatanganImportRange'
};

const handlersCalled = [];
for (const action of Object.keys(EXPECTED_HANDLER)) {
  calls.length = 0;
  dispatch(action, { query: 'x', limit: '5', nomorKPM: '001' }, { isIT: true });
  assert.ok(calls.length === 1, `'${action}' harus memanggil tepat 1 handler, dapat ${calls.length}`);
  handlersCalled.push(calls[0][0]);
  assert.strictEqual(calls[0][0], EXPECTED_HANDLER[action],
    `'${action}' harus memanggil ${EXPECTED_HANDLER[action]}, tapi memanggil ${calls[0][0]}`);
}
console.log(`✓ Test 6 Passed: dispatcher memanggil handler yang benar untuk ${handlersCalled.length} action`);

// ---------------------------------------------------------------------------
// Test 7: action tidak dikenal -> error INVALID_REQUEST (bukan crash)
// ---------------------------------------------------------------------------
assert.throws(() => dispatch('actionNgawur', {}, {}),
  (e) => e.code === 'INVALID_REQUEST',
  'Action tidak dikenal harus melempar INVALID_REQUEST');
assert.throws(() => dispatch('', {}, {}),
  (e) => e.code === 'INVALID_REQUEST',
  'Action kosong harus melempar INVALID_REQUEST');
console.log('✓ Test 7 Passed: action tidak dikenal -> INVALID_REQUEST (tidak crash)');

// ---------------------------------------------------------------------------
// Test 8: isIT diteruskan dengan benar ke handler
// ---------------------------------------------------------------------------
calls.length = 0;
dispatch('getMonitoring', { includeArchived: 'true', bypassCache: 'true' }, { isIT: true });
assert.strictEqual(calls.length, 1);
const gmArgs = calls[0][1];
assert.strictEqual(gmArgs[0], true, 'includeArchived harus diteruskan sebagai true');
assert.strictEqual(gmArgs[1], true, 'bypassCache harus diteruskan sebagai true');
assert.strictEqual(gmArgs[2], true, 'isIT harus diteruskan sebagai true');

calls.length = 0;
dispatch('getMonitoring', {}, { isIT: false });
assert.strictEqual(calls[0][1][2], false, 'isIT=false harus diteruskan');
console.log('✓ Test 8 Passed: parameter getMonitoring (includeArchived/bypassCache/isIT) diteruskan benar');

// ---------------------------------------------------------------------------
// Test 9: tidak ada daftar action duplikat yang tertinggal di source
// ---------------------------------------------------------------------------
const leftoverLists = [];
if (/MUTATION_ACTIONS\s*=/.test(routerCode)) leftoverLists.push('MUTATION_ACTIONS');
if (/WRITE_ACTIONS\s*=/.test(routerCode)) leftoverLists.push('WRITE_ACTIONS');
if (/allowedGetActions\s*=/.test(routerCode)) leftoverLists.push('allowedGetActions');
if (/allowedPostActions\s*=/.test(routerCode)) leftoverLists.push('allowedPostActions');
assert.strictEqual(leftoverLists.length, 0,
  `Daftar action duplikat masih ada: ${leftoverLists.join(', ')}`);
console.log('✓ Test 9 Passed: 4 daftar action duplikat sudah dihapus, tinggal 1 registry');

// ---------------------------------------------------------------------------
// Test 10: jumlah action di registry = jumlah handler di dispatcher
// ---------------------------------------------------------------------------
const registryActions = Object.keys(vm.runInContext('API_ACTIONS', sandbox));
assert.strictEqual(registryActions.length, Object.keys(EXPECTED_HANDLER).length,
  `Registry punya ${registryActions.length} action, dispatcher punya ${Object.keys(EXPECTED_HANDLER).length} handler`);
console.log(`✓ Test 10 Passed: ${registryActions.length} action di registry = ${registryActions.length} handler di dispatcher`);

// ---------------------------------------------------------------------------
console.log('\n✅ Semua 10 test Router Registry LULUS.\n');
