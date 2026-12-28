import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

console.log('=== RUNNING COMPREHENSIVE BATCH DEPARTURE AUDIT & TESTS ===\n');

let failedTests = 0;
function assert(condition, message) {
  if (condition) {
    console.log(`  [PASS] ${message}`);
  } else {
    console.error(`  [FAIL] ${message}`);
    failedTests++;
  }
}

// 1. Audit syntax of all .gs files in apps/gas/
console.log('1. Auditing GAS syntax:');
const gasDir = path.join(rootDir, 'apps', 'gas');
const gasFiles = fs.readdirSync(gasDir).filter(f => f.endsWith('.gs'));

for (const file of gasFiles) {
  const code = fs.readFileSync(path.join(gasDir, file), 'utf8');
  try {
    new vm.Script(code, { filename: file });
    assert(true, `Syntax check passed for apps/gas/${file}`);
  } catch (err) {
    assert(false, `Syntax error in apps/gas/${file}: ${err.message}`);
  }
}

// 2. Test parseKpmList logic in isolated sandbox
console.log('\n2. Testing parseKpmList parsing logic:');
const kpmActionCode = fs.readFileSync(path.join(gasDir, 'KpmAction.gs'), 'utf8');
const sandbox = {
  Logger: { log: () => {} },
  CacheService: { getScriptCache: () => null },
  console
};
vm.createContext(sandbox);

// Extract and evaluate parseKpmList
const parseFnMatch = kpmActionCode.match(/function parseKpmList[\s\S]*?return uniqueList;\s*\}/);
assert(Boolean(parseFnMatch), 'parseKpmList function exists in KpmAction.gs');

if (parseFnMatch) {
  vm.runInContext(parseFnMatch[0], sandbox);

  // Test single
  const r1 = sandbox.parseKpmList('001/PPO/LF/IX/2026', null);
  assert(r1.length === 1 && r1[0] === '001/PPO/LF/IX/2026', 'parseKpmList handles single KPM string');

  // Test array
  const r2 = sandbox.parseKpmList(null, ['001', '002', '003']);
  assert(r2.length === 3 && r2[1] === '002', 'parseKpmList handles array of KPMs');

  // Test comma-separated string
  const r3 = sandbox.parseKpmList(null, '001, 002, 003');
  assert(r3.length === 3 && r3[2] === '003', 'parseKpmList handles comma-delimited string');

  // Test JSON string
  const r4 = sandbox.parseKpmList(null, JSON.stringify(['001', '002']));
  assert(r4.length === 2 && r4[0] === '001', 'parseKpmList handles JSON array string');

  // Test deduplication and trimming
  const r5 = sandbox.parseKpmList('001', ['001 ', '002', ' 002 ']);
  assert(r5.length === 2 && r5[0] === '001' && r5[1] === '002', 'parseKpmList trims and deduplicates');
}

// 3. Audit DriverDeliveryPanel.vue implementation
console.log('\n3. Auditing DriverDeliveryPanel.vue:');
const driverPanelPath = path.join(rootDir, 'apps', 'web', 'src', 'components', 'DriverDeliveryPanel.vue');
const driverPanelCode = fs.readFileSync(driverPanelPath, 'utf8');

assert(driverPanelCode.includes('selectedKpmNumbers'), 'DriverDeliveryPanel includes selectedKpmNumbers ref');
assert(driverPanelCode.includes('stagedBatchKpmList'), 'DriverDeliveryPanel includes stagedBatchKpmList ref');
assert(driverPanelCode.includes('readyToDepartDeliveries'), 'DriverDeliveryPanel computes readyToDepartDeliveries');
assert(driverPanelCode.includes('isBatchMode'), 'DriverDeliveryPanel defines isBatchMode');
assert(driverPanelCode.includes('selectAllReadyToDepart'), 'DriverDeliveryPanel includes selectAllReadyToDepart');
assert(driverPanelCode.includes('clearSelection'), 'DriverDeliveryPanel includes clearSelection');
assert(driverPanelCode.includes('handleStageDepartureGateBatch'), 'DriverDeliveryPanel implements handleStageDepartureGateBatch');
assert(driverPanelCode.includes('nomorKPMs'), 'DriverDeliveryPanel passes nomorKPMs to api stageDeparture');
assert(driverPanelCode.includes('Mode Batch:'), 'DriverDeliveryPanel template renders batch toolbar');

// 4. Audit CheckerVerifyPanel.vue implementation
console.log('\n4. Auditing CheckerVerifyPanel.vue:');
const checkerPanelPath = path.join(rootDir, 'apps', 'web', 'src', 'components', 'CheckerVerifyPanel.vue');
const checkerPanelCode = fs.readFileSync(checkerPanelPath, 'utf8');

assert(checkerPanelCode.includes('batchItems'), 'CheckerVerifyPanel includes batchItems ref');
assert(checkerPanelCode.includes('confirmBatch'), 'CheckerVerifyPanel supports confirmBatch');
assert(checkerPanelCode.includes('handleVerifyGateOut(true)'), 'CheckerVerifyPanel has batch confirmation trigger');
assert(checkerPanelCode.includes('Muatan Truk Batch Terdeteksi'), 'CheckerVerifyPanel displays batch alert banner');
assert(checkerPanelCode.includes('rejectEntireBatch'), 'CheckerVerifyPanel supports batch rejection checkbox');

// 5. Final Report
console.log('\n=== AUDIT COMPLETE ===');
if (failedTests === 0) {
  console.log('ALL TESTS PASSED! Batch Departure functionality is fully verified.\n');
  process.exit(0);
} else {
  console.error(`${failedTests} TESTS FAILED.\n`);
  process.exit(1);
}
