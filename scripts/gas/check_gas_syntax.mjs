#!/usr/bin/env node
/**
 * Pemeriksa sintaks untuk seluruh file Google Apps Script (.gs) dan blok
 * <script> di dalam file .html dialog.
 *
 * Latar belakang: `node --check` menolak ekstensi .gs, dan file .html berisi
 * sintaks template Apps Script (<?= ?>, <?!= ?>, <? ?>) yang bukan JavaScript
 * valid. Tanpa pemeriksaan ini, typo di file GAS baru ketahuan saat deploy.
 *
 * Yang diperiksa:
 *   1. Semua apps/gas/*.gs dapat di-parse sebagai JavaScript.
 *   2. Semua blok <script> di apps/gas/*.html dapat di-parse setelah tag template
 *      Apps Script diganti literal.
 *   3. Tidak ada tag template yang tertinggal (penanda salah tulis).
 *   4. apps/gas/appsscript.json valid JSON.
 *
 * Usage: node scripts/gas/check_gas_syntax.mjs
 * Exit code 0 = semua lolos, 1 = ada kegagalan.
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');
const gasDir = path.join(rootDir, 'apps', 'gas');

let failures = 0;

function fail(msg) {
  failures++;
  console.log('  ✗ ' + msg);
}

// ---------------------------------------------------------------------------
// 1. File .gs
// ---------------------------------------------------------------------------
const gsFiles = fs.readdirSync(gasDir).filter(f => f.endsWith('.gs')).sort();
console.log(`\n[1] Google Apps Script (.gs) — ${gsFiles.length} file`);

for (const file of gsFiles) {
  const full = path.join(gasDir, file);
  try {
    new vm.Script(fs.readFileSync(full, 'utf8'), { filename: file });
  } catch (err) {
    fail(`${file}: ${err.message}`);
  }
}
if (failures === 0) console.log(`  ✓ ${gsFiles.length}/${gsFiles.length} file valid`);

// ---------------------------------------------------------------------------
// 2. Blok <script> di file .html
// ---------------------------------------------------------------------------
const htmlFiles = fs.readdirSync(gasDir).filter(f => f.endsWith('.html')).sort();
console.log(`\n[2] Template HTML (.html) — ${htmlFiles.length} file`);

let htmlFailuresBefore = failures;
let totalBlocks = 0;
let filesWithScript = 0;

for (const file of htmlFiles) {
  const full = path.join(gasDir, file);
  const raw = fs.readFileSync(full, 'utf8');

  // Tag <script> harus seimbang
  const opens = (raw.match(/<script\b/gi) || []).length;
  const closes = (raw.match(/<\/script>/gi) || []).length;
  if (opens !== closes) {
    fail(`${file}: tag <script> tidak seimbang (${opens} buka, ${closes} tutup)`);
  }

  const blocks = [...raw.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
  if (blocks.length > 0) filesWithScript++;

  for (let i = 0; i < blocks.length; i++) {
    totalBlocks++;
    // Ganti SEMUA sintaks template Apps Script dengan literal netral:
    //   <?= expr ?>, <?!= expr ?>, <? ... ?>
    const body = blocks[i].replace(/<\?!?=?[\s\S]*?\?>/g, '0');

    const leftover = body.match(/<\?/);
    if (leftover) {
      fail(`${file} blok #${i}: ada tag template tersisa '<?' (kemungkinan salah tulis)`);
      continue;
    }

    try {
      new vm.Script(body, { filename: `${file}#${i}` });
    } catch (err) {
      fail(`${file} blok #${i}: ${err.message}`);
    }
  }
}

if (failures === htmlFailuresBefore) {
  console.log(`  ✓ ${htmlFiles.length}/${htmlFiles.length} file valid (${filesWithScript} berisi script, ${totalBlocks} blok)`);
}

// ---------------------------------------------------------------------------
// 3. appsscript.json
// ---------------------------------------------------------------------------
console.log('\n[3] Manifest appsscript.json');
const manifestPath = path.join(gasDir, 'appsscript.json');
try {
  const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const required = ['timeZone', 'runtimeVersion'];
  const missing = required.filter(k => !(k in parsed));
  if (missing.length) {
    fail(`appsscript.json: field wajib hilang (${missing.join(', ')})`);
  } else {
    console.log(`  ✓ valid (runtime ${parsed.runtimeVersion}, tz ${parsed.timeZone})`);
  }
} catch (err) {
  fail(`appsscript.json: ${err.message}`);
}

// ---------------------------------------------------------------------------
// 4. Nama file unik (Apps Script menolak dua file dengan nama dasar sama)
// ---------------------------------------------------------------------------
console.log('\n[4] Konflik nama file Apps Script');
const baseNames = {};
for (const file of [...gsFiles, ...htmlFiles]) {
  const base = file.replace(/\.(gs|html)$/i, '').toLowerCase();
  if (!baseNames[base]) baseNames[base] = [];
  baseNames[base].push(file);
}
let conflicts = 0;
for (const base of Object.keys(baseNames)) {
  if (baseNames[base].length > 1) {
    conflicts++;
    fail(`nama dasar '${base}' dipakai ${baseNames[base].length}x: ${baseNames[base].join(', ')}`);
  }
}
if (conflicts === 0) {
  console.log(`  ✓ ${Object.keys(baseNames).length} nama dasar unik (clasp push aman)`);
}

// ---------------------------------------------------------------------------
// Ringkasan
// ---------------------------------------------------------------------------
console.log('\n' + '='.repeat(60));
if (failures === 0) {
  console.log('✅ SEMUA PEMERIKSAAN SINTAKS LULUS');
  console.log('='.repeat(60) + '\n');
  process.exit(0);
} else {
  console.log(`❌ ${failures} KEGAGALAN DITEMUKAN`);
  console.log('='.repeat(60) + '\n');
  process.exit(1);
}
