import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

console.log('=== RUNNING COMPREHENSIVE RECIPIENT & COLUMN AA/AB AUDIT ===\n');

let failedTests = 0;
function assert(condition, message) {
  if (condition) {
    console.log(`  [PASS] ${message}`);
  } else {
    console.error(`  [FAIL] ${message}`);
    failedTests++;
  }
}

// 1. Audit Columns in apps/gas/KPMn.gs
const kpmnPath = path.join(rootDir, 'apps', 'gas', 'KPMn.gs');
const kpmnCode = fs.readFileSync(kpmnPath, 'utf8');

assert(kpmnCode.includes('var MONITOR_TOTAL_COLS = 28;'), 'MONITOR_TOTAL_COLS is set to 28 in KPMn.gs');
assert(kpmnCode.includes('var MONITOR_COL_PENERIMA = 27;'), 'MONITOR_COL_PENERIMA is mapped to Column 27 (AA) in KPMn.gs');
assert(kpmnCode.includes('var MONITOR_COL_FOTO_DITERIMA = 28;'), 'MONITOR_COL_FOTO_DITERIMA is mapped to Column 28 (AB) in KPMn.gs');
assert(kpmnCode.includes('MONITOR_COL_FOTO_DITERIMA') && kpmnCode.includes('groupCols = ['), 'groupCols in KPMn.gs includes MONITOR_COL_FOTO_DITERIMA');

// 2. Audit all .gs files for JavaScript syntax validity using Node vm
const gasDir = path.join(rootDir, 'apps', 'gas');
const gasFiles = fs.readdirSync(gasDir).filter(f => f.endsWith('.gs'));

for (const file of gasFiles) {
  const code = fs.readFileSync(path.join(gasDir, file), 'utf8');
  try {
    // Check JS syntax with Script
    new vm.Script(code, { filename: file });
    assert(true, `Syntax check passed for apps/gas/${file}`);
  } catch (err) {
    assert(false, `Syntax error in apps/gas/${file}: ${err.message}`);
  }
}

// 3. Audit WebConfig.gs
const webConfigPath = path.join(rootDir, 'apps', 'gas', 'WebConfig.gs');
const webConfigCode = fs.readFileSync(webConfigPath, 'utf8');
assert(webConfigCode.includes('RECIPIENTS_SHEET_NAME: "Penerima"'), 'RECIPIENTS_SHEET_NAME is defined in WebConfig.gs');
assert(webConfigCode.includes('DEFAULT_RECIPIENTS:'), 'DEFAULT_RECIPIENTS array is defined in WebConfig.gs');

// 4. Audit Router.gs
const routerPath = path.join(rootDir, 'apps', 'gas', 'Router.gs');
const routerCode = fs.readFileSync(routerPath, 'utf8');
assert(routerCode.includes('"stageArrival"'), 'stageArrival is in allowedPostActions');
assert(routerCode.includes('"confirmArrivalReceipt"'), 'confirmArrivalReceipt is in allowedPostActions');
assert(routerCode.includes('"getRecipients"'), 'getRecipients is in allowed actions');

// 5. Audit KpmAction.gs
const kpmActionPath = path.join(rootDir, 'apps', 'gas', 'KpmAction.gs');
const kpmActionCode = fs.readFileSync(kpmActionPath, 'utf8');
assert(kpmActionCode.includes('function stageArrival('), 'stageArrival function implemented in KpmAction.gs');
assert(kpmActionCode.includes('function confirmArrivalReceipt('), 'confirmArrivalReceipt function implemented in KpmAction.gs');
assert(kpmActionCode.includes('MONITOR_COL_PENERIMA - 1'), 'MONITOR_COL_PENERIMA - 1 is written in validateAndUpdateStatus');
assert(kpmActionCode.includes('MONITOR_COL_FOTO_DITERIMA - 1'), 'MONITOR_COL_FOTO_DITERIMA - 1 is written in validateAndUpdateStatus');
assert(kpmActionCode.includes('penerima: namaPenerima'), 'penerima is passed to appendTLogRecord');
assert(kpmActionCode.includes('fotoDiterima: fotoDiterimaLink'), 'fotoDiterima is passed to appendTLogRecord');

// 6. Audit Gps.gs
const gpsPath = path.join(rootDir, 'apps', 'gas', 'Gps.gs');
const gpsCode = fs.readFileSync(gpsPath, 'utf8');
assert(gpsCode.includes('"Penerima"'), 'Penerima is in T.Log headers and setupTrackingHeaders');
assert(gpsCode.includes('"Foto Diterima"'), 'Foto Diterima is in T.Log headers and setupTrackingHeaders');

// 7. Audit KpmMonitor.gs
const kpmMonitorPath = path.join(rootDir, 'apps', 'gas', 'KpmMonitor.gs');
const kpmMonitorCode = fs.readFileSync(kpmMonitorPath, 'utf8');
assert(kpmMonitorCode.includes('buktiDiterima'), 'KpmMonitor.gs extracts and returns buktiDiterima');

// 8. Audit ShortLink.gs
const shortLinkPath = path.join(rootDir, 'apps', 'gas', 'ShortLink.gs');
assert(fs.existsSync(shortLinkPath), 'ShortLink.gs exists');
const shortLinkCode = fs.readFileSync(shortLinkPath, 'utf8');
assert(shortLinkCode.includes('function createShortRecipientLink('), 'createShortRecipientLink implemented in ShortLink.gs');
assert(shortLinkCode.includes('function resolveShortLink('), 'resolveShortLink implemented in ShortLink.gs');
assert(shortLinkCode.includes('SHORTLINKS_SHEET_NAME'), 'SHORTLINKS_SHEET_NAME defined in ShortLink.gs');

// 9. Audit PrintKPM.html
const printKpmPath = path.join(rootDir, 'apps', 'gas', 'PrintKPM.html');
const printKpmCode = fs.readFileSync(printKpmPath, 'utf8');
assert(printKpmCode.includes('sign-qr-wrap'), 'PrintKPM.html includes sign-qr-wrap');
assert(printKpmCode.includes('qrcode-target'), 'PrintKPM.html includes qrcode-target');
assert(printKpmCode.includes('Yang Menerima'), 'PrintKPM.html includes Yang Menerima label');
assert(printKpmCode.includes('securityUrl'), 'PrintKPM.html binds securityUrl');
assert(printKpmCode.includes('98'), 'PrintKPM.html renders 98px QR codes');
assert(printKpmCode.includes('shortRecipientUrl'), 'PrintKPM.html binds shortRecipientUrl');

// 10. Audit Frontend Components
const recipientPanelPath = path.join(rootDir, 'apps', 'web', 'src', 'components', 'RecipientConfirmPanel.vue');
assert(fs.existsSync(recipientPanelPath), 'RecipientConfirmPanel.vue exists');
const recipientPanelCode = fs.readFileSync(recipientPanelPath, 'utf8');
assert(recipientPanelCode.includes('confirmArrivalReceipt'), 'RecipientConfirmPanel calls confirmArrivalReceipt');
assert(recipientPanelCode.includes('getRecipients'), 'RecipientConfirmPanel calls getRecipients');
assert(recipientPanelCode.includes('compressImage'), 'RecipientConfirmPanel imports and uses compressImage');
assert(recipientPanelCode.includes('fotoDiterima: fotoData.value'), 'RecipientConfirmPanel sends fotoDiterima');

const adminPanelPath = path.join(rootDir, 'apps', 'web', 'src', 'components', 'AdminMonitoringPanel.vue');
const adminPanelCode = fs.readFileSync(adminPanelPath, 'utf8');
assert(adminPanelCode.includes('item.buktiDiterima'), 'AdminMonitoringPanel displays item.buktiDiterima');

const driverPanelPath = path.join(rootDir, 'apps', 'web', 'src', 'components', 'DriverDeliveryPanel.vue');
const driverPanelCode = fs.readFileSync(driverPanelPath, 'utf8');
assert(driverPanelCode.includes('handleStageArrivalQr'), 'DriverDeliveryPanel implements handleStageArrivalQr');
assert(driverPanelCode.includes('showQrModal'), 'DriverDeliveryPanel includes showQrModal');
assert(driverPanelCode.includes('startPollingConfirmation'), 'DriverDeliveryPanel includes auto-polling confirmation');

const webRouterPath = path.join(rootDir, 'apps', 'web', 'src', 'router', 'index.js');
const webRouterCode = fs.readFileSync(webRouterPath, 'utf8');
assert(webRouterCode.includes('RecipientConfirmPanel'), 'router/index.js imports RecipientConfirmPanel');
assert(webRouterCode.includes("'/kpm/confirm'"), 'router/index.js registers /kpm/confirm route');
assert(webRouterCode.includes("'/r/:shortId'"), 'router/index.js registers /r/:shortId short route');
assert(webRouterCode.includes("'/s/:shortId'"), 'router/index.js registers /s/:shortId short route');
assert(webRouterCode.includes('shortLinkRecipient'), 'router/index.js defines shortLinkRecipient route');

console.log(`\n=== AUDIT FINISHED: ${failedTests} failed test(s) ===`);
process.exit(failedTests > 0 ? 1 : 0);
