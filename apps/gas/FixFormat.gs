// ============================================
// FORMAT STANDARDIZATION & REPAIR UTILITY (FixFormat.gs)
// ============================================
// Uses No LF (Nomor KPM) as the PRIMARY ANCHOR to repair:
// 1. Sequential Item numbering (strictly 1, 2, 3... per No LF anchor)
// 2. Over-padded or drag-fill corrupted years in No LF (e.g. 0001 -> 001, 2030 -> current year)
// 3. Multi-item group metadata synchronization (PIC, Workshop, Driver, Status, Dates)
// 4. Horizontal & Vertical Text Alignment across all 28 columns
// 5. Font (Roboto 10pt), text wrapping, borders, UoM casing, and dropdown validation
// ============================================

/**
 * Main manual entrypoint: Normalizes and formats the entire KPM Monitor sheet
 * using No LF as the absolute anchor to fix item numbers and group consistency.
 * Accessible from: ⚡ Menu KPM > 🛠️ Pemeliharaan & Format > 📐 Perbaiki Format Sheet (Fix Format)
 */
function fixFormat() {
  if (typeof verifyAppSignature !== 'function' || !verifyAppSignature()) {
    Logger.log("Sistem dinonaktifkan: Modul About.gs tidak valid atau telah diubah.");
    return;
  }

  var ui;
  try {
    ui = SpreadsheetApp.getUi();
  } catch (e) {
    ui = null;
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = getMonitoringSheet(ss);
  if (!sheet) {
    var msg = "Sheet '" + MONITOR_SHEET_NAME + "' tidak ditemukan.";
    if (ui) ui.alert("Error", msg, ui.ButtonSet.OK);
    Logger.log(msg);
    return;
  }

  var lastRow = sheet.getLastRow();
  if (lastRow < MONITOR_START_ROW) {
    var emptyMsg = "Tidak ada baris data untuk diperbaiki (data kosong).";
    if (ui) ss.toast(emptyMsg, "Fix Format", 3);
    Logger.log(emptyMsg);
    return;
  }

  var numRows = lastRow - MONITOR_START_ROW + 1;
  var totalCols = MONITOR_TOTAL_COLS; // 28 columns (A to AB)
  var currentYearNum = new Date().getFullYear();
  var currentYearStr = String(currentYearNum);

  if (ui) {
    var response = ui.alert(
      "Konfirmasi Perbaikan Format (No LF Anchor)",
      "Apakah Anda ingin menstandardisasi format " + numRows + " baris data di sheet '" + MONITOR_SHEET_NAME + "'?\n\n" +
      "Tindakan ini akan:\n" +
      "1. Menjadikan Nomor KPM (No LF) sebagai patokan/anchor utama untuk merapikan urutan Item (1, 2, 3...)\n" +
      "2. Memperbaiki nomor KPM (digit 3-digit & tahun drag-fill seperti " + (currentYearNum + 4) + " -> " + currentYearStr + ")\n" +
      "3. Menyinkronkan metadata multi-item (PIC, Workshop, Driver, Status) dari Item 1\n" +
      "4. Merapikan teks (Center, Left, Middle), font Roboto 10, garis border, dan text-wrap",
      ui.ButtonSet.YES_NO
    );
    if (response !== ui.Button.YES) return;
  }

  if (ui) ss.toast("Menstandardisasi format dengan No LF sebagai patokan...", "Fix Format", 5);

  var fullRange = sheet.getRange(MONITOR_START_ROW, 1, numRows, totalCols);
  var values = fullRange.getValues();
  var formulas = fullRange.getFormulas();

  var fixedNoLfCount = 0;
  var fixedYearCount = 0;
  var fixedItemCount = 0;
  var syncedGroupRows = 0;
  var rowNo = 1;

  var activeAnchorNoLf = "";
  var activeGroupYear = "";
  var activeItemCounter = 0;
  var activeGroupMetadata = null;

  // Single-pass RAM processing: No LF as anchor for fixing items and metadata
  for (var r = 0; r < values.length; r++) {
    var currentRow = values[r];
    var rawNoLf = String(currentRow[MONITOR_COL_NOLF - 1] || "").trim();
    var itemRaw = currentRow[MONITOR_COL_ITEM - 1];
    var numMatch = itemRaw ? String(itemRaw).match(/\d+/) : null;
    var itemVal = numMatch ? parseInt(numMatch[0], 10) : 0;
    var hasData = (currentRow[MONITOR_COL_KODE - 1] && String(currentRow[MONITOR_COL_KODE - 1]).trim() !== "") ||
                  (currentRow[MONITOR_COL_SPEK - 1] && String(currentRow[MONITOR_COL_SPEK - 1]).trim() !== "") ||
                  (currentRow[MONITOR_COL_QTY - 1] && String(currentRow[MONITOR_COL_QTY - 1]).trim() !== "") ||
                  itemVal > 0 ||
                  rawNoLf !== "";

    if (!hasData) {
      currentRow[MONITOR_COL_NO - 1] = "";
      activeAnchorNoLf = "";
      activeGroupYear = "";
      activeItemCounter = 0;
      activeGroupMetadata = null;
      continue;
    }

    // 1. Set continuous row number for data rows (Column A)
    currentRow[MONITOR_COL_NO - 1] = rowNo++;

    // 2. Resolve expected year from Post Date, active group, historical No LF, or current year
    var expectedYear = resolveExpectedYearForRow_(
      currentRow[MONITOR_COL_POST_DATE - 1],
      rawNoLf,
      activeGroupYear,
      activeAnchorNoLf,
      currentYearNum
    );

    // 3. Normalize current row's No LF if present
    var normNoLf = rawNoLf ? normalizeNoLfTo3Digits(rawNoLf, expectedYear) : "";
    if (rawNoLf && normNoLf !== rawNoLf) {
      var expectedYearSuffix = "/" + expectedYear;
      if (rawNoLf.indexOf(expectedYearSuffix) === -1 && normNoLf.indexOf(expectedYearSuffix) !== -1) {
        fixedYearCount++;
      }
      fixedNoLfCount++;
    }

    // 4. ANCHOR LOGIC: No LF is the primary anchor for grouping & item sequence
    if (normNoLf && normNoLf !== activeAnchorNoLf) {
      // New No LF anchor starts!
      activeAnchorNoLf = normNoLf;
      activeGroupYear = expectedYear;
      activeItemCounter = 1;
      activeGroupMetadata = {
        postDate: currentRow[MONITOR_COL_POST_DATE - 1],
        proyek: currentRow[MONITOR_COL_PROYEK - 1],
        wbs: currentRow[MONITOR_COL_WBS - 1],
        typeCar: currentRow[MONITOR_COL_TYPECAR - 1],
        batch: currentRow[MONITOR_COL_BATCH - 1],
        pic: currentRow[MONITOR_COL_PIC - 1],
        wsAwal: currentRow[MONITOR_COL_WSAWAL - 1],
        wsTujuan: currentRow[MONITOR_COL_WSTUJUAN - 1],
        driver: currentRow[MONITOR_COL_DRIVER - 1],
        wktBerangkat: currentRow[MONITOR_COL_WKT_BERANGKAT - 1],
        wktTiba: currentRow[MONITOR_COL_WKT_TIBA - 1],
        durasi: currentRow[MONITOR_COL_DURASI - 1],
        status: currentRow[MONITOR_COL_STATUS - 1],
        penerima: currentRow[MONITOR_COL_PENERIMA - 1]
      };
    } else if (activeAnchorNoLf) {
      // Row continues under the current No LF anchor
      activeItemCounter++;
      normNoLf = activeAnchorNoLf;
    } else {
      // First row with data but no No LF yet
      activeItemCounter = 1;
    }

    // Apply standardized No LF (Column C)
    if (currentRow[MONITOR_COL_NOLF - 1] !== activeAnchorNoLf && activeAnchorNoLf) {
      currentRow[MONITOR_COL_NOLF - 1] = activeAnchorNoLf;
      fixedNoLfCount++;
    }

    // Apply strict sequential Item number anchored on No LF (Column D)
    if (parseInt(currentRow[MONITOR_COL_ITEM - 1], 10) !== activeItemCounter) {
      currentRow[MONITOR_COL_ITEM - 1] = activeItemCounter;
      fixedItemCount++;
    }

    // 5. Synchronize multi-item group metadata from Item 1
    if (activeItemCounter > 1 && activeGroupMetadata) {
      if (!currentRow[MONITOR_COL_POST_DATE - 1] && activeGroupMetadata.postDate) currentRow[MONITOR_COL_POST_DATE - 1] = activeGroupMetadata.postDate;
      if (!currentRow[MONITOR_COL_PROYEK - 1] && activeGroupMetadata.proyek) currentRow[MONITOR_COL_PROYEK - 1] = activeGroupMetadata.proyek;
      if (!currentRow[MONITOR_COL_WBS - 1] && activeGroupMetadata.wbs) currentRow[MONITOR_COL_WBS - 1] = activeGroupMetadata.wbs;
      if (!currentRow[MONITOR_COL_TYPECAR - 1] && activeGroupMetadata.typeCar) currentRow[MONITOR_COL_TYPECAR - 1] = activeGroupMetadata.typeCar;
      if (!currentRow[MONITOR_COL_BATCH - 1] && activeGroupMetadata.batch) currentRow[MONITOR_COL_BATCH - 1] = activeGroupMetadata.batch;
      if (!currentRow[MONITOR_COL_PIC - 1] && activeGroupMetadata.pic) currentRow[MONITOR_COL_PIC - 1] = activeGroupMetadata.pic;
      if (!currentRow[MONITOR_COL_WSAWAL - 1] && activeGroupMetadata.wsAwal) currentRow[MONITOR_COL_WSAWAL - 1] = activeGroupMetadata.wsAwal;
      if (!currentRow[MONITOR_COL_WSTUJUAN - 1] && activeGroupMetadata.wsTujuan) currentRow[MONITOR_COL_WSTUJUAN - 1] = activeGroupMetadata.wsTujuan;
      if (!currentRow[MONITOR_COL_DRIVER - 1] && activeGroupMetadata.driver) currentRow[MONITOR_COL_DRIVER - 1] = activeGroupMetadata.driver;
      if (!currentRow[MONITOR_COL_WKT_BERANGKAT - 1] && activeGroupMetadata.wktBerangkat) currentRow[MONITOR_COL_WKT_BERANGKAT - 1] = activeGroupMetadata.wktBerangkat;
      if (!currentRow[MONITOR_COL_WKT_TIBA - 1] && activeGroupMetadata.wktTiba) currentRow[MONITOR_COL_WKT_TIBA - 1] = activeGroupMetadata.wktTiba;
      if (!currentRow[MONITOR_COL_DURASI - 1] && activeGroupMetadata.durasi) currentRow[MONITOR_COL_DURASI - 1] = activeGroupMetadata.durasi;
      if (!currentRow[MONITOR_COL_STATUS - 1] && activeGroupMetadata.status) currentRow[MONITOR_COL_STATUS - 1] = activeGroupMetadata.status;
      if (!currentRow[MONITOR_COL_PENERIMA - 1] && activeGroupMetadata.penerima) currentRow[MONITOR_COL_PENERIMA - 1] = activeGroupMetadata.penerima;
      syncedGroupRows++;
    }

    // 6. Normalize UoM (Column M)
    var uomVal = String(currentRow[MONITOR_COL_UOM - 1] || "").trim();
    if (uomVal) {
      currentRow[MONITOR_COL_UOM - 1] = normalizeUomString(uomVal);
    }

    // 7. Preserve and auto-repair any existing formulas or raw links in the row
    for (var c = 0; c < totalCols; c++) {
      var f = formulas[r][c];
      if (f) {
        if (typeof f === "string" && f.indexOf("=HYPERLINK(") === 0 && f.indexOf(";") !== -1) {
          f = f.replace(/;(?=\s*"[^"]*"\s*\)$)/, ",");
        }
        currentRow[c] = f;
      } else {
        var cellVal = String(currentRow[c] || "").trim();
        if (cellVal.indexOf("http://") === 0 || cellVal.indexOf("https://") === 0) {
          var colNum = c + 1;
          if (colNum === MONITOR_COL_FOTO_BER || colNum === MONITOR_COL_FOTO_TIB) {
            currentRow[c] = '=HYPERLINK("' + cellVal + '", "[Link]")';
          } else if (colNum === MONITOR_COL_GPS_TRACK) {
            currentRow[c] = '=HYPERLINK("' + cellVal + '", "🗺️ Titik Lokasi")';
          } else if (colNum === MONITOR_COL_FOTO_DITERIMA) {
            currentRow[c] = '=HYPERLINK("' + cellVal + '", "📸 Bukti Diterima")';
          }
        }
      }
    }
  }

  // 1-Shot Batch Write Data Values
  fullRange.setValues(values);

  // 1-Shot Batch Visuals across entire range
  fullRange.setVerticalAlignment("middle");
  fullRange.setFontFamily("Roboto");
  fullRange.setFontSize(10);
  fullRange.setBackground(null);

  // Apply Horizontal Alignments by Column:
  var centerCols = [
    MONITOR_COL_NO,
    MONITOR_COL_POST_DATE,
    MONITOR_COL_NOLF,
    MONITOR_COL_ITEM,
    MONITOR_COL_KODE,
    MONITOR_COL_TYPECAR,
    MONITOR_COL_BATCH,
    MONITOR_COL_QTY,
    MONITOR_COL_QTYDISERAHKAN,
    MONITOR_COL_UOM,
    MONITOR_COL_SN,
    MONITOR_COL_PIC,
    MONITOR_COL_WSAWAL,
    MONITOR_COL_WSTUJUAN,
    MONITOR_COL_DRIVER,
    MONITOR_COL_WKT_BERANGKAT,
    MONITOR_COL_WKT_TIBA,
    MONITOR_COL_DURASI,
    MONITOR_COL_STATUS,
    MONITOR_COL_FOTO_BER,
    MONITOR_COL_FOTO_TIB,
    MONITOR_COL_GPS_TRACK,
    MONITOR_COL_PENERIMA,
    MONITOR_COL_FOTO_DITERIMA
  ];

  for (var i = 0; i < centerCols.length; i++) {
    sheet.getRange(MONITOR_START_ROW, centerCols[i], numRows, 1).setHorizontalAlignment("center");
  }

  // Left-Aligned Columns: Spesifikasi (F / Col 6), WBS (G / Col 7), Proyek (H / Col 8), Keterangan (P / Col 16)
  var leftCols = [
    MONITOR_COL_SPEK,
    MONITOR_COL_WBS,
    MONITOR_COL_PROYEK,
    MONITOR_COL_KET
  ];

  for (var j = 0; j < leftCols.length; j++) {
    var leftRange = sheet.getRange(MONITOR_START_ROW, leftCols[j], numRows, 1);
    leftRange.setHorizontalAlignment("left");
    if (leftCols[j] === MONITOR_COL_SPEK) {
      leftRange.setWrap(true);
    }
  }

  // Standard Grid Borders across data block
  fullRange.setBorder(true, true, true, true, true, true, "#D1D5DB", SpreadsheetApp.BorderStyle.SOLID);

  // Standardize data validation rules so testing inputs (IT, ST, Test0, Test1) are not rejected
  relaxSheetDataValidation(sheet);

  SpreadsheetApp.flush();

  // Invalidate memory cache so web app reads corrected format
  if (typeof invalidateMonitoringCache === "function") {
    invalidateMonitoringCache();
  }
  // Fix Format mengubah isi banyak sel sekaligus -> index Search Bar wajib gugur.
  if (typeof clearSearchBarCacheForSheet_ === "function") {
    try { clearSearchBarCacheForSheet_(sheet); } catch (sbErr) { }
  }

  var summaryMsg = "✓ Selesai! Berhasil menstandardisasi format " + numRows + " baris data.\n" +
    "- No LF Anchor: Digunakan sebagai patokan utama kelompok dokumen KPM.\n" +
    "- Item diperbaiki berurutan (1, 2, 3...): " + fixedItemCount + " baris.\n" +
    "- No LF diperbaiki (3-digit & tahun normal): " + fixedNoLfCount + " nomor (" + fixedYearCount + " tahun dinormalkan).\n" +
    "- Sinkronisasi metadata grup: " + syncedGroupRows + " baris item turunan.\n" +
    "- Alignment Center/Left & Vertical Middle telah distandardisasi.";

  Logger.log(summaryMsg);
  if (ui) {
    ui.alert("Format Berhasil Diperbaiki", summaryMsg, ui.ButtonSet.OK);
  }
}

/**
 * Resolves the expected 4-digit year for a sheet row in FixFormat:
 * 1. Row's own Post Date (Date object, dd/MM/yyyy, or yyyy-MM-dd) within [2024, currentYearNum + 1]
 * 2. Active multi-item group year (when row belongs to the same No LF anchor)
 * 3. Valid historical trailing year in rawNoLf within [2024, currentYearNum]
 * 4. Current runtime year fallback
 */
function resolveExpectedYearForRow_(rawPostDate, rawNoLf, activeGroupYear, activeAnchorNoLf, currentYearNum) {
  var curYear = (typeof currentYearNum === 'number' && isFinite(currentYearNum))
    ? currentYearNum
    : new Date().getFullYear();

  if (rawPostDate !== null && rawPostDate !== undefined && rawPostDate !== "") {
    var parsedYear = NaN;
    if (Object.prototype.toString.call(rawPostDate) === '[object Date]') {
      if (!isNaN(rawPostDate.getTime())) {
        parsedYear = rawPostDate.getFullYear();
      }
    } else {
      var postDateStr = String(rawPostDate).trim();
      var slashYearMatch = postDateStr.match(/\/(\d{4})/);
      var isoYearMatch = !slashYearMatch ? postDateStr.match(/^(\d{4})-/) : null;
      if (slashYearMatch) {
        parsedYear = parseInt(slashYearMatch[1], 10);
      } else if (isoYearMatch) {
        parsedYear = parseInt(isoYearMatch[1], 10);
      }
    }
    if (!isNaN(parsedYear) && parsedYear >= 2024 && parsedYear <= curYear + 1) {
      return String(parsedYear);
    }
  }

  var rawNoLfStr = rawNoLf ? String(rawNoLf).trim() : "";
  if (activeGroupYear) {
    if (!rawNoLfStr) {
      return String(activeGroupYear);
    }
    var rowSeqMatch = rawNoLfStr.match(/^(\d+)/);
    var anchorSeqMatch = activeAnchorNoLf ? String(activeAnchorNoLf).match(/^(\d+)/) : null;
    if (rowSeqMatch && anchorSeqMatch && parseInt(rowSeqMatch[1], 10) === parseInt(anchorSeqMatch[1], 10)) {
      return String(activeGroupYear);
    }
  }

  if (rawNoLfStr) {
    var nolfYearMatch = rawNoLfStr.match(/\/(\d{4})$/);
    if (nolfYearMatch) {
      var nolfYear = parseInt(nolfYearMatch[1], 10);
      if (nolfYear >= 2024 && nolfYear <= curYear) {
        return String(nolfYear);
      }
    }
  }

  return String(curYear);
}

/**
 * Normalizes over-padded numbers and drag-fill corrupted years in No LF.
 * Examples (when expected/current year is 2026):
 *   "070/PPO/LF/IX/2030" -> "070/PPO/LF/IX/2026"
 *   "069/PPO/LF/IX/2029" -> "069/PPO/LF/IX/2026"
 *   "0001/PPO/LF/IX/2026" -> "001/PPO/LF/IX/2026"
 *   "0011/PPO/LF/IX/2026" -> "011/PPO/LF/IX/2026"
 *   "1/PPO/LF/IX/2026"    -> "001/PPO/LF/IX/2026"
 *   "000/PPO/LF/IX/2026"  -> "001/PPO/LF/IX/2026"
 */
function normalizeNoLfTo3Digits(noLfStr, expectedYear) {
  if (!noLfStr) return "";
  var str = String(noLfStr).trim().replace(/\s+/g, ' ');
  var currentYearNum = new Date().getFullYear();
  var targetYear = expectedYear ? String(expectedYear) : String(currentYearNum);

  // Standard 5-part format: {seq}/{prefix}/{type}/{month}/{year}
  var partsMatch = str.match(/^(\d+)(\/[^\/]+\/[^\/]+\/[^\/]+\/)(\d{4})$/i);
  if (partsMatch) {
    var rawNum = parseInt(partsMatch[1], 10);
    if (isNaN(rawNum) || rawNum === 0) rawNum = 1;
    var padded3 = String(rawNum).padStart(3, '0');
    var middle = partsMatch[2];
    var yearVal = partsMatch[3];
    if (yearVal !== targetYear) {
      yearVal = targetYear;
    }
    return padded3 + middle + yearVal;
  }

  // Trailing 4-digit year fallback
  var trailingYearMatch = str.match(/^(.*\/)(\d{4})$/);
  if (trailingYearMatch) {
    var pre = trailingYearMatch[1];
    var y = trailingYearMatch[2];
    if (parseInt(y, 10) > currentYearNum || y !== targetYear) {
      str = pre + targetYear;
    }
  }

  // Leading number fallback
  var match = str.match(/^(\d+)(\/.*)$/);
  if (match) {
    var rNum = parseInt(match[1], 10);
    if (!isNaN(rNum)) {
      if (rNum === 0) rNum = 1;
      var pad3 = String(rNum).padStart(3, '0');
      return pad3 + match[2];
    }
  }

  return str;
}

/**
 * Standardizes common UoM strings to standard uppercase.
 */
function normalizeUomString(uomStr) {
  if (!uomStr) return "";
  var s = String(uomStr).trim().toUpperCase();
  if (s === "PCS" || s === "PC") return "PCS";
  if (s === "SET") return "SET";
  if (s === "M" || s === "METER") return "M";
  if (s === "KG") return "KG";
  if (s === "SHT" || s === "SHEET") return "SHEET";
  if (s === "UNIT") return "UNIT";
  if (s === "ROLL") return "ROLL";
  if (s === "BTG" || s === "BATANG") return "BTG";
  return s;
}

/**
 * Ensures data validation rules on KPM Monitor sheet (PIC, Workshops, Drivers, Recipients)
 * allow testing values by setting setAllowInvalid(true).
 */
function relaxSheetDataValidation(sheet) {
  if (!sheet) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return;
    sheet = getMonitoringSheet(ss);
  }
  if (!sheet) return;

  try {
    var checkCols = [
      MONITOR_COL_PIC,      // Col 15 (O)
      MONITOR_COL_WSAWAL,   // Col 17 (Q)
      MONITOR_COL_WSTUJUAN, // Col 18 (R)
      MONITOR_COL_DRIVER,   // Col 19 (S)
      MONITOR_COL_STATUS,   // Col 23 (W)
      MONITOR_COL_PENERIMA  // Col 27 (AA)
    ];
    var lastRow = sheet.getLastRow();
    if (lastRow < MONITOR_START_ROW) return;
    var numRows = lastRow - MONITOR_START_ROW + 1;

    for (var i = 0; i < checkCols.length; i++) {
      var col = checkCols[i];
      var colRange = sheet.getRange(MONITOR_START_ROW, col, numRows, 1);
      var rules = colRange.getDataValidations();
      var modified = false;
      for (var r = 0; r < rules.length; r++) {
        var rule = rules[r][0];
        if (rule && !rule.getAllowInvalid()) {
          rules[r][0] = rule.copy().setAllowInvalid(true).build();
          modified = true;
        }
      }
      if (modified) {
        colRange.setDataValidations(rules);
      }
    }
  } catch (e) {
    Logger.log("relaxSheetDataValidation notice: " + e.message);
  }
}
