// ============================================
// GENERALIZED DUMMY DATA GENERATOR — KPM / LINE FEEDING (DummyData.gs)
// ============================================
// Standalone generator for temporary presentation / Looker Studio data.
//
// DESIGN NOTES
// 1. NOT wired into any onOpen() menu — call it directly from the Apps Script
//    editor, or from another script.
// 2. Generalised: vocabulary (projects, PIC, drivers, workshops, recipients,
//    materials) is HARVESTED from the sheet being written into, so it keeps
//    working after the sheet is duplicated for a presentation copy.
// 3. KPM FORMAT IS RESPECTED EXACTLY:
//      - One "No LF" = ONE DOCUMENT = N CONSECUTIVE ROWS (one row per item),
//        with ITEM running 1..n and every group row sharing the same project,
//        PIC, driver, workshops and status. A flat random fill would corrupt
//        the No LF anchor grouping used by syncDownstreamGroupMetadata().
//      - Fixed 28-column layout (A..AB), data starts at MONITOR_START_ROW.
//      - Status values come from KPM_STATUS at runtime ('Baru Dibuat',
//        'Belum Berangkat', 'Jalan', 'Tiba', 'Selesai'). Note BERANGKAT is the
//        literal 'Jalan'. Never invent status strings.
//      - Photo / GPS columns (X, Y, Z, AB) are never written.
//      - Visual formatting mirrors fixFormat(): Roboto 10, vertical middle,
//        24 centred columns, 4 left-aligned columns (SPEK wraps).
//
// The small pure core (PRNG / pick / blank-row) is intentionally duplicated in
// the STTPP project's DummyData.gs. The two GAS projects are independent
// deployments with different scriptIds, and their row models are different
// (KPM = N consecutive rows; STTPP = one multiline row), so sharing a single
// file would be misleading.
// ============================================

// ---------- PURE CORE (no SpreadsheetApp calls) ----------

/**
 * Mulberry32 — tiny deterministic PRNG so a seed reproduces the same rows.
 * @param {number} seed
 * @return {function(): number} generator returning [0,1)
 */
function dummyMulberry32_(seed) {
  var a = (seed >>> 0) || 1;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Returns a random generator. When seed is omitted/null, uses Math.random.
 */
function dummyRng_(seed) {
  if (seed === null || seed === undefined || seed === "" || isNaN(Number(seed))) {
    return function () { return Math.random(); };
  }
  return dummyMulberry32_(Number(seed));
}

/** Picks a random element from a non-empty array. */
function dummyPick_(rng, arr) {
  if (!arr || arr.length === 0) return null;
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

/** Random integer in [min, max] inclusive. */
function dummyInt_(rng, min, max) {
  var lo = Math.ceil(min);
  var hi = Math.floor(max);
  if (hi < lo) hi = lo;
  return lo + Math.floor(rng() * (hi - lo + 1));
}

/** Builds an all-empty row of the given width. */
function dummyBlankRow_(width) {
  var row = new Array(width);
  for (var i = 0; i < width; i++) row[i] = "";
  return row;
}

// ---------- SHEET READING / VOCABULARY HARVEST ----------

/** Reads the tail of the sheet in one batch call. */
function dummyReadTail_(sheet, startRow, totalCols, maxRows) {
  try {
    var lastRow = sheet.getLastRow ? sheet.getLastRow() : 0;
    if (!lastRow || lastRow < startRow) return [];
    var numRows = lastRow - startRow + 1;
    if (numRows > maxRows) numRows = maxRows;
    var fromRow = lastRow - numRows + 1;
    if (fromRow < startRow) fromRow = startRow;
    return sheet.getRange(fromRow, 1, numRows, totalCols).getValues() || [];
  } catch (e) {
    return [];
  }
}

/** Harvests up to `cap` distinct non-empty values from one column. */
function dummyHarvestColumn_(rows, colIdx, cap) {
  var out = [];
  var seen = {};
  if (!rows || !rows.length || !colIdx || colIdx < 1) return out;
  for (var i = 0; i < rows.length; i++) {
    var raw = rows[i] ? rows[i][colIdx - 1] : "";
    if (raw === null || raw === undefined) continue;
    if (raw instanceof Date) continue;
    var s = String(raw).trim();
    if (!s) continue;
    if (seen[s]) continue;
    seen[s] = true;
    out.push(s);
    if (out.length >= cap) break;
  }
  return out;
}

/** Harvests distinct (kode, spek) pairs from the KPM sheet. */
function dummyHarvestCatalog_(rows, cap) {
  var out = [];
  var seen = {};
  if (!rows || !rows.length) return out;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!r) continue;
    var spek = String(r[MONITOR_COL_SPEK - 1] === null || r[MONITOR_COL_SPEK - 1] === undefined ? "" : r[MONITOR_COL_SPEK - 1]).trim();
    if (!spek) continue;
    var kode = String(r[MONITOR_COL_KODE - 1] === null || r[MONITOR_COL_KODE - 1] === undefined ? "" : r[MONITOR_COL_KODE - 1]).trim();
    var key = kode + "|" + spek;
    if (seen[key]) continue;
    seen[key] = true;
    out.push({ kode: kode, spek: spek });
    if (out.length >= cap) break;
  }
  return out;
}

/** Reads a named sheet's column into a distinct list (for Penerima / Users). */
function dummyHarvestFromSheet_(ss, sheetNames, colIdx, cap) {
  var out = [];
  var seen = {};
  if (!ss || !sheetNames || !sheetNames.length) return out;
  for (var n = 0; n < sheetNames.length; n++) {
    var sh = null;
    try { sh = ss.getSheetByName(sheetNames[n]); } catch (e) { sh = null; }
    if (!sh) continue;
    var lastRow = 0;
    try { lastRow = sh.getLastRow(); } catch (e2) { lastRow = 0; }
    if (!lastRow || lastRow < 2) continue;
    var vals = [];
    try { vals = sh.getRange(2, 1, lastRow - 1, Math.max(colIdx, 1)).getValues(); } catch (e3) { vals = []; }
    for (var i = 0; i < vals.length; i++) {
      var raw = vals[i] ? vals[i][colIdx - 1] : "";
      if (raw === null || raw === undefined) continue;
      if (raw instanceof Date) continue;
      var s = String(raw).trim();
      if (!s) continue;
      if (seen[s]) continue;
      seen[s] = true;
      out.push(s);
      if (out.length >= cap) return out;
    }
  }
  return out;
}

// ---------- FALLBACK VOCABULARY (anonymised) ----------

function dummyKpmFallbackCatalog_() {
  return [
    { kode: "MAT-001", spek: "Terminal Block UK 5N Gray" },
    { kode: "MAT-002", spek: "Miniature Circuit Breaker (MCB) 1P 6A" },
    { kode: "MAT-003", spek: "Kabel NYAF 1x2.5mm Merah 450/750V" },
    { kode: "MAT-004", spek: "Cable Tie 200mm Hitam UV Resistant" },
    { kode: "MAT-005", spek: "Skun Fork non Insulated 1.5mm" },
    { kode: "MAT-006", spek: "Baut M6x20 Hex Stainless Steel SUS304" },
    { kode: "MAT-007", spek: "Cable Gland PG16 IP68 Brass" },
    { kode: "MAT-008", spek: "Lampu Indikator Panel LED 24VDC Hijau" },
    { kode: "MAT-009", spek: "Glass Fuse 5x20mm 2A Fast Acting" },
    { kode: "MAT-010", spek: "Spiral Wrapping Band KS-10 Hitam" },
    { kode: "MAT-011", spek: "Relay 24VDC with Base" },
    { kode: "MAT-012", spek: "Solasi Listrik PVC Tape Hitam" }
  ];
}

/** Returns the canonical status list from KPM_STATUS, with a safe fallback. */
function dummyKpmStatuses_() {
  if (typeof KPM_STATUS !== "undefined" && KPM_STATUS) {
    var list = [];
    var keys = ["BARU_DIBUAT", "BELUM_BERANGKAT", "BERANGKAT", "TIBA", "SELESAI"];
    for (var i = 0; i < keys.length; i++) {
      if (KPM_STATUS[keys[i]]) list.push(KPM_STATUS[keys[i]]);
    }
    if (list.length) return list;
  }
  return ["Baru Dibuat", "Belum Berangkat", "Jalan", "Tiba", "Selesai"];
}

// ---------- CONTEXT ----------

function dummyKpmContext_(sheet, opts) {
  var ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }

  var tail = dummyReadTail_(sheet, MONITOR_START_ROW, MONITOR_TOTAL_COLS, 600);

  var projects = dummyHarvestColumn_(tail, MONITOR_COL_PROYEK, 50);
  var pics = dummyHarvestColumn_(tail, MONITOR_COL_PIC, 50);
  var drivers = dummyHarvestColumn_(tail, MONITOR_COL_DRIVER, 50);
  var wsAwal = dummyHarvestColumn_(tail, MONITOR_COL_WSAWAL, 20);
  var wsTujuan = dummyHarvestColumn_(tail, MONITOR_COL_WSTUJUAN, 20);
  var kets = dummyHarvestColumn_(tail, MONITOR_COL_KET, 50);
  var uoms = dummyHarvestColumn_(tail, MONITOR_COL_UOM, 20);
  var typecars = dummyHarvestColumn_(tail, MONITOR_COL_TYPECAR, 20);
  var batches = dummyHarvestColumn_(tail, MONITOR_COL_BATCH, 20);
  var catalog = dummyHarvestCatalog_(tail, 80);

  var recipients = dummyHarvestFromSheet_(ss, ["Penerima", "Recipients"], 1, 30);
  var users = dummyHarvestFromSheet_(ss, ["Users", "Pengguna", "User"], 1, 30);

  var settings = (typeof getMasterSettings === "function") ? getMasterSettings() : {};

  var lastRow = sheet.getLastRow ? sheet.getLastRow() : 0;
  var startWriteRow = Math.max((lastRow || 0) + 1, MONITOR_START_ROW);

  return {
    sheet: sheet,
    startWriteRow: startWriteRow,
    today: new Date(),
    projects: projects.length ? projects : ["PRJ-A", "PRJ-B", "PRJ-C", "PRJ-D"],
    pics: pics.length ? pics : (users.length ? users : ["PIC-1", "PIC-2", "PIC-3", "PIC-4"]),
    drivers: drivers.length ? drivers : ["DRV-1", "DRV-2", "DRV-3", "DRV-4"],
    wsAwal: wsAwal.length ? wsAwal : ["WS-1"],
    wsTujuan: wsTujuan.length ? wsTujuan : ["WS-2", "WS-3", "WS-4"],
    kets: kets.length ? kets : ["Kebutuhan Wiring", "Material Baru", "Stock Cadangan", "Surplus Proyek"],
    uoms: uoms.length ? uoms : ["Pcs", "Set", "Mtr", "Roll", "Pack", "Box"],
    typecars: typecars.length ? typecars : ["TS-1", "TS-2"],
    batches: batches.length ? batches : ["Batch-1", "Batch-2"],
    recipients: recipients.length ? recipients : ["PIC-1", "PIC-2"],
    catalog: (opts && opts.catalog && opts.catalog.length) ? opts.catalog
      : (catalog.length ? catalog : dummyKpmFallbackCatalog_()),
    statuses: dummyKpmStatuses_(),
    settings: settings || {}
  };
}

// ---------- ROW MODEL (pure) ----------

/**
 * Builds KPM rows. One document = N consecutive rows sharing a single No LF.
 *
 * @param {Object} ctx
 * @param {Object} opts
 * @return {{rows: Array<Array>, firstNoLf: string, lastNoLf: string, docs: number}}
 */
function buildDummyKpmRows_(ctx, opts) {
  var rng = dummyRng_(opts.seed);
  var count = opts.count;
  var allowedItems = opts.itemsPerDoc && opts.itemsPerDoc.length ? opts.itemsPerDoc : [1, 2, 3];
  var withTracking = (opts.withTracking === undefined) ? true : !!opts.withTracking;

  var rows = [];
  var rowNo = 1;

  // Start the No LF sequence from Master Settings.
  var startSeq = parseInt(ctx.settings.startNo, 10) || 1;
  var currentNoLf = (typeof getDefaultNoLf === "function")
    ? getDefaultNoLf(startSeq)
    : "001/PPO/LF/I/" + ctx.today.getFullYear();
  var firstNoLf = currentNoLf;
  var lastNoLf = currentNoLf;

  var statuses = ctx.statuses;

  for (var d = 0; d < count; d++) {
    if (d > 0) {
      currentNoLf = (typeof incrementNoLf === "function")
        ? incrementNoLf(currentNoLf)
        : currentNoLf;
    }
    lastNoLf = currentNoLf;

    var itemCount = dummyPick_(rng, allowedItems);
    if (!itemCount || itemCount < 1) itemCount = 1;

    // Group-level metadata shared by every row of this document.
    var proyek = dummyPick_(rng, ctx.projects);
    var pic = dummyPick_(rng, ctx.pics);
    var wsAwal = dummyPick_(rng, ctx.wsAwal);
    var wsTujuan = dummyPick_(rng, ctx.wsTujuan);
    var typecar = dummyPick_(rng, ctx.typecars);
    var batch = dummyPick_(rng, ctx.batches);
    var driver = dummyPick_(rng, ctx.drivers);
    var status = dummyPick_(rng, statuses);
    var penerima = dummyPick_(rng, ctx.recipients);

    // ~70% get full tracking, ~30% status-only (mirrors real adoption gap).
    var tracked = withTracking && (rng() < 0.7);

    var depHour = dummyInt_(rng, 7, 15);
    var depMin = dummyInt_(rng, 0, 59);
    var durationMin = dummyInt_(rng, 20, 180);
    var depTime = new Date(ctx.today.getTime());
    depTime.setHours(depHour, depMin, 0, 0);
    var arrTime = new Date(depTime.getTime() + durationMin * 60000);

    for (var i = 0; i < itemCount; i++) {
      var row = dummyBlankRow_(MONITOR_TOTAL_COLS);
      var mat = dummyPick_(rng, ctx.catalog) || { kode: "", spek: "Material" };
      var qty = dummyInt_(rng, 1, 60);

      row[MONITOR_COL_NO - 1] = rowNo;
      row[MONITOR_COL_POST_DATE - 1] = ctx.today;
      row[MONITOR_COL_NOLF - 1] = currentNoLf;
      row[MONITOR_COL_ITEM - 1] = i + 1;
      row[MONITOR_COL_KODE - 1] = mat.kode || "";
      row[MONITOR_COL_SPEK - 1] = mat.spek || "";
      row[MONITOR_COL_WBS - 1] = "";
      row[MONITOR_COL_PROYEK - 1] = proyek;
      row[MONITOR_COL_TYPECAR - 1] = typecar;
      row[MONITOR_COL_BATCH - 1] = batch;
      row[MONITOR_COL_QTY - 1] = qty;
      row[MONITOR_COL_QTYDISERAHKAN - 1] = qty;
      row[MONITOR_COL_UOM - 1] = dummyPick_(rng, ctx.uoms);
      row[MONITOR_COL_SN - 1] = "";
      row[MONITOR_COL_PIC - 1] = pic;
      row[MONITOR_COL_KET - 1] = dummyPick_(rng, ctx.kets);
      row[MONITOR_COL_WSAWAL - 1] = wsAwal;
      row[MONITOR_COL_WSTUJUAN - 1] = wsTujuan;

      if (tracked) {
        row[MONITOR_COL_DRIVER - 1] = driver;
        row[MONITOR_COL_WKT_BERANGKAT - 1] = depTime;
        row[MONITOR_COL_WKT_TIBA - 1] = arrTime;
        row[MONITOR_COL_DURASI - 1] = durationMin;
        row[MONITOR_COL_STATUS - 1] = status;
        row[MONITOR_COL_PENERIMA - 1] = penerima;
      } else {
        row[MONITOR_COL_DRIVER - 1] = "";
        row[MONITOR_COL_WKT_BERANGKAT - 1] = "";
        row[MONITOR_COL_WKT_TIBA - 1] = "";
        row[MONITOR_COL_DURASI - 1] = "";
        row[MONITOR_COL_STATUS - 1] = statuses[0];
        row[MONITOR_COL_PENERIMA - 1] = "";
      }

      // Photo / GPS columns are intentionally left empty.
      row[MONITOR_COL_FOTO_BER - 1] = "";
      row[MONITOR_COL_FOTO_TIB - 1] = "";
      row[MONITOR_COL_GPS_TRACK - 1] = "";
      row[MONITOR_COL_FOTO_DITERIMA - 1] = "";

      rows.push(row);
      rowNo++;
    }
  }

  return { rows: rows, firstNoLf: firstNoLf, lastNoLf: lastNoLf, docs: count };
}

// ---------- FORMATTING (mirrors fixFormat) ----------

/**
 * Applies the standard KPM Monitor visual formatting to the data block.
 * Mirrors fixFormat(): Roboto 10, vertical middle, 24 centred columns,
 * 4 left-aligned columns (SPEK additionally wraps), #D1D5DB grid borders.
 */
function applyDummyKpmFormatting_(sheet, numRows) {
  if (!sheet || numRows <= 0) return;
  var fullRange = sheet.getRange(MONITOR_START_ROW, 1, numRows, MONITOR_TOTAL_COLS);

  fullRange.setVerticalAlignment("middle");
  fullRange.setFontFamily("Roboto");
  fullRange.setFontSize(10);
  fullRange.setBackground(null);

  var centerCols = [
    MONITOR_COL_NO, MONITOR_COL_POST_DATE, MONITOR_COL_NOLF, MONITOR_COL_ITEM,
    MONITOR_COL_KODE, MONITOR_COL_TYPECAR, MONITOR_COL_BATCH, MONITOR_COL_QTY,
    MONITOR_COL_QTYDISERAHKAN, MONITOR_COL_UOM, MONITOR_COL_SN, MONITOR_COL_PIC,
    MONITOR_COL_WSAWAL, MONITOR_COL_WSTUJUAN, MONITOR_COL_DRIVER,
    MONITOR_COL_WKT_BERANGKAT, MONITOR_COL_WKT_TIBA, MONITOR_COL_DURASI,
    MONITOR_COL_STATUS, MONITOR_COL_FOTO_BER, MONITOR_COL_FOTO_TIB,
    MONITOR_COL_GPS_TRACK, MONITOR_COL_PENERIMA, MONITOR_COL_FOTO_DITERIMA
  ];
  for (var i = 0; i < centerCols.length; i++) {
    sheet.getRange(MONITOR_START_ROW, centerCols[i], numRows, 1).setHorizontalAlignment("center");
  }

  var leftCols = [MONITOR_COL_SPEK, MONITOR_COL_WBS, MONITOR_COL_PROYEK, MONITOR_COL_KET];
  for (var j = 0; j < leftCols.length; j++) {
    var leftRange = sheet.getRange(MONITOR_START_ROW, leftCols[j], numRows, 1);
    leftRange.setHorizontalAlignment("left");
    if (leftCols[j] === MONITOR_COL_SPEK) leftRange.setWrap(true);
  }

  fullRange.setBorder(true, true, true, true, true, true, "#D1D5DB", SpreadsheetApp.BorderStyle.SOLID);

  try { sheet.getRange(MONITOR_START_ROW, MONITOR_COL_POST_DATE, numRows, 1).setNumberFormat("dd/MM/yyyy"); } catch (e) { }
  try { sheet.getRange(MONITOR_START_ROW, MONITOR_COL_WKT_BERANGKAT, numRows, 1).setNumberFormat("HH:mm"); } catch (e2) { }
  try { sheet.getRange(MONITOR_START_ROW, MONITOR_COL_WKT_TIBA, numRows, 1).setNumberFormat("HH:mm"); } catch (e3) { }
}

// ---------- PUBLIC ENTRYPOINT ----------

/**
 * Generates realistic dummy KPM / Line Feeding rows for presentation screenshots.
 * Call from the Apps Script editor. NOT exposed in any menu.
 *
 * Example:
 *   generateDummyKpmData({ count: 10, seed: 42 });
 *   generateDummyKpmData({ count: 3, dryRun: true, seed: 7 }).previewRows;
 *
 * @param {Object} [opts]
 * @param {number}  [opts.count=5]              Number of No LF documents (1..50).
 * @param {Sheet}   [opts.sheet]                Default getMonitoringSheet().
 * @param {number}  [opts.seed]                 Deterministic seed.
 * @param {boolean} [opts.dryRun=false]         Build rows but write nothing.
 * @param {Array}   [opts.itemsPerDoc=[1,2,3]]  Allowed item counts per document.
 * @param {boolean} [opts.withTracking=true]    Fill driver/times/status.
 * @param {Array}   [opts.catalog]              Override [{kode,spek}].
 * @return {Object} result summary.
 */
function generateDummyKpmData(opts) {
  var o = opts || {};

  var count = parseInt(o.count, 10);
  if (isNaN(count) || count <= 0) count = 5;
  if (count > 50) count = 50;

  var ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }

  var sheet = o.sheet || ((typeof getMonitoringSheet === "function" && ss) ? getMonitoringSheet(ss) : null);
  if (!sheet) {
    return { success: false, error: "Sheet KPM Monitor tidak ditemukan (getMonitoringSheet mengembalikan null)." };
  }

  var ctx = dummyKpmContext_(sheet, o);

  var built;
  try {
    built = buildDummyKpmRows_(ctx, {
      count: count,
      seed: o.seed,
      itemsPerDoc: o.itemsPerDoc,
      withTracking: o.withTracking
    });
  } catch (e) {
    return { success: false, error: "Gagal membangun baris: " + e.message };
  }

  var rows = built.rows;
  if (!rows.length) {
    return { success: false, error: "Tidak ada baris yang dihasilkan." };
  }

  var result = {
    success: true,
    dryRun: !!o.dryRun,
    docsCreated: built.docs,
    rowsAdded: rows.length,
    startRow: ctx.startWriteRow,
    endRow: ctx.startWriteRow + rows.length - 1,
    firstNoLf: built.firstNoLf,
    lastNoLf: built.lastNoLf,
    previewRows: rows.slice(0, 5)
  };

  if (o.dryRun) return result;

  try {
    sheet.getRange(ctx.startWriteRow, 1, rows.length, MONITOR_TOTAL_COLS).setValues(rows);
  } catch (e) {
    return { success: false, error: "Gagal menulis ke sheet: " + e.message };
  }

  try { applyDummyKpmFormatting_(sheet, rows.length); } catch (e2) { }

  // Keep data validation permissive so generated values are never rejected.
  if (typeof relaxSheetDataValidation === "function") {
    try { relaxSheetDataValidation(sheet); } catch (e3) { }
  }

  if (typeof invalidateMonitoringCache === "function") {
    try { invalidateMonitoringCache(); } catch (e4) { }
  }

  try { SpreadsheetApp.flush(); } catch (e5) { }

  return result;
}
