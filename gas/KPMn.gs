// ============================================
// KPM MONITOR 2026 HIGH-PERFORMANCE ENGINE (KPMn.gs)
// ============================================

// KPM Monitor Sheet Config
var MONITOR_SHEET_NAME = "Lf Monitor";
var MONITOR_SHEET_NAME_LOWER = MONITOR_SHEET_NAME.trim().toLowerCase();
var MONITOR_SHEET_ALIASES = ["lf monitor", "kpm monitor 2026", "kpm monitor", "monitor"];

/**
 * Dynamically resolves the active monitoring sheet, supporting "Lf Monitor"
 * and backward-compatible aliases with case-insensitivity.
 */
function getMonitoringSheet(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(MONITOR_SHEET_NAME);
  if (sheet) return sheet;

  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var nameLower = sheets[i].getName().trim().toLowerCase();
    for (var j = 0; j < MONITOR_SHEET_ALIASES.length; j++) {
      if (nameLower === MONITOR_SHEET_ALIASES[j]) {
        return sheets[i];
      }
    }
  }
  for (var k = 0; k < sheets.length; k++) {
    if (sheets[k].getName().toLowerCase().indexOf("monitor") !== -1) {
      return sheets[k];
    }
  }
  return null;
}

var MONITOR_HEADER_ROW = 8;    // header labels are on row 8
var MONITOR_START_ROW = 10;    // data starts at row 10
var MONITOR_TOTAL_COLS = 28;   // Total 28 columns (A to AB)

// Column mapping (1-indexed, A to AB):
var MONITOR_COL_NO = 1;             // Column A: NO (Oto)
var MONITOR_COL_POST_DATE = 2;      // Column B: Post Date (Otomatis)
var MONITOR_COL_NOLF = 3;           // Column C: No LF (Counting Manual/Auto)
var MONITOR_COL_ITEM = 4;           // Column D: Item (1, 2, 3...)
var MONITOR_COL_KODE = 5;           // Column E: Kode Material
var MONITOR_COL_SPEK = 6;           // Column F: Spesifikasi (Semi-Otomatis)
var MONITOR_COL_WBS = 7;            // Column G: WBS
var MONITOR_COL_PROYEK = 8;         // Column H: Proyek
var MONITOR_COL_TYPECAR = 9;        // Column I: Type Car
var MONITOR_COL_BATCH = 10;         // Column J: TS/Batch/Set
var MONITOR_COL_QTY = 11;           // Column K: Qty Diminta
var MONITOR_COL_QTYDISERAHKAN = 12; // Column L: Qty Diserahkan
var MONITOR_COL_UOM = 13;           // Column M: UoM/stn (Optional Auto-fill)
var MONITOR_COL_SN = 14;            // Column N: SN
var MONITOR_COL_PIC = 15;           // Column O: PIC KPM
var MONITOR_COL_KET = 16;           // Column P: Keterangan
var MONITOR_COL_WSAWAL = 17;        // Column Q: Dari/ws awal
var MONITOR_COL_WSTUJUAN = 18;      // Column R: Tujuan/ws tujuan
var MONITOR_COL_DRIVER = 19;        // Column S: Driver / Nama Driver
var MONITOR_COL_WKT_BERANGKAT = 20; // Column T: Waktu Berangkat
var MONITOR_COL_WKT_TIBA = 21;      // Column U: Waktu Tiba
var MONITOR_COL_DURASI = 22;        // Column V: Durasi Perjalanan
var MONITOR_COL_STATUS = 23;        // Column W: Status Tracking
var MONITOR_COL_FOTO_BER = 24;      // Column X: Foto Berangkat (URL Drive)
var MONITOR_COL_FOTO_TIB = 25;      // Column Y: Foto Tiba (URL Drive)
var MONITOR_COL_GPS_TRACK = 26;     // Column Z: GPS Track (Link Google Maps Router / Live Link)
var MONITOR_COL_PENERIMA = 27;      // Column AA: Penerima (Nama Penerima)
var MONITOR_COL_FOTO_DITERIMA = 28; // Column AB: Foto Diterima (URL Drive)

var TLOG_SHEET_NAME = "T.Log";

// ============================================
// FAST IN-MEMORY HELPERS FOR NO LF, ITEM & GROUP
// ============================================

var _cachedScriptTimeZone = null;
function getCachedScriptTimeZone() {
  if (!_cachedScriptTimeZone) {
    _cachedScriptTimeZone = Session.getScriptTimeZone();
  }
  return _cachedScriptTimeZone;
}

var _cachedPrevActiveRow = null;
var _cachedPrevActiveRowKey = null;

/**
 * FAST IN-MEMORY SEARCH: Reads preceding data block in 1 batch call and scans in RAM.
 */
function getPreviousActiveRow(sheet, currentRow) {
  var key = sheet.getName() + "_" + currentRow;
  if (_cachedPrevActiveRowKey === key) return _cachedPrevActiveRow;

  var lookback = Math.min(currentRow - MONITOR_START_ROW, 50);
  if (lookback <= 0) return null;

  var startR = currentRow - lookback;
  var range = sheet.getRange(startR, 1, lookback, MONITOR_TOTAL_COLS);
  var block = range.getValues();
  var formulaBlock = range.getFormulas();
  for (var r = 0; r < block.length; r++) {
    for (var c = 0; c < MONITOR_TOTAL_COLS; c++) {
      if (formulaBlock[r][c]) {
        block[r][c] = formulaBlock[r][c];
      }
    }
  }

  for (var i = block.length - 1; i >= 0; i--) {
    var itemVal = block[i][MONITOR_COL_ITEM - 1];
    var nolfVal = block[i][MONITOR_COL_NOLF - 1];
    var kodeVal = block[i][MONITOR_COL_KODE - 1];
    var spekVal = block[i][MONITOR_COL_SPEK - 1];

    if (itemVal || nolfVal || kodeVal || spekVal) {
      // Find the nearest non-empty No LF in or before this row
      var resolvedNoLf = nolfVal ? nolfVal.toString().trim() : "";
      if (!resolvedNoLf) {
        for (var k = i - 1; k >= 0; k--) {
          var olderNoLf = block[k][MONITOR_COL_NOLF - 1];
          if (olderNoLf && olderNoLf.toString().trim() !== "") {
            resolvedNoLf = olderNoLf.toString().trim();
            break;
          }
        }
      }
      var res = {
        row: startR + i,
        item: parseInt(itemVal, 10) || 1,
        noLf: resolvedNoLf,
        rowData: block[i]
      };
      _cachedPrevActiveRow = res;
      _cachedPrevActiveRowKey = key;
      return res;
    }
  }
  _cachedPrevActiveRow = null;
  _cachedPrevActiveRowKey = key;
  return null;
}

/**
 * Increments the numeric sequence portion inside any No LF string
 * and automatically formats it using the configured Master Template with the current month and year.
 * Example: "100/PPO/LF/VIII/2026" in Sep 2026 -> "101/PPO/LF/IX/2026"
 */
function incrementNoLf(noLfStr) {
  var settings = typeof getMasterSettings === 'function' ? getMasterSettings() : {};
  var date = new Date();
  var year = date.getFullYear();
  var monthIndex = date.getMonth();
  var romanMonths = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
  var monthRoman = romanMonths[monthIndex];
  var monthNum = String(monthIndex + 1).padStart(2, '0');

  if (!noLfStr) return getDefaultNoLf(1);

  var match = noLfStr.match(/(\d+)/);
  var nextNum = 1;
  var padLength = 3;

  if (match) {
    nextNum = parseInt(match[1], 10) + 1;
    padLength = 3;
  } else {
    nextNum = parseInt(settings.startNo, 10) || 1;
  }

  var formattedNo = String(nextNum).padStart(padLength, '0');
  var tpl = settings.template || settings.lampiranTemplate || "{no}/PPO/LF/{month}/{year}";

  return tpl
    .replace(/\{no\}/g, formattedNo)
    .replace(/\{year\}/g, year)
    .replace(/\{month\}/g, monthRoman)
    .replace(/\{monthNum\}/g, monthNum);
}

/**
 * Formats a default No LF string based on Master Settings or default template.
 * Starts from "001" by default with active real-time month (Roman) and year.
 */
function getDefaultNoLf(startSeq) {
  var settings = typeof getMasterSettings === 'function' ? getMasterSettings() : {};
  var date = new Date();
  var year = date.getFullYear();
  var monthIndex = date.getMonth();
  var romanMonths = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
  var monthRoman = romanMonths[monthIndex];
  var monthNum = String(monthIndex + 1).padStart(2, '0');

  var seq = (startSeq !== undefined && startSeq !== null && Number(startSeq) > 0) ? startSeq : (parseInt(settings.startNo, 10) || 1);
  var formattedNo = String(seq).padStart(3, '0');

  var tpl = settings.template || settings.lampiranTemplate || "{no}/PPO/LF/{month}/{year}";
  return tpl
    .replace(/\{no\}/g, formattedNo)
    .replace(/\{year\}/g, year)
    .replace(/\{month\}/g, monthRoman)
    .replace(/\{monthNum\}/g, monthNum);
}

/**
 * FAST BATCH GROUP SYNC: Updates downstream rows in 1 single setValues call.
 */
function syncDownstreamGroupMetadata(sheet, row, col, newValue, currentNoLf) {
  var maxLookahead = 25;
  var maxRow = sheet.getLastRow();
  var count = Math.min(maxRow - row, maxLookahead);
  if (count <= 0) return;

  var noLfVal = (currentNoLf !== undefined && currentNoLf !== null && currentNoLf !== "")
    ? currentNoLf
    : sheet.getRange(row, MONITOR_COL_NOLF).getValue();
  if (!noLfVal) return;
  var targetNoLf = noLfVal.toString().trim();

  // Read downstream slice in 1 single batch call
  var minCol = Math.min(MONITOR_COL_NOLF, col);
  var maxCol = Math.max(MONITOR_COL_NOLF, col);
  var numColsToRead = maxCol - minCol + 1;
  var sliceRange = sheet.getRange(row + 1, minCol, count, numColsToRead);
  var dataBlock = sliceRange.getValues();
  var formulaBlock = sliceRange.getFormulas();
  var nolfOffset = MONITOR_COL_NOLF - minCol;
  var targetOffset = col - minCol;
  var targetColVals = new Array(count);
  var hasChanges = false;

  var scannedCount = 0;
  for (var i = 0; i < count; i++) {
    var rNoLf = dataBlock[i][nolfOffset] ? dataBlock[i][nolfOffset].toString().trim() : "";
    var existingTargetVal = formulaBlock[i][targetOffset] || dataBlock[i][targetOffset];
    targetColVals[i] = [existingTargetVal];
    scannedCount++;
    if (rNoLf === targetNoLf) {
      targetColVals[i][0] = newValue;
      hasChanges = true;
    } else if (rNoLf !== "") {
      break; // Stop when next group begins
    }
  }

  if (hasChanges) {
    sheet.getRange(row + 1, col, scannedCount, 1).setValues(targetColVals.slice(0, scannedCount));
    if (typeof invalidateMonitoringCache === "function") {
      invalidateMonitoringCache();
    }
  }
}

// In-memory helper functions for onEdit
function ensureItemAndNoLfInMemory(sheet, row, rowData) {
  var itemRaw = rowData[MONITOR_COL_ITEM - 1];
  var numMatch = itemRaw ? String(itemRaw).match(/\d+/) : null;
  var currentItem = numMatch ? parseInt(numMatch[0], 10) : 0;
  var currentNoLf = rowData[MONITOR_COL_NOLF - 1];

  if (!currentItem) {
    var prev = getPreviousActiveRow(sheet, row);
    if (prev) {
      rowData[MONITOR_COL_ITEM - 1] = prev.item + 1;
      // Item > 1: Must reuse the group's No LF, never continue to next iteration!
      rowData[MONITOR_COL_NOLF - 1] = prev.noLf || "";
    } else {
      rowData[MONITOR_COL_ITEM - 1] = 1;
      if (!currentNoLf) rowData[MONITOR_COL_NOLF - 1] = getDefaultNoLf(1);
    }
  } else if (currentItem === 1) {
    // Starts from 1 in Item: advances to the next No LF iteration if not already set
    if (!currentNoLf) {
      var prev = getPreviousActiveRow(sheet, row);
      rowData[MONITOR_COL_NOLF - 1] = (prev && prev.noLf) ? incrementNoLf(prev.noLf) : getDefaultNoLf(1);
    }
  } else {
    // currentItem > 1:
    // If Item does not start from 1, it will NOT continue to the next No LF iteration!
    // It strictly stays with the existing KPM group's No LF.
    var prev = getPreviousActiveRow(sheet, row);
    if (prev && prev.noLf) {
      rowData[MONITOR_COL_NOLF - 1] = prev.noLf;
    }
  }
}

function inheritGroupMetadataInMemory(sheet, row, rowData) {
  var itemVal = parseInt(rowData[MONITOR_COL_ITEM - 1], 10);
  var currentNoLf = rowData[MONITOR_COL_NOLF - 1];

  if (itemVal > 1 && currentNoLf) {
    var prev = getPreviousActiveRow(sheet, row);
    if (prev && prev.noLf === currentNoLf.toString().trim()) {
      var prevRowData = prev.rowData || sheet.getRange(prev.row, 1, 1, MONITOR_TOTAL_COLS).getValues()[0];
      var groupCols = [
        MONITOR_COL_WSAWAL, MONITOR_COL_WSTUJUAN, MONITOR_COL_PROYEK,
        MONITOR_COL_WBS, MONITOR_COL_PIC, MONITOR_COL_TYPECAR,
        MONITOR_COL_DRIVER, MONITOR_COL_STATUS, MONITOR_COL_WKT_BERANGKAT, MONITOR_COL_WKT_TIBA,
        MONITOR_COL_DURASI, MONITOR_COL_FOTO_BER, MONITOR_COL_FOTO_TIB, MONITOR_COL_GPS_TRACK,
        MONITOR_COL_PENERIMA, MONITOR_COL_FOTO_DITERIMA
      ];
      for (var i = 0; i < groupCols.length; i++) {
        var cIdx = groupCols[i] - 1;
        if (prevRowData[cIdx] && (!rowData[cIdx] || rowData[cIdx].toString().trim() === "")) {
          rowData[cIdx] = prevRowData[cIdx];
        }
      }
    }
  }
}

function clearRowDataInMemory(rowData) {
  for (var c = 0; c < rowData.length; c++) {
    rowData[c] = "";
  }
}

// ============================================
// HIGH-SPEED BATCH ON EDIT TRIGGER
// ============================================
function onEdit(e) {
  if (typeof verifyAppSignature !== 'function' || !verifyAppSignature()) return;
  if (!e || !e.range) return;

  var sheet = e.range.getSheet();
  var sheetName = sheet.getName().trim().toLowerCase();

  // Setiap tulisan ke sheet monitor membuat index pencarian basi (isi sel bisa
  // berubah tanpa mengubah jumlah baris). Naikkan generasi cache di sini —
  // satu titik, mencakup edit sel tunggal maupun bulk.
  if (typeof clearSearchBarCacheForSheet_ === 'function') {
    try { clearSearchBarCacheForSheet_(sheet); } catch (sbErr) { }
  }

  // Handle automatic QR code generation on Users / Pengguna sheet
  if (sheetName === "users" || sheetName === "pengguna" || sheetName === "user") {
    if (typeof ensureUserQrCodes === 'function') {
      ensureUserQrCodes(sheet);
    }
    return;
  }

  if (sheetName !== MONITOR_SHEET_NAME_LOWER && MONITOR_SHEET_ALIASES.indexOf(sheetName) === -1) return;

  var startRow = e.range.getRow();
  var numRows = e.range.getNumRows();
  var startCol = e.range.getColumn();
  var numCols = e.range.getNumColumns();

  // If the edited range is completely above the data start row, skip
  if (startRow + numRows - 1 < MONITOR_START_ROW) return;

  var effectiveStartRow = Math.max(startRow, MONITOR_START_ROW);
  var effectiveRowCount = (startRow + numRows) - effectiveStartRow;
  if (effectiveRowCount <= 0) return;

  // -------------------------------------------------------------
  // MULTI-ROW BULK DELETE / EDIT HANDLER
  // -------------------------------------------------------------
  if (effectiveRowCount > 1) {
    var range = sheet.getRange(effectiveStartRow, 1, effectiveRowCount, MONITOR_TOTAL_COLS);
    var allRows = range.getValues();
    var allFormulas = range.getFormulas();
    var hasModifications = false;

    for (var i = 0; i < effectiveRowCount; i++) {
      var rowData = allRows[i];
      for (var fc = 0; fc < MONITOR_TOTAL_COLS; fc++) {
        if (allFormulas[i][fc]) {
          rowData[fc] = allFormulas[i][fc];
        }
      }
      var kode = rowData[MONITOR_COL_KODE - 1] ? rowData[MONITOR_COL_KODE - 1].toString().trim() : "";
      var spek = rowData[MONITOR_COL_SPEK - 1] ? rowData[MONITOR_COL_SPEK - 1].toString().trim() : "";

      // If no material on this row, wipe all metadata cleanly
      if (kode === "" && spek === "") {
        clearRowDataInMemory(rowData);
        hasModifications = true;
      }
    }

    if (hasModifications) {
      range.setValues(allRows);
    }
    if (typeof invalidateMonitoringCache === "function") {
      invalidateMonitoringCache();
    }
    return;
  }

  // -------------------------------------------------------------
  // SINGLE ROW FAST IN-MEMORY HANDLER
  // -------------------------------------------------------------
  var row = effectiveStartRow;
  var col = startCol;
  var cellVal = (e.value !== undefined) ? e.value : e.range.getValue();
  var cellStr = (cellVal !== null && cellVal !== undefined) ? cellVal.toString().trim() : "";

  var rowRange = sheet.getRange(row, 1, 1, MONITOR_TOTAL_COLS);
  var rowData = rowRange.getValues()[0];
  var rowFormulas = rowRange.getFormulas()[0];
  for (var fc = 0; fc < MONITOR_TOTAL_COLS; fc++) {
    if (rowFormulas[fc]) {
      rowData[fc] = rowFormulas[fc];
    }
  }
  var modified = false;

  var autoNoValue = row - MONITOR_START_ROW + 1; // Row 10 = 1, Row 11 = 2, etc.
  var nowFormatted = Utilities.formatDate(new Date(), getCachedScriptTimeZone(), "dd/MM/yyyy HH:mm:ss");

  // Current values on this row
  var currentKode = rowData[MONITOR_COL_KODE - 1] ? rowData[MONITOR_COL_KODE - 1].toString().trim() : "";
  var currentSpek = rowData[MONITOR_COL_SPEK - 1] ? rowData[MONITOR_COL_SPEK - 1].toString().trim() : "";

  // -------------------------------------------------------------
  // INSTANT DELETION / CLEAR HANDLERS
  // -------------------------------------------------------------
  if (cellStr === "") {
    if (col === MONITOR_COL_ITEM || col === MONITOR_COL_KODE || col === MONITOR_COL_NOLF) {
      clearRowDataInMemory(rowData);
      rowRange.setValues([rowData]);
      if (typeof invalidateMonitoringCache === "function") invalidateMonitoringCache();
      return;
    }
    if (col === MONITOR_COL_SPEK && currentKode === "") {
      clearRowDataInMemory(rowData);
      rowRange.setValues([rowData]);
      if (typeof invalidateMonitoringCache === "function") invalidateMonitoringCache();
      return;
    }
  }

  // Case A: Editing "Item" (Column 4 / Col D)
  if (col === MONITOR_COL_ITEM) {
    var numMatch = cellStr ? cellStr.match(/\d+/) : null;
    var itemVal = numMatch ? parseInt(numMatch[0], 10) : NaN;
    if (!isNaN(itemVal)) {
      if (itemVal === 1) {
        // Starts from 1 in Item: advances to the next No LF iteration
        var prev = getPreviousActiveRow(sheet, row);
        rowData[MONITOR_COL_NOLF - 1] = (prev && prev.noLf) ? incrementNoLf(prev.noLf) : getDefaultNoLf(1);
      } else {
        // Does NOT start from 1 in Item: will NOT continue to the next No LF iteration!
        // Reuses the preceding row's No LF to remain in the same KPM group
        var prev = getPreviousActiveRow(sheet, row);
        if (prev && prev.noLf) {
          rowData[MONITOR_COL_NOLF - 1] = prev.noLf;
        } else {
          rowData[MONITOR_COL_NOLF - 1] = "";
        }
      }
      inheritGroupMetadataInMemory(sheet, row, rowData);

      if (!rowData[MONITOR_COL_NO - 1]) {
        rowData[MONITOR_COL_NO - 1] = autoNoValue;
      }
      if (!rowData[MONITOR_COL_POST_DATE - 1]) {
        rowData[MONITOR_COL_POST_DATE - 1] = nowFormatted;
      }
      modified = true;
    }
  }

  // Case B: Editing "No LF" (Column 3 / Col C) directly
  if (col === MONITOR_COL_NOLF && cellStr !== "") {
    if (!rowData[MONITOR_COL_ITEM - 1]) {
      rowData[MONITOR_COL_ITEM - 1] = 1;
    }
    if (!rowData[MONITOR_COL_NO - 1]) {
      rowData[MONITOR_COL_NO - 1] = autoNoValue;
    }
    if (!rowData[MONITOR_COL_POST_DATE - 1]) {
      rowData[MONITOR_COL_POST_DATE - 1] = nowFormatted;
    }
    if (e && e.oldValue && String(e.oldValue).trim() !== "" && String(e.oldValue).trim() !== cellStr) {
      syncDownstreamGroupMetadata(sheet, row, MONITOR_COL_NOLF, cellStr, String(e.oldValue).trim());
    }
    modified = true;
  }

  // Case C: Editing Group Metadata fields
  if (col === MONITOR_COL_WSAWAL || col === MONITOR_COL_WSTUJUAN ||
    col === MONITOR_COL_PROYEK || col === MONITOR_COL_WBS ||
    col === MONITOR_COL_PIC || col === MONITOR_COL_TYPECAR ||
    col === MONITOR_COL_DRIVER || col === MONITOR_COL_STATUS ||
    col === MONITOR_COL_WKT_BERANGKAT || col === MONITOR_COL_WKT_TIBA ||
    col === MONITOR_COL_DURASI || col === MONITOR_COL_FOTO_BER ||
    col === MONITOR_COL_FOTO_TIB || col === MONITOR_COL_GPS_TRACK ||
    col === MONITOR_COL_PENERIMA || col === MONITOR_COL_FOTO_DITERIMA) {
    var syncVal = rowFormulas[col - 1] || cellVal;
    syncDownstreamGroupMetadata(sheet, row, col, syncVal, rowData[MONITOR_COL_NOLF - 1]);
  }

  // Case D: Editing "Kode Material" (Column 5 / Col E)
  if (col === MONITOR_COL_KODE) {
    var mat = getMaterialByKode(cellStr);
    if (mat) {
      rowData[MONITOR_COL_SPEK - 1] = mat.nama;
      if (mat.satuan) rowData[MONITOR_COL_UOM - 1] = mat.satuan;
    }

    ensureItemAndNoLfInMemory(sheet, row, rowData);
    inheritGroupMetadataInMemory(sheet, row, rowData);

    if (!rowData[MONITOR_COL_NO - 1]) {
      rowData[MONITOR_COL_NO - 1] = autoNoValue;
    }
    if (!rowData[MONITOR_COL_POST_DATE - 1]) {
      rowData[MONITOR_COL_POST_DATE - 1] = nowFormatted;
    }
    modified = true;
  }

  // Case E: Editing "Spesifikasi" (Column 6 / Col F) directly
  if (col === MONITOR_COL_SPEK) {
    if (cellStr !== "") {
      ensureItemAndNoLfInMemory(sheet, row, rowData);
      inheritGroupMetadataInMemory(sheet, row, rowData);

      if (!rowData[MONITOR_COL_NO - 1]) {
        rowData[MONITOR_COL_NO - 1] = autoNoValue;
      }
      if (!rowData[MONITOR_COL_POST_DATE - 1]) {
        rowData[MONITOR_COL_POST_DATE - 1] = nowFormatted;
      }
      modified = true;
    }
  }

  // Guard: If both Kode and Spek are empty AND Item is empty, wipe row completely
  var finalKode = rowData[MONITOR_COL_KODE - 1] ? rowData[MONITOR_COL_KODE - 1].toString().trim() : "";
  var finalSpek = rowData[MONITOR_COL_SPEK - 1] ? rowData[MONITOR_COL_SPEK - 1].toString().trim() : "";
  var finalItem = rowData[MONITOR_COL_ITEM - 1] ? rowData[MONITOR_COL_ITEM - 1].toString().trim() : "";

  if (finalKode === "" && finalSpek === "" && finalItem === "") {
    clearRowDataInMemory(rowData);
    modified = true;
  }

  // 1 BATCH WRITE: Write all modified columns in 1 single network call
  if (modified) {
    rowRange.setValues([rowData]);
  }
  if (typeof invalidateMonitoringCache === "function") {
    invalidateMonitoringCache();
  }
}

/**
 * Sweeps the entire "KPM Monitor 2026" sheet and purges any orphaned rows
 * and ALL test data records (Test0, Test1, IT, ST, and TEST-prefix documents).
 * Also cleanses the Penerima and Users sheets of any test residues.
 */
function cleanOrphanedRows() {
  if (typeof verifyAppSignature !== 'function' || !verifyAppSignature()) return;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = getMonitoringSheet(ss);
  if (!sheet) return;

  var lastRow = sheet.getLastRow();
  if (lastRow < MONITOR_START_ROW) return;

  var numRows = lastRow - MONITOR_START_ROW + 1;
  var range = sheet.getRange(MONITOR_START_ROW, 1, numRows, MONITOR_TOTAL_COLS);
  var allRows = range.getValues();
  var allFormulas = range.getFormulas();

  for (var fr = 0; fr < allRows.length; fr++) {
    for (var fc = 0; fc < MONITOR_TOTAL_COLS; fc++) {
      if (allFormulas[fr][fc]) {
        allRows[fr][fc] = allFormulas[fr][fc];
      }
    }
  }

  var cleanedCount = 0;
  var testCount = 0;

  var retainedRows = [];
  var activeGroupNoLf = "";
  var activeGroupIsTest = false;

  for (var i = 0; i < allRows.length; i++) {
    var rowData = allRows[i];
    var noLf = rowData[MONITOR_COL_NOLF - 1] ? rowData[MONITOR_COL_NOLF - 1].toString().trim() : "";
    var kode = rowData[MONITOR_COL_KODE - 1] ? rowData[MONITOR_COL_KODE - 1].toString().trim() : "";
    var spek = rowData[MONITOR_COL_SPEK - 1] ? rowData[MONITOR_COL_SPEK - 1].toString().trim() : "";
    var item = rowData[MONITOR_COL_ITEM - 1] ? rowData[MONITOR_COL_ITEM - 1].toString().trim() : "";
    var pic = rowData[MONITOR_COL_PIC - 1] ? rowData[MONITOR_COL_PIC - 1].toString().trim() : "";
    var wsAwal = rowData[MONITOR_COL_WSAWAL - 1] ? rowData[MONITOR_COL_WSAWAL - 1].toString().trim() : "";
    var wsTujuan = rowData[MONITOR_COL_WSTUJUAN - 1] ? rowData[MONITOR_COL_WSTUJUAN - 1].toString().trim() : "";
    var driver = rowData[MONITOR_COL_DRIVER - 1] ? rowData[MONITOR_COL_DRIVER - 1].toString().trim() : "";
    var penerima = rowData[MONITOR_COL_PENERIMA - 1] ? rowData[MONITOR_COL_PENERIMA - 1].toString().trim() : "";

    var rowIsTest = (typeof isTestRecord === 'function')
      ? isTestRecord(noLf, wsAwal, wsTujuan, pic, driver, penerima)
      : (noLf.toUpperCase().indexOf("TEST") !== -1 || wsAwal === "Test0" || wsAwal === "Test1" || wsTujuan === "Test0" || wsTujuan === "Test1" || pic.toUpperCase() === "IT" || pic.toUpperCase() === "ST" || driver.toUpperCase() === "IT" || driver.toUpperCase() === "ST" || penerima.toUpperCase() === "IT" || penerima.toUpperCase() === "ST");

    if (noLf) {
      if (noLf !== activeGroupNoLf) {
        activeGroupNoLf = noLf;
        activeGroupIsTest = rowIsTest;
      } else if (rowIsTest) {
        activeGroupIsTest = true;
      }
    }

    // 1. Check if row or its parent KPM group is testing data
    var isTest = rowIsTest || ((kode !== "" || spek !== "") && activeGroupIsTest);

    if (isTest) {
      testCount++;
      continue; // Discard test row
    }

    // 2. Check if row is orphaned / empty
    if (kode === "" && spek === "") {
      var hasLingering = false;
      for (var c = 0; c < rowData.length; c++) {
        if (rowData[c] !== "") {
          hasLingering = true;
          break;
        }
      }
      if (hasLingering) {
        cleanedCount++;
        continue; // Discard orphaned row
      }
      // Completely blank row is also discarded to compact sheet
      continue;
    }

    retainedRows.push(rowData);
  }

  // Re-sequence Column A (MONITOR_COL_NO) and compact sheet if any row was removed or re-numbered
  var needsMonitorWrite = (retainedRows.length < allRows.length);
  for (var r = 0; r < retainedRows.length; r++) {
    if (retainedRows[r][MONITOR_COL_NO - 1] !== (r + 1)) {
      retainedRows[r][MONITOR_COL_NO - 1] = r + 1;
      needsMonitorWrite = true;
    }
  }

  if (needsMonitorWrite) {
    var writeBack = [];
    for (var r = 0; r < retainedRows.length; r++) {
      writeBack.push(retainedRows[r]);
    }
    var blankCount = allRows.length - retainedRows.length;
    for (var b = 0; b < blankCount; b++) {
      var emptyRow = new Array(MONITOR_TOTAL_COLS);
      for (var col = 0; col < MONITOR_TOTAL_COLS; col++) emptyRow[col] = "";
      writeBack.push(emptyRow);
    }
    range.setValues(writeBack);
  }

  // 3. Purge test residues from Penerima sheet
  try {
    var recSheetName = (typeof WEB_CONFIG !== 'undefined' && WEB_CONFIG.RECIPIENTS_SHEET_NAME) ? WEB_CONFIG.RECIPIENTS_SHEET_NAME : "Penerima";
    var recSheet = ss.getSheetByName(recSheetName);
    if (recSheet && recSheet.getLastRow() >= 2) {
      var recRange = recSheet.getRange(2, 1, recSheet.getLastRow() - 1, 1);
      var recVals = recRange.getValues();
      var cleanRecs = [];
      for (var rx = 0; rx < recVals.length; rx++) {
        var rName = String(recVals[rx][0] || "").trim();
        var rUp = rName.toUpperCase();
        if (rName && rUp !== "IT" && rUp !== "ST" && rUp !== "TEST0" && rUp !== "TEST1") {
          cleanRecs.push([rName]);
        }
      }
      if (cleanRecs.length < recVals.length) {
        var recWrite = [];
        for (var cr = 0; cr < cleanRecs.length; cr++) recWrite.push(cleanRecs[cr]);
        while (recWrite.length < recVals.length) recWrite.push([""]);
        recRange.setValues(recWrite);
      }
    }
  } catch (eRec) {
    Logger.log("Recipients test purge notice: " + eRec.message);
  }

  // 4. Purge test residues from Users sheet while preserving Col 10 =IMAGE(...) formulas
  try {
    var usrSheetName = (typeof USERS_SHEET_NAME !== 'undefined') ? USERS_SHEET_NAME : "Users";
    var usrSheet = ss.getSheetByName(usrSheetName);
    if (usrSheet && usrSheet.getLastRow() >= 2) {
      var uCols = usrSheet.getLastColumn();
      var uRange = usrSheet.getRange(2, 1, usrSheet.getLastRow() - 1, uCols);
      var uVals = uRange.getValues();
      var uFormulas = uRange.getFormulas();
      var cleanUsers = [];
      for (var ux = 0; ux < uVals.length; ux++) {
        for (var ufc = 0; ufc < uCols; ufc++) {
          if (uFormulas[ux][ufc]) {
            uVals[ux][ufc] = uFormulas[ux][ufc];
          }
        }
        var uUsername = String(uVals[ux][1] || "").trim().toLowerCase();
        var uFullName = String(uVals[ux][4] || "").trim().toUpperCase();
        var uRole = String(uVals[ux][5] || "").trim().toUpperCase();
        if ((uUsername || uFullName) && uUsername !== "st" && uUsername !== "it" && uFullName !== "ST" && uFullName !== "IT" && uRole !== "IT") {
          cleanUsers.push(uVals[ux]);
        }
      }
      if (cleanUsers.length < uVals.length) {
        var uWrite = [];
        for (var cu = 0; cu < cleanUsers.length; cu++) {
          var targetRowNum = cu + 2;
          cleanUsers[cu][0] = cu + 1;
          if (uCols >= 10 && cleanUsers[cu][8]) {
            cleanUsers[cu][9] = '=IMAGE("https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=https%3A%2F%2Flnfd.vercel.app%2Fkpm%3FqrAuth%3D" & I' + targetRowNum + ')';
          }
          uWrite.push(cleanUsers[cu]);
        }
        while (uWrite.length < uVals.length) {
          var blankU = new Array(uCols);
          for (var bc = 0; bc < uCols; bc++) blankU[bc] = "";
          uWrite.push(blankU);
        }
        uRange.setValues(uWrite);
        if (typeof _userRoleCache !== "undefined") {
          _userRoleCache = {};
        }
      }
    }
  } catch (eUsr) {
    Logger.log("Users test purge notice: " + eUsr.message);
  }

  // 5. Invalidate monitoring cache immediately
  if (typeof invalidateMonitoringCache === 'function') {
    invalidateMonitoringCache();
  }

  // 6. Ensure data validation rules allow testing values without throwing rejection errors
  if (typeof relaxSheetDataValidation === 'function') {
    relaxSheetDataValidation(sheet);
  }

  var msg = "Pembersihan Selesai: " + cleanedCount + " baris kosong dan " + testCount + " rekaman testing (Test0/Test1/IT/ST) telah dibersihkan secara tuntas.";
  try {
    var ui = SpreadsheetApp.getUi();
    if (ui) {
      ui.alert(msg);
    }
  } catch (eUi) {
    Logger.log(msg);
  }

  return { success: true, cleanedCount: cleanedCount, testCount: testCount, message: msg };
}

// ============================================
// PRINT KPM FROM MONITOR SHEET (printKpmM)
// ============================================
/**
 * Reads the selected No. LF document group from "KPM Monitor 2026"
 * and opens the printable KPM document dialog (PrintKPM.html).
 */
function printKpmM() {
  if (typeof verifyAppSignature !== 'function' || !verifyAppSignature()) {
    SpreadsheetApp.getUi().alert("Integritas sistem gagal: Modul About.gs tidak ditemukan atau telah diubah.");
    return;
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getActiveSheet();
  var ui = SpreadsheetApp.getUi();

  var sheetNameLower = sheet.getName().trim().toLowerCase();
  var isMonitorSheet = (sheetNameLower === MONITOR_SHEET_NAME_LOWER || MONITOR_SHEET_ALIASES.indexOf(sheetNameLower) !== -1);
  if (!isMonitorSheet) {
    ui.alert('Fitur ini hanya dapat digunakan pada sheet "' + MONITOR_SHEET_NAME + '".');
    return;
  }

  var lastRow = sheet.getLastRow();

  // Determine active row's No. LF (resolving upward if cursor is on a sub-row with blank No LF)
  var activeRow = sheet.getActiveCell().getRow();
  var selectedNoLf = "";
  if (activeRow >= MONITOR_START_ROW) {
    selectedNoLf = sheet.getRange(activeRow, MONITOR_COL_NOLF).getValue() || "";
    selectedNoLf = selectedNoLf.toString().trim();
    if (!selectedNoLf) {
      var prevActive = getPreviousActiveRow(sheet, activeRow + 1);
      if (prevActive && prevActive.noLf) {
        selectedNoLf = prevActive.noLf;
      }
    }
  }

  var latestNoLf = "";
  var numDataRows = Math.max(0, lastRow - MONITOR_START_ROW + 1);
  if (numDataRows > 0) {
    var nolfColData = sheet.getRange(MONITOR_START_ROW, MONITOR_COL_NOLF, numDataRows, 1).getValues();
    for (var r = nolfColData.length - 1; r >= 0; r--) {
      var val = nolfColData[r][0];
      if (val && val.toString().trim() !== "") {
        latestNoLf = val.toString().trim();
        break;
      }
    }
  }

  var defaultChoice = selectedNoLf || latestNoLf;
  var promptMsg = 'Masukkan No. LF yang ingin dicetak:\n' +
    '(Kosongkan untuk mencetak No. LF terbaru' + (defaultChoice ? ': "' + defaultChoice + '"' : '') + ')';

  var response = ui.prompt('Cetak KPM dari Monitor', promptMsg, ui.ButtonSet.OK_CANCEL);
  if (response.getSelectedButton() !== ui.Button.OK) {
    return; // User clicked Cancel
  }

  var inputNoLf = response.getResponseText().trim();
  var targetNoLfStr = inputNoLf !== "" ? inputNoLf : defaultChoice;

  if (!targetNoLfStr) {
    ui.alert('Tidak ada No. LF yang tersedia untuk dicetak.');
    return;
  }

  var materialList = [];
  var headerInfo = {
    noRefKpp: targetNoLfStr,
    tanggal: "",
    serial: "",
    proyek: "",
    noLampiranKpm: ""
  };

  // Collect all material rows matching targetNoLfStr in 1 batch table read (including sub-rows with blank No LF)
  var numDataRows = lastRow - MONITOR_START_ROW + 1;
  if (numDataRows > 0) {
    var allRows = sheet.getRange(MONITOR_START_ROW, 1, numDataRows, MONITOR_TOTAL_COLS).getValues();
    var activeGroupNoLf = "";

    for (var i = 0; i < allRows.length; i++) {
      var rowArray = allRows[i];
      var rNoLf = rowArray[MONITOR_COL_NOLF - 1];
      if (rNoLf && rNoLf.toString().trim() !== "") {
        activeGroupNoLf = rNoLf.toString().trim();
      }

      if (activeGroupNoLf) {
        var rNoLfStr = activeGroupNoLf;
        var isMatch = (rNoLfStr.toLowerCase() === targetNoLfStr.toLowerCase()) ||
          (targetNoLfStr.length < 10 && rNoLfStr.toLowerCase().indexOf(targetNoLfStr.toLowerCase()) === 0);

        if (isMatch) {
          if (!headerInfo.noRefKpp || headerInfo.noRefKpp === inputNoLf) {
            headerInfo.noRefKpp = rNoLfStr;
          }

          var kode = rowArray[MONITOR_COL_KODE - 1];
          var spek = rowArray[MONITOR_COL_SPEK - 1];
          var qty = rowArray[MONITOR_COL_QTY - 1];
          var qtyDiserahkan = rowArray[MONITOR_COL_QTYDISERAHKAN - 1];
          var satuan = rowArray[MONITOR_COL_UOM - 1];
          var wsAwal = rowArray[MONITOR_COL_WSAWAL - 1];
          var wsTujuan = rowArray[MONITOR_COL_WSTUJUAN - 1];
          var ket = rowArray[MONITOR_COL_KET - 1];

          if (kode || spek) {
            materialList.push({
              kode: kode ? kode.toString().trim() : "",
              deskripsiSpesifikasi: spek ? spek.toString().trim() : "",
              qty: qty || 1,
              qtyDiserahkan: (qtyDiserahkan !== null && qtyDiserahkan !== undefined) ? qtyDiserahkan.toString().trim() : "",
              satuan: satuan ? satuan.toString().trim() : "",
              wsAwal: wsAwal ? wsAwal.toString().trim() : "",
              wsTujuan: wsTujuan ? wsTujuan.toString().trim() : "",
              keterangan: ket ? ket.toString().trim() : ""
            });
          }

          if (!headerInfo.tanggal) {
            var rawPostDate = rowArray[MONITOR_COL_POST_DATE - 1];
            if (rawPostDate instanceof Date) {
              headerInfo.tanggal = Utilities.formatDate(rawPostDate, getCachedScriptTimeZone(), "dd/MM/yyyy");
            } else if (rawPostDate) {
              var s = rawPostDate.toString().trim();
              if (s.indexOf(" ") !== -1 && s.indexOf("/") !== -1) {
                headerInfo.tanggal = s.split(" ")[0]; // Extract "20/08/2026"
              } else {
                headerInfo.tanggal = s;
              }
            }
            headerInfo.serial = rowArray[MONITOR_COL_SN - 1] || "";
            headerInfo.proyek = rowArray[MONITOR_COL_PROYEK - 1] || "";
          }
        }
      }
    }
  }

  if (materialList.length === 0) {
    ui.alert('Tidak ada material yang ditemukan untuk No. LF: "' + targetNoLfStr + '"');
    return;
  }

  // Generate matching No Lampiran KPM using master settings
  var settings = typeof getMasterSettings === 'function' ? getMasterSettings() : {};
  var numMatch = headerInfo.noRefKpp.match(/(\d+)/);
  var seqNum = numMatch ? numMatch[1] : "001";
  var date = new Date();
  var year = date.getFullYear();
  var romanMonths = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
  var monthRoman = romanMonths[date.getMonth()];

  var monthNum = String(date.getMonth() + 1).padStart(2, '0');

  var lampiranTpl = settings.lampiranTemplate || "{no}/KPM/{month}/{year}";
  headerInfo.noLampiranKpm = lampiranTpl
    .replace(/\{no\}/g, seqNum)
    .replace(/\{year\}/g, year)
    .replace(/\{month\}/g, monthRoman)
    .replace(/\{monthNum\}/g, monthNum);

  var today = Utilities.formatDate(new Date(), getCachedScriptTimeZone(), "dd/MM/yyyy");
  var displayTanggal = headerInfo.tanggal || today;
  var totalPage = Math.max(1, Math.ceil(materialList.length / PAGE_SIZE));

  var shortRecipientUrl = "";
  try {
    if (typeof createShortRecipientLink === "function") {
      shortRecipientUrl = createShortRecipientLink(headerInfo.noRefKpp);
    }
  } catch (shortErr) {
    Logger.log("createShortRecipientLink notice: " + shortErr.message);
  }
  if (!shortRecipientUrl) {
    // Fallback bila ShortLink.gs tidak tersedia. Base URL mengikuti konfigurasi
    // agar QR yang dicetak tidak mengarah ke domain yang sudah tidak aktif.
    var webBase = (typeof getWebAppBaseUrl === "function") ? getWebAppBaseUrl() : "https://lnfd.vercel.app";
    shortRecipientUrl = webBase + "/kpm/confirm?kpm=" + encodeURIComponent(headerInfo.noRefKpp);
  }

  var securityUrl = "";
  try {
    if (typeof createShortSecurityLink === "function") {
      securityUrl = createShortSecurityLink(headerInfo.noRefKpp);
    }
  } catch (secErr) {
    Logger.log("createShortSecurityLink notice: " + secErr.message);
  }
  if (!securityUrl) {
    var webBase2 = (typeof getWebAppBaseUrl === "function") ? getWebAppBaseUrl() : "https://lnfd.vercel.app";
    securityUrl = webBase2 + "/kpm/gate?kpm=" + encodeURIComponent(headerInfo.noRefKpp);
  }

  var cleanShortUrl = (typeof stripProtocol === "function") ? stripProtocol(shortRecipientUrl) : shortRecipientUrl.replace(/^https?:\/\//i, "");
  var cleanSecurityUrl = (typeof stripProtocol === "function") ? stripProtocol(securityUrl) : securityUrl.replace(/^https?:\/\//i, "");

  var data = {
    logo: getLogoSafe(),
    tanggalCetak: today,
    totalPage: totalPage,
    pageSize: PAGE_SIZE,
    shortRecipientUrl: shortRecipientUrl,
    securityUrl: securityUrl,
    cleanShortUrl: cleanShortUrl,
    cleanSecurityUrl: cleanSecurityUrl,
    header: {
      noRefKpp: headerInfo.noRefKpp,
      noLampiranKpm: headerInfo.noLampiranKpm,
      tanggal: displayTanggal,
      serial: headerInfo.serial,
      proyek: headerInfo.proyek
    },
    groups: [
      {
        reservasi: "",
        tanggal: displayTanggal,
        serial: headerInfo.serial,
        proyek: headerInfo.proyek,
        noLampiranKpm: headerInfo.noLampiranKpm,
        isSplit: false,
        batches: [
          {
            totalBatch: 1,
            batchNo: 1,
            material: materialList
          }
        ]
      }
    ]
  };

  openPrintView(data);
}

// Function alias for capitalization flexibility
function PrintKPM_M() {
  printKpmM();
}

/**
 * Opens a print-ready dialog for an empty 1-page KPM blank sheet (Letter Landscape, 15 rows),
 * formatted for manual wet-ink handwriting with clean full-width signature boxes (no QR codes).
 */
function printKpmBlank() {
  if (typeof verifyAppSignature !== 'function' || !verifyAppSignature()) {
    SpreadsheetApp.getUi().alert("Integritas sistem gagal: Modul About.gs tidak ditemukan atau telah diubah.");
    return;
  }

  var today = Utilities.formatDate(new Date(), "Asia/Jakarta", "dd/MM/yyyy HH:mm");

  var materialList = [];
  var BLANK_ROW_COUNT = 15;
  for (var i = 0; i < BLANK_ROW_COUNT; i++) {
    materialList.push({
      kode: "",
      deskripsiSpesifikasi: "",
      qty: "",
      qtyDiserahkan: "",
      satuan: "",
      keterangan: "",
      wsAwal: "",
      wsTujuan: ""
    });
  }

  var data = {
    isBlank: true,
    logo: getLogoSafe(),
    tanggalCetak: "",
    totalPage: 1,
    pageSize: BLANK_ROW_COUNT,
    header: {
      noRefKpp: "",
      noLampiranKpm: "",
      tanggal: "",
      serial: "",
      proyek: ""
    },
    groups: [
      {
        reservasi: "",
        tanggal: "",
        serial: "",
        proyek: "",
        noLampiranKpm: "",
        isSplit: false,
        batches: [
          {
            totalBatch: 1,
            batchNo: 1,
            material: materialList
          }
        ]
      }
    ]
  };

  openPrintView(data);
}

// Function alias for menu/trigger compatibility
function PrintKPM_Blank() {
  printKpmBlank();
}

// ============================================
// QUICK NAVIGATION HELPERS (Canvas Button Actions)
// ============================================

/**
 * Jumps directly to the last active row with data in the sheet.
 * Perfect for assigning to a Drawing Button (Insert > Drawing) placed in the frozen header.
 */
function goToLatestRow() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getActiveSheet();
  var sheetNameLower = sheet.getName().trim().toLowerCase();
  var isMonitorSheet = (sheetNameLower === MONITOR_SHEET_NAME_LOWER || MONITOR_SHEET_ALIASES.indexOf(sheetNameLower) !== -1);

  if (isMonitorSheet) {
    var lastRow = sheet.getLastRow();
    var targetRow = MONITOR_START_ROW;

    if (lastRow >= MONITOR_START_ROW) {
      var numRows = lastRow - MONITOR_START_ROW + 1;
      var range = sheet.getRange(MONITOR_START_ROW, 1, numRows, 6);
      var values = range.getValues();

      for (var i = values.length - 1; i >= 0; i--) {
        var rNoLf = String(values[i][MONITOR_COL_NOLF - 1] || "").trim();
        var rKode = String(values[i][MONITOR_COL_KODE - 1] || "").trim();
        var rSpek = String(values[i][MONITOR_COL_SPEK - 1] || "").trim();
        if (rNoLf || rKode || rSpek) {
          targetRow = MONITOR_START_ROW + i;
          break;
        }
      }
    }

    var targetCell = sheet.getRange(targetRow, MONITOR_COL_NOLF);
    sheet.setActiveRange(targetCell);
    ss.toast("Berada di baris data terakhir: Baris " + targetRow, "Navigasi Cepat", 3);
  } else {
    var maxR = Math.max(sheet.getLastRow(), 1);
    var maxC = Math.max(sheet.getLastColumn(), 1);
    var targetCell = sheet.getRange(maxR, 1);
    sheet.setActiveRange(targetCell);
    ss.toast("Berada di baris " + maxR + ", kolom 1", "Navigasi Cepat", 3);
  }
}

/**
 * Jumps directly to the next empty row ready for new data input.
 */
function goToNextEmptyRow() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getActiveSheet();
  var sheetNameLower = sheet.getName().trim().toLowerCase();
  var isMonitorSheet = (sheetNameLower === MONITOR_SHEET_NAME_LOWER || MONITOR_SHEET_ALIASES.indexOf(sheetNameLower) !== -1);

  if (isMonitorSheet) {
    var lastRow = sheet.getLastRow();
    var targetRow = MONITOR_START_ROW;

    if (lastRow >= MONITOR_START_ROW) {
      var numRows = lastRow - MONITOR_START_ROW + 1;
      var range = sheet.getRange(MONITOR_START_ROW, 1, numRows, 6);
      var values = range.getValues();

      for (var i = values.length - 1; i >= 0; i--) {
        var rNoLf = String(values[i][MONITOR_COL_NOLF - 1] || "").trim();
        var rKode = String(values[i][MONITOR_COL_KODE - 1] || "").trim();
        var rSpek = String(values[i][MONITOR_COL_SPEK - 1] || "").trim();
        if (rNoLf || rKode || rSpek) {
          targetRow = MONITOR_START_ROW + i + 1;
          break;
        }
      }
    }

    var targetCell = sheet.getRange(targetRow, MONITOR_COL_NOLF);
    sheet.setActiveRange(targetCell);
    ss.toast("Siap input data baru di Baris " + targetRow, "Input Baru", 3);
  } else {
    var nextR = Math.max(sheet.getLastRow() + 1, 1);
    var targetCell = sheet.getRange(nextR, 1);
    sheet.setActiveRange(targetCell);
    ss.toast("Siap di baris baru: " + nextR, "Input Baru", 3);
  }
}
