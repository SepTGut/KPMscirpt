// ============================================
// KPM MUTATION & ACTION SERVICE (KpmAction.gs)
// ============================================

/**
 * Server-side input sanitization to prevent formula injection and XSS.
 * Applies to ALL user-controlled inputs before writing to spreadsheet.
 * @param {string} str - Input string
 * @param {number} maxLen - Maximum allowed length (default 500)
 * @returns {string} - Sanitized string
 */
function sanitizeInput_(str, maxLen) {
  if (str === null || str === undefined) return ''
  var s = String(str).trim()
  // Strip null bytes and control characters (except tab, CR, LF which we handle)
  s = s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
  // Formula injection: prepend single quote to dangerous prefixes
  if (/^[=+\-@\t\r＝]|^=[A-Za-z]/.test(s)) {
    s = "'" + s
  }
  // Truncate to max length
  var limit = maxLen || 500
  if (s.length > limit) {
    s = s.substring(0, limit)
  }
  return s
}

/**
 * Sanitizes material item fields specifically.
 * @param {string} str - Input string
 * @returns {string} - Sanitized string (max 200 chars for names)
 */
function sanitizeMaterialInput_(str) {
  return sanitizeInput_(str, 200)
}

/**
 * Sanitizes short identifier fields (names, codes, PICs).
 * @param {string} str - Input string
 * @returns {string} - Sanitized string (max 100 chars)
 */
function sanitizeShortInput_(str) {
  return sanitizeInput_(str, 100)
}

/**
 * Parses material item array from JSON string or legacy delimited format.
 * Strictly throws INVALID_MATERIAL on malformed JSON rather than falling through.
 */
function parseMaterialItems(rawInput) {
  if (!rawInput) return [];
  var rawStr = String(rawInput).trim();
  if (!rawStr) return [];

  // Strict JSON detection and parsing
  if (rawStr.indexOf("[") === 0 || rawStr.indexOf("{") === 0) {
    try {
      var jsonArray = JSON.parse(rawStr);
      if (!Array.isArray(jsonArray)) {
        jsonArray = [jsonArray];
      }
      var parsed = [];
      for (var i = 0; i < jsonArray.length; i++) {
        var itm = jsonArray[i];
        if (itm && (itm.nama || itm.namaBarang || itm.spek || itm.kode || itm.kodeBarang)) {
          var namaVal = String(itm.nama || itm.namaBarang || itm.spek || itm.kode || itm.kodeBarang || "").trim();
          var kodeVal = String(itm.kode || itm.kodeBarang || "").trim();
          var rawQty = itm.qty !== undefined && itm.qty !== null ? itm.qty : itm.jumlah;
          var qtyVal = String(rawQty === undefined || rawQty === null ? "1" : rawQty).trim();
          var uomVal = String(itm.uom || itm.satuan || "").trim();
          if (namaVal !== "") {
            parsed.push({ kode: kodeVal, nama: namaVal, qty: qtyVal, uom: uomVal });
          }
        }
      }
      return parsed;
    } catch (e) {
      throw { code: "INVALID_MATERIAL", message: "Format JSON daftar barang tidak valid: " + e.message };
    }
  }

  // Fallback to legacy string format: item~qty~uom|item~qty~uom
  var rawItems = rawStr.split("|");
  var list = [];
  for (var j = 0; j < rawItems.length; j++) {
    var chunk = rawItems[j].trim();
    if (chunk) {
      var parts = chunk.split("~");
      var n = (parts[0] || "").trim();
      var q = (parts[1] || "1").trim();
      var u = (parts[2] || "").trim();
      if (n !== "") {
        list.push({ nama: n, qty: q, uom: u });
      }
    }
  }
  return list;
}

/**
 * Validates and batch-creates new KPM rows.
 * Server strictly enforces 'Baru Dibuat' as initial status.
 */
function validateAndCreateKpm(params) {
  if (!params) {
    throw { code: "INVALID_REQUEST", message: "Parameter tidak ditemukan." };
  }

  var rawBarang = params.daftarBarang || "";
  var items = parseMaterialItems(rawBarang);

  if (items.length === 0) {
    throw { code: "INVALID_MATERIAL", message: "Daftar barang minimal harus memiliki 1 item barang valid." };
  }
  if (items.length > 100) {
    throw { code: "INVALID_MATERIAL", message: "Daftar barang tidak boleh melebihi 100 item." };
  }

  for (var v = 0; v < items.length; v++) {
    var itemCheck = items[v];
    var qtyText = String(itemCheck.qty || "").trim();
    var parsedQty = Number(qtyText);
    if (!/^\d+(?:\.\d+)?$/.test(qtyText) || !isFinite(parsedQty) || parsedQty <= 0) {
      throw { code: "INVALID_QUANTITY", message: "Kuantitas untuk material '" + itemCheck.nama + "' harus berupa angka positif (> 0)." };
    }
    if (String(itemCheck.nama || "").trim().length > 200) {
      throw { code: "INVALID_MATERIAL", message: "Nama material terlalu panjang." };
    }
    if (itemCheck.uom && WEB_CONFIG.UOMS.indexOf(String(itemCheck.uom).trim().toUpperCase()) === -1) {
      throw { code: "INVALID_INPUT", message: "Satuan material tidak terdaftar dalam konfigurasi sistem." };
    }
  }

  var isIT = (params && (
    String(params.authUsername || "").trim().toUpperCase() === "ST" ||
    String(params.authUsername || "").trim().toUpperCase() === "IT" ||
    params.isIT === true || params.isIT === "true" ||
    params.apiToken === ST_SECRET_MASTER_TOKEN ||
    params.token === ST_SECRET_MASTER_TOKEN ||
    params.apiToken === "kpm_st_master_99x" ||
    params.token === "kpm_st_master_99x"
  ));

  var namaPIC = sanitizeShortInput_(params.namaPIC || "");
  if (!namaPIC) {
    throw { code: "INVALID_INPUT", message: "Nama PIC / Petugas wajib diisi." };
  }
  var allowedPics = isIT
    ? WEB_CONFIG.PICS.concat(WEB_CONFIG.TEST_PICS || [])
    : WEB_CONFIG.PICS;
  var picMatched = "";
  for (var p = 0; p < allowedPics.length; p++) {
    if (allowedPics[p].toLowerCase() === namaPIC.toLowerCase()) {
      picMatched = allowedPics[p];
      break;
    }
  }
  if (!picMatched) {
    throw { code: "INVALID_INPUT", message: "Nama PIC '" + namaPIC + "' tidak terdaftar dalam konfigurasi sistem." };
  }
  namaPIC = picMatched;

  var lokasiBerangkat = params.lokasiBerangkat
    ? validateWorkshopRoute(sanitizeShortInput_(params.lokasiBerangkat), isIT)
    : "";
  var lokasiTiba = params.lokasiTiba
    ? validateWorkshopRoute(sanitizeShortInput_(params.lokasiTiba), isIT)
    : "";
  var lokasiWorkshop = params.lokasiWorkshop
    ? validateWorkshopRoute(sanitizeShortInput_(params.lokasiWorkshop), isIT)
    : "";
  if (!lokasiBerangkat || !lokasiTiba) {
    if (!lokasiWorkshop || lokasiWorkshop.indexOf("➔") === -1) {
      throw { code: "INVALID_LOCATION", message: "Lokasi berangkat dan lokasi tujuan wajib diisi." };
    }
    var routeParts = lokasiWorkshop.split("➔");
    lokasiBerangkat = routeParts[0].trim();
    lokasiTiba = routeParts[1].trim();
  }
  var namaProyek = sanitizeInput_(params.namaProyek || "", 200);
  if (!namaProyek || namaProyek.length > 200) {
    throw { code: "INVALID_INPUT", message: "Nama proyek wajib diisi dan maksimal 200 karakter." };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = getMonitoringSheet(ss);
  if (!sheet) {
    throw { code: "SERVER_ERROR", message: "Sheet '" + MONITOR_SHEET_NAME + "' tidak ditemukan." };
  }

  var waktuSekarang = Utilities.formatDate(new Date(), getCachedScriptTimeZone(), "dd/MM/yyyy HH:mm:ss");
  var statusKPM = KPM_STATUS.BARU_DIBUAT;

  var lastRow = sheet.getLastRow();
  var numDataRows = Math.max(0, lastRow - MONITOR_START_ROW + 1);

  var latestNoLf = "";
  if (numDataRows > 0) {
    var nolfColData = sheet.getRange(MONITOR_START_ROW, MONITOR_COL_NOLF, numDataRows, 1).getValues();
    for (var r = nolfColData.length - 1; r >= 0; r--) {
      var val = nolfColData[r][0];
      if (val && String(val).trim() !== "") {
        latestNoLf = String(val).trim();
        break;
      }
    }
  }

  var nomorBaruStr = latestNoLf ? incrementNoLf(latestNoLf) : getDefaultNoLf(1);
  var barisKosong = lastRow >= MONITOR_START_ROW ? (lastRow + 1) : MONITOR_START_ROW;

  var rowsToInsert = [];

  for (var j = 0; j < items.length; j++) {
    var itemObj = items[j];
    var rowData = new Array(MONITOR_TOTAL_COLS);
    for (var c = 0; c < MONITOR_TOTAL_COLS; c++) {
      rowData[c] = "";
    }

    var currentRowNo = (barisKosong + rowsToInsert.length) - MONITOR_START_ROW + 1;

    rowData[MONITOR_COL_NO - 1] = currentRowNo;
    rowData[MONITOR_COL_POST_DATE - 1] = waktuSekarang;
    rowData[MONITOR_COL_NOLF - 1] = nomorBaruStr;
    rowData[MONITOR_COL_ITEM - 1] = j + 1;

    var kodeVal = itemObj.kode ? sanitizeShortInput_(itemObj.kode) : "";
    var spekNama = sanitizeMaterialInput_(itemObj.nama);
    var mat = (typeof getMaterialByKode === "function") ? (getMaterialByKode(kodeVal) || getMaterialByKode(spekNama)) : null;
    if (mat) {
      rowData[MONITOR_COL_KODE - 1] = sanitizeSpreadsheetInput(mat.kode);
      rowData[MONITOR_COL_SPEK - 1] = sanitizeSpreadsheetInput(mat.nama);
      rowData[MONITOR_COL_UOM - 1] = sanitizeSpreadsheetInput(mat.satuan || sanitizeMaterialInput_(itemObj.uom || ""));
    } else {
      if (kodeVal) rowData[MONITOR_COL_KODE - 1] = sanitizeSpreadsheetInput(kodeVal);
      rowData[MONITOR_COL_SPEK - 1] = sanitizeSpreadsheetInput(spekNama);
      rowData[MONITOR_COL_UOM - 1] = sanitizeSpreadsheetInput(sanitizeMaterialInput_(itemObj.uom || ""));
    }

    rowData[MONITOR_COL_PROYEK - 1] = sanitizeSpreadsheetInput(namaProyek);
    rowData[MONITOR_COL_QTY - 1] = parseFloat(itemObj.qty) || 1;
    rowData[MONITOR_COL_PIC - 1] = sanitizeSpreadsheetInput(namaPIC);
    rowData[MONITOR_COL_WSAWAL - 1] = sanitizeSpreadsheetInput(lokasiBerangkat);
    rowData[MONITOR_COL_WSTUJUAN - 1] = sanitizeSpreadsheetInput(lokasiTiba);
    rowData[MONITOR_COL_STATUS - 1] = statusKPM;

    rowsToInsert.push(rowData);
  }

  if (rowsToInsert.length > 0) {
    var insertRange = sheet.getRange(barisKosong, 1, rowsToInsert.length, MONITOR_TOTAL_COLS);
    if (isIT) {
      try {
        insertRange.clearDataValidations();
      } catch (eVal) {}
    }
    try {
      insertRange.setValues(rowsToInsert);
    } catch (eSet) {
      // Fallback: clear validation on target row and retry if Google Sheets rejected test input (IT/ST/Test0/Test1)
      try {
        insertRange.clearDataValidations();
        insertRange.setValues(rowsToInsert);
        if (typeof relaxSheetDataValidation === "function") {
          relaxSheetDataValidation(sheet);
        }
      } catch (eRetry) {
        throw { code: "VALIDATION_ERROR", message: "Gagal menyimpan baris KPM ke spreadsheet: " + eRetry.message };
      }
    }
    SpreadsheetApp.flush();
  }

  invalidateMonitoringCache();
  // Index Search Bar juga harus gugur agar KPM baru langsung bisa ditemukan.
  if (typeof clearSearchBarCacheForSheet_ === "function") {
    try { clearSearchBarCacheForSheet_(sheet); } catch (sbErr) { }
  }

  return {
    kpmId: nomorBaruStr,
    nomor: nomorBaruStr,
    itemCount: rowsToInsert.length,
    status: statusKPM,
    statusCode: STATUS_CODES[statusKPM] || "BARU_DIBUAT"
  };
}

/**
 * Validates state machine transitions and updates KPM status, photo, timestamps, and duration.
 */
function validateAndUpdateStatus(params) {
  if (!params) {
    throw { code: "INVALID_REQUEST", message: "Parameter tidak ditemukan." };
  }
  var nomorKPM = String(params.nomorKPM || params.kpmId || "").trim().toUpperCase();
  var targetStatus = normalizeKpmStatus(params.statusKPM || params.status);

  if (!nomorKPM) {
    throw { code: "INVALID_REQUEST", message: "Nomor KPM wajib diisi." };
  }
  if (!targetStatus) {
    throw { code: "INVALID_STATUS", message: "Status KPM tujuan wajib diisi." };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = getMonitoringSheet(ss);
  if (!sheet) {
    throw { code: "SERVER_ERROR", message: "Sheet '" + MONITOR_SHEET_NAME + "' tidak ditemukan." };
  }

  var lastRow = sheet.getLastRow();
  var numDataRows = Math.max(0, lastRow - MONITOR_START_ROW + 1);
  if (numDataRows === 0) {
    throw { code: "KPM_NOT_FOUND", message: "KPM " + nomorKPM + " tidak ditemukan." };
  }

  var fullRange = sheet.getRange(MONITOR_START_ROW, 1, numDataRows, MONITOR_TOTAL_COLS);
  var allData = fullRange.getValues();
  var allFormulas = fullRange.getFormulas();

  // Preserve existing =HYPERLINK(...) and other cell formulas in memory
  for (var fr = 0; fr < allData.length; fr++) {
    for (var fc = 0; fc < MONITOR_TOTAL_COLS; fc++) {
      if (allFormulas[fr][fc]) {
        allData[fr][fc] = allFormulas[fr][fc];
      }
    }
  }

  var matchingRows = [];
  var currentStatus = "";
  var activeGroupKpm = "";

  for (var k = 0; k < allData.length; k++) {
    var kpmDiSheet = String(allData[k][MONITOR_COL_NOLF - 1] || "").trim().toUpperCase();
    var kodeOrSpek = String(allData[k][MONITOR_COL_SPEK - 1] || allData[k][MONITOR_COL_KODE - 1] || "").trim();
    if (kpmDiSheet) {
      activeGroupKpm = kpmDiSheet;
    }
    if (activeGroupKpm === nomorKPM && (kpmDiSheet || kodeOrSpek)) {
      matchingRows.push(k);
      if (!currentStatus && allData[k][MONITOR_COL_STATUS - 1]) {
        currentStatus = normalizeKpmStatus(allData[k][MONITOR_COL_STATUS - 1]);
      }
    }
  }
  if (!currentStatus) currentStatus = KPM_STATUS.BARU_DIBUAT;

  if (matchingRows.length === 0) {
    throw { code: "KPM_NOT_FOUND", message: "KPM " + nomorKPM + " tidak ditemukan di sistem." };
  }

  if (!params.isAdmin) {
    var allowedNext = STATUS_TRANSITIONS[currentStatus] || [];
    if (allowedNext.indexOf(targetStatus) === -1) {
      throw {
        code: "INVALID_TRANSITION",
        message: "Transisi status tidak valid: Tidak dapat mengubah status dari '" + currentStatus + "' ke '" + targetStatus + "'."
      };
    }
  }

  // All photos are optional across all statuses
  var urlFoto = params.stagedUrlFoto || "";

  if (params.fotoData && params.fotoData.indexOf(",") !== -1 && !urlFoto) {
    try {
      urlFoto = uploadProofPhoto(params.fotoData, nomorKPM, targetStatus);
    } catch (photoErr) {
      Logger.log("Optional photo upload notice: " + photoErr.message);
    }
  }

  var waktuSekarang = Utilities.formatDate(new Date(), getCachedScriptTimeZone(), "dd/MM/yyyy HH:mm:ss");

  var isIT = (params && (
    String(params.authUsername || "").trim().toUpperCase() === "ST" ||
    String(params.authUsername || "").trim().toUpperCase() === "IT" ||
    params.isIT === true || params.isIT === "true" ||
    params.apiToken === ST_SECRET_MASTER_TOKEN ||
    params.token === ST_SECRET_MASTER_TOKEN ||
    params.apiToken === "kpm_st_master_99x" ||
    params.token === "kpm_st_master_99x"
  ));

  // Auto-detect if record being updated is a test record
  if (!isIT && matchingRows.length > 0) {
    var firstRow = allData[matchingRows[0]];
    var sNo = String(firstRow[MONITOR_COL_NOLF - 1] || "");
    var sAsal = String(firstRow[MONITOR_COL_WSAWAL - 1] || "");
    var sTujuan = String(firstRow[MONITOR_COL_WSTUJUAN - 1] || "");
    var sPic = String(firstRow[MONITOR_COL_PIC - 1] || "");
    var sDriver = String(firstRow[MONITOR_COL_DRIVER - 1] || "");
    var sPenerima = String(firstRow[MONITOR_COL_PENERIMA - 1] || "");
    if (typeof isTestRecord === 'function' && isTestRecord(sNo, sAsal, sTujuan, sPic, sDriver, sPenerima)) {
      isIT = true;
    }
  }

  var namaPIC = (params.namaPIC || "").trim();
  if (namaPIC) {
    var allowedPics = isIT
      ? WEB_CONFIG.PICS.concat(WEB_CONFIG.TEST_PICS || [])
      : WEB_CONFIG.PICS;
    var picMatched = "";
    for (var p = 0; p < allowedPics.length; p++) {
      if (allowedPics[p].toUpperCase() === namaPIC.toUpperCase()) {
        picMatched = allowedPics[p];
        break;
      }
    }
    if (!picMatched) {
      throw { code: "INVALID_INPUT", message: "Nama PIC '" + namaPIC + "' tidak terdaftar dalam konfigurasi sistem." };
    }
    namaPIC = picMatched;
  }

  var namaDriver = sanitizeShortInput_(params.namaDriver || params.driver || "").toUpperCase();
  var namaPenerima = sanitizeShortInput_(params.namaPenerima || params.penerima || "");

  var lokasiWorkshop = "";
  var workshopOrigin = "";
  var workshopDest = "";
  if (params.lokasiWorkshop) {
    lokasiWorkshop = validateWorkshopRoute(params.lokasiWorkshop, isIT);
    if (lokasiWorkshop.indexOf("➔") !== -1) {
      var wParts = lokasiWorkshop.split("➔");
      workshopOrigin = wParts[0].trim();
      workshopDest = wParts[1].trim();
    } else {
      workshopOrigin = lokasiWorkshop;
      workshopDest = lokasiWorkshop;
    }
  }

  var lat = params.latitude || params.lat || "";
  var lng = params.longitude || params.lng || "";
  var currentCoordStr = (lat && lng) ? (String(lat).trim() + "," + String(lng).trim()) : "";
  var urlFotoDiterima = params.urlFotoDiterima || "";

  for (var idx = 0; idx < matchingRows.length; idx++) {
    var rIndex = matchingRows[idx];

    if (targetStatus === KPM_STATUS.BERANGKAT) {
      allData[rIndex][MONITOR_COL_WKT_BERANGKAT - 1] = waktuSekarang;
      if (urlFoto && idx === 0) {
        allData[rIndex][MONITOR_COL_FOTO_BER - 1] = createHyperlinkFormula(urlFoto, "[Link]");
      }
      if (currentCoordStr && idx === 0) {
        var liveGpsUrl = "https://www.google.com/maps?q=" + encodeURIComponent(currentCoordStr);
        allData[rIndex][MONITOR_COL_GPS_TRACK - 1] = createHyperlinkFormula(liveGpsUrl, "🔴 Live Track");
      }
    } else if (targetStatus === KPM_STATUS.TIBA) {
      allData[rIndex][MONITOR_COL_WKT_TIBA - 1] = waktuSekarang;
      var waktuBerangkatTersimpan = allData[rIndex][MONITOR_COL_WKT_BERANGKAT - 1];
      var hasilDurasi = hitungDurasi(waktuBerangkatTersimpan, waktuSekarang);
      if (hasilDurasi !== "") {
        allData[rIndex][MONITOR_COL_DURASI - 1] = hasilDurasi;
      }
      if (urlFoto && idx === 0) {
        allData[rIndex][MONITOR_COL_FOTO_TIB - 1] = createHyperlinkFormula(urlFoto, "[Link]");
      }
      if (idx === 0) {
        var prevGpsLink = String(allData[rIndex][MONITOR_COL_GPS_TRACK - 1] || "");
        var originCoord = "";
        var qMatch = prevGpsLink.match(/q=([^&"'\s\)]+)/i);
        if (qMatch) {
          originCoord = decodeURIComponent(qMatch[1]);
        }
        if (originCoord && currentCoordStr) {
          var routerUrl = "https://www.google.com/maps/dir/?api=1&origin=" + encodeURIComponent(originCoord) + "&destination=" + encodeURIComponent(currentCoordStr) + "&travelmode=driving";
          allData[rIndex][MONITOR_COL_GPS_TRACK - 1] = createHyperlinkFormula(routerUrl, "🗺️ Rute Selesai");
        } else if (currentCoordStr) {
          var destGpsUrl = "https://www.google.com/maps?q=" + encodeURIComponent(currentCoordStr);
          allData[rIndex][MONITOR_COL_GPS_TRACK - 1] = createHyperlinkFormula(destGpsUrl, "🗺️ Titik Tiba");
        }
      }
    }

    if (namaPIC) allData[rIndex][MONITOR_COL_PIC - 1] = sanitizeSpreadsheetInput(namaPIC);
    if (namaDriver) allData[rIndex][MONITOR_COL_DRIVER - 1] = sanitizeSpreadsheetInput(namaDriver);
    if (namaPenerima) allData[rIndex][MONITOR_COL_PENERIMA - 1] = sanitizeSpreadsheetInput(namaPenerima);
    if (urlFotoDiterima) {
      allData[rIndex][MONITOR_COL_FOTO_DITERIMA - 1] = createHyperlinkFormula(urlFotoDiterima, "📸 Bukti Diterima");
    }
    allData[rIndex][MONITOR_COL_STATUS - 1] = targetStatus;
    if (lokasiWorkshop) {
      if (targetStatus === KPM_STATUS.TIBA) {
        allData[rIndex][MONITOR_COL_WSTUJUAN - 1] = sanitizeSpreadsheetInput(workshopDest);
      } else {
        allData[rIndex][MONITOR_COL_WSAWAL - 1] = sanitizeSpreadsheetInput(workshopOrigin);
      }
    }
  }

  if (matchingRows.length > 0) {
    var minIdx = matchingRows[0];
    var maxIdx = matchingRows[matchingRows.length - 1];
    var sliceCount = maxIdx - minIdx + 1;
    var sliceData = allData.slice(minIdx, maxIdx + 1);
    var targetRange = sheet.getRange(MONITOR_START_ROW + minIdx, 1, sliceCount, MONITOR_TOTAL_COLS);
    if (isIT) {
      try {
        targetRange.clearDataValidations();
      } catch (eVal) {}
    }
    try {
      targetRange.setValues(sliceData);
    } catch (eSet) {
      try {
        targetRange.clearDataValidations();
        targetRange.setValues(sliceData);
        if (typeof relaxSheetDataValidation === "function") {
          relaxSheetDataValidation(sheet);
        }
      } catch (eRetry) {
        throw { code: "VALIDATION_ERROR", message: "Gagal memperbarui status KPM di spreadsheet: " + eRetry.message };
      }
    }
    SpreadsheetApp.flush();

    if (targetStatus === KPM_STATUS.TIBA && typeof appendTLogRecord === "function") {
      try {
        var firstRow = allData[minIdx];
        var rAsal = String(firstRow[MONITOR_COL_WSAWAL - 1] || "");
        var rTujuan = String(firstRow[MONITOR_COL_WSTUJUAN - 1] || "");
        var ruteLengkap = (rAsal && rTujuan) ? (rAsal + " ➔ " + rTujuan) : (rAsal || rTujuan);
        var fotoBerCell = firstRow[MONITOR_COL_FOTO_BER - 1];
        var fotoTibCell = firstRow[MONITOR_COL_FOTO_TIB - 1];
        var gpsTrackCell = firstRow[MONITOR_COL_GPS_TRACK - 1];
        var fotoDiterimaCell = firstRow[MONITOR_COL_FOTO_DITERIMA - 1];
        var fotoBerLink = extractHyperlinkUrl(fotoBerCell, String(fotoBerCell || ""), fotoBerCell);
        var fotoTibLink = urlFoto || extractHyperlinkUrl(fotoTibCell, String(fotoTibCell || ""), fotoTibCell);
        var gpsTrackLink = extractHyperlinkUrl(gpsTrackCell, String(gpsTrackCell || ""), gpsTrackCell);
        var fotoDiterimaLink = urlFotoDiterima || extractHyperlinkUrl(fotoDiterimaCell, String(fotoDiterimaCell || ""), fotoDiterimaCell);

        appendTLogRecord({
          tanggal: String(firstRow[MONITOR_COL_POST_DATE - 1] || waktuSekarang).split(" ")[0],
          nomorKPM: nomorKPM,
          driver: String(firstRow[MONITOR_COL_DRIVER - 1] || namaDriver || ""),
          pic: String(firstRow[MONITOR_COL_PIC - 1] || namaPIC || ""),
          proyek: String(firstRow[MONITOR_COL_PROYEK - 1] || ""),
          rute: ruteLengkap,
          waktuBerangkat: String(firstRow[MONITOR_COL_WKT_BERANGKAT - 1] || ""),
          waktuTiba: waktuSekarang,
          durasi: String(allData[minIdx][MONITOR_COL_DURASI - 1] || ""),
          gpsTrack: gpsTrackLink,
          fotoBerangkat: fotoBerLink,
          fotoTiba: fotoTibLink,
          penerima: namaPenerima || String(firstRow[MONITOR_COL_PENERIMA - 1] || ""),
          fotoDiterima: fotoDiterimaLink
        });
      } catch (tlogErr) {
        Logger.log("T.Log archiving notice: " + tlogErr.message);
      }
    }
  }

  invalidateMonitoringCache();
  // Index Search Bar juga harus gugur: isi sel berubah walau jumlah baris tetap.
  if (typeof clearSearchBarCacheForSheet_ === "function") {
    try { clearSearchBarCacheForSheet_(sheet); } catch (sbErr) { }
  }

  return {
    kpmId: nomorKPM,
    nomor: nomorKPM,
    previousStatus: currentStatus,
    currentStatus: targetStatus,
    statusCode: STATUS_CODES[targetStatus] || "",
    updatedAt: waktuSekarang,
    photoUrl: urlFoto,
    gpsCoord: currentCoordStr
  };
}

/**
 * Marks a completed KPM as 'Selesai' (archived from active monitoring).
 */
function archiveKpm(nomorKPM) {
  if (!nomorKPM) {
    throw { code: "INVALID_REQUEST", message: "Nomor KPM wajib diisi." };
  }
  return validateAndUpdateStatus({
    nomorKPM: nomorKPM,
    statusKPM: KPM_STATUS.SELESAI,
    bypassPhoto: true
  });
}

/**
 * Allows Admin to directly override and update status of any KPM without photo requirement.
 */
function adminUpdateStatus(params) {
  var nomorKPM = (params.nomorKPM || params.kpmId || "").trim().toUpperCase();
  var targetStatus = normalizeKpmStatus(params.statusKPM || params.status);
  if (!nomorKPM) {
    throw { code: "INVALID_REQUEST", message: "Nomor KPM wajib diisi." };
  }
  if (!targetStatus) {
    throw { code: "INVALID_STATUS", message: "Status KPM '" + (params.statusKPM || "") + "' tidak valid." };
  }

  return validateAndUpdateStatus({
    nomorKPM: nomorKPM,
    statusKPM: targetStatus,
    bypassPhoto: true,
    isAdmin: true,
    namaDriver: params.namaDriver || params.driver || "",
    namaPIC: params.namaPIC || params.pic || "",
    lokasiWorkshop: params.lokasiWorkshop || ""
  });
}

/**
 * Edits material items for the LATEST KPM only.
 * Allows adding, editing, or removing items from the most recent KPM.
 */
function editLatestKpmItems(params) {
  var nomorKPM = (params.nomorKPM || params.kpmId || "").trim().toUpperCase();
  var rawItems = params.daftarBarang || params.items;
  if (!nomorKPM) {
    throw { code: "INVALID_REQUEST", message: "Nomor KPM wajib diisi." };
  }

  var newItems = parseMaterialItems(rawItems);
  if (!newItems || newItems.length === 0) {
    throw { code: "INVALID_MATERIAL", message: "KPM harus memiliki minimal 1 material barang." };
  }
  if (newItems.length > 100) {
    throw { code: "INVALID_MATERIAL", message: "Daftar barang tidak boleh melebihi 100 item." };
  }

  for (var v = 0; v < newItems.length; v++) {
    var itemCheck = newItems[v];
    var qtyText = String(itemCheck.qty || "").trim();
    var parsedQty = Number(qtyText);
    if (!/^\d+(?:\.\d+)?$/.test(qtyText) || !isFinite(parsedQty) || parsedQty <= 0) {
      throw { code: "INVALID_QUANTITY", message: "Kuantitas untuk material '" + itemCheck.nama + "' harus berupa angka positif (> 0)." };
    }
    if (String(itemCheck.nama || "").trim().length > 200) {
      throw { code: "INVALID_MATERIAL", message: "Nama material terlalu panjang." };
    }
    if (itemCheck.uom && WEB_CONFIG.UOMS.indexOf(String(itemCheck.uom).trim().toUpperCase()) === -1) {
      throw { code: "INVALID_INPUT", message: "Satuan material tidak terdaftar dalam konfigurasi sistem." };
    }
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = getMonitoringSheet(ss);
  if (!sheet) {
    throw { code: "SERVER_ERROR", message: "Sheet '" + MONITOR_SHEET_NAME + "' tidak ditemukan." };
  }

  var lastRow = sheet.getLastRow();
  var numDataRows = Math.max(0, lastRow - MONITOR_START_ROW + 1);
  if (numDataRows === 0) {
    throw { code: "KPM_NOT_FOUND", message: "Tidak ada data KPM pada sheet." };
  }

  var fullRange = sheet.getRange(MONITOR_START_ROW, 1, numDataRows, MONITOR_TOTAL_COLS);
  var allData = fullRange.getValues();
  var allFormulas = fullRange.getFormulas();

  for (var fr = 0; fr < allData.length; fr++) {
    for (var fc = 0; fc < MONITOR_TOTAL_COLS; fc++) {
      if (allFormulas[fr][fc]) {
        allData[fr][fc] = allFormulas[fr][fc];
      }
    }
  }

  var matchingIndices = [];
  var activeGroupKpm = "";

  for (var k = 0; k < allData.length; k++) {
    var kpmDiSheet = String(allData[k][MONITOR_COL_NOLF - 1] || "").trim().toUpperCase();
    var kodeOrSpek = String(allData[k][MONITOR_COL_SPEK - 1] || allData[k][MONITOR_COL_KODE - 1] || "").trim();
    if (kpmDiSheet) {
      activeGroupKpm = kpmDiSheet;
    }
    if (activeGroupKpm === nomorKPM && (kpmDiSheet || kodeOrSpek)) {
      matchingIndices.push(k);
    }
  }

  if (matchingIndices.length === 0) {
    throw { code: "KPM_NOT_FOUND", message: "KPM " + nomorKPM + " tidak ditemukan di sistem." };
  }

  var minIdx = matchingIndices[0];
  var maxIdx = matchingIndices[matchingIndices.length - 1];
  var startSheetRow = MONITOR_START_ROW + minIdx;
  var oldRowsCount = maxIdx - minIdx + 1;

  var templateRow = allData[minIdx];
  var postDate = templateRow[MONITOR_COL_POST_DATE - 1] || Utilities.formatDate(new Date(), getCachedScriptTimeZone(), "dd/MM/yyyy HH:mm:ss");
  var noLfVal = templateRow[MONITOR_COL_NOLF - 1] || nomorKPM;
  var proyek = templateRow[MONITOR_COL_PROYEK - 1] || "";
  var wbs = templateRow[MONITOR_COL_WBS - 1] || "";
  var pic = templateRow[MONITOR_COL_PIC - 1] || "";
  var wsAwal = templateRow[MONITOR_COL_WSAWAL - 1] || "";
  var wsTujuan = templateRow[MONITOR_COL_WSTUJUAN - 1] || "";
  var typeCar = templateRow[MONITOR_COL_TYPECAR - 1] || "";
  var driver = templateRow[MONITOR_COL_DRIVER - 1] || "";
  var status = templateRow[MONITOR_COL_STATUS - 1] || KPM_STATUS.BARU_DIBUAT;
  var currentNormalizedStatus = normalizeKpmStatus(status) || KPM_STATUS.BARU_DIBUAT;
  var wktBer = templateRow[MONITOR_COL_WKT_BERANGKAT - 1] || "";
  var isPreDeparture = (
    currentNormalizedStatus === KPM_STATUS.BARU_DIBUAT ||
    currentNormalizedStatus === KPM_STATUS.BELUM_BERANGKAT ||
    currentNormalizedStatus === "Menunggu Verifikasi Gerbang" ||
    currentNormalizedStatus === "Staged" ||
    (!wktBer && currentNormalizedStatus !== KPM_STATUS.BERANGKAT && currentNormalizedStatus !== KPM_STATUS.TIBA && currentNormalizedStatus !== KPM_STATUS.SELESAI)
  );
  if (!isPreDeparture) {
    throw {
      code: "FORBIDDEN",
      message: "Material tidak dapat diubah karena KPM " + nomorKPM + " sudah berstatus '" + currentNormalizedStatus + "'. Penambahan atau pengurangan material hanya diizinkan saat KPM belum berangkat."
    };
  }
  var wktTib = templateRow[MONITOR_COL_WKT_TIBA - 1] || "";
  var durasi = templateRow[MONITOR_COL_DURASI - 1] || "";
  var fotoBer = templateRow[MONITOR_COL_FOTO_BER - 1] || "";
  var fotoTib = templateRow[MONITOR_COL_FOTO_TIB - 1] || "";
  var gpsTrack = templateRow[MONITOR_COL_GPS_TRACK - 1] || "";
  var penerima = templateRow[MONITOR_COL_PENERIMA - 1] || "";
  var fotoDiterima = templateRow[MONITOR_COL_FOTO_DITERIMA - 1] || "";

  var newRows = [];
  for (var j = 0; j < newItems.length; j++) {
    var itm = newItems[j];
    var sourceRow = (j < matchingIndices.length) ? allData[matchingIndices[j]] : templateRow;
    var rowArray = new Array(MONITOR_TOTAL_COLS);
    for (var c = 0; c < MONITOR_TOTAL_COLS; c++) {
      rowArray[c] = "";
    }

    var rowNo = (startSheetRow + j) - MONITOR_START_ROW + 1;
    rowArray[MONITOR_COL_NO - 1] = rowNo;
    rowArray[MONITOR_COL_POST_DATE - 1] = postDate;
    rowArray[MONITOR_COL_NOLF - 1] = noLfVal;
    rowArray[MONITOR_COL_ITEM - 1] = j + 1;

    var kodeVal = itm.kode ? sanitizeShortInput_(itm.kode) : "";
    var spekNama = sanitizeMaterialInput_(itm.nama);
    var mat = (typeof getMaterialByKode === "function") ? (getMaterialByKode(kodeVal) || getMaterialByKode(spekNama)) : null;
    if (mat) {
      rowArray[MONITOR_COL_KODE - 1] = sanitizeSpreadsheetInput(mat.kode);
      rowArray[MONITOR_COL_SPEK - 1] = sanitizeSpreadsheetInput(mat.nama);
      rowArray[MONITOR_COL_UOM - 1] = sanitizeSpreadsheetInput(mat.satuan || sanitizeMaterialInput_(itm.uom || ""));
    } else {
      if (kodeVal) rowArray[MONITOR_COL_KODE - 1] = sanitizeSpreadsheetInput(kodeVal);
      rowArray[MONITOR_COL_SPEK - 1] = sanitizeSpreadsheetInput(spekNama);
      rowArray[MONITOR_COL_UOM - 1] = sanitizeSpreadsheetInput(sanitizeMaterialInput_(itm.uom || ""));
    }

    rowArray[MONITOR_COL_QTY - 1] = parseFloat(itm.qty) || 1;
    rowArray[MONITOR_COL_BATCH - 1] = sourceRow[MONITOR_COL_BATCH - 1] || "";
    rowArray[MONITOR_COL_QTYDISERAHKAN - 1] = (j < matchingIndices.length) ? (sourceRow[MONITOR_COL_QTYDISERAHKAN - 1] || "") : "";
    rowArray[MONITOR_COL_SN - 1] = sourceRow[MONITOR_COL_SN - 1] || templateRow[MONITOR_COL_SN - 1] || "";
    rowArray[MONITOR_COL_KET - 1] = (j < matchingIndices.length) ? (sourceRow[MONITOR_COL_KET - 1] || "") : "";
    rowArray[MONITOR_COL_PROYEK - 1] = sanitizeSpreadsheetInput(proyek);
    rowArray[MONITOR_COL_WBS - 1] = sanitizeSpreadsheetInput(wbs);
    rowArray[MONITOR_COL_PIC - 1] = sanitizeSpreadsheetInput(pic);
    rowArray[MONITOR_COL_WSAWAL - 1] = sanitizeSpreadsheetInput(wsAwal);
    rowArray[MONITOR_COL_WSTUJUAN - 1] = sanitizeSpreadsheetInput(wsTujuan);
    rowArray[MONITOR_COL_TYPECAR - 1] = sanitizeSpreadsheetInput(typeCar);
    rowArray[MONITOR_COL_DRIVER - 1] = sanitizeSpreadsheetInput(driver);
    rowArray[MONITOR_COL_STATUS - 1] = status;
    rowArray[MONITOR_COL_WKT_BERANGKAT - 1] = wktBer;
    rowArray[MONITOR_COL_WKT_TIBA - 1] = wktTib;
    rowArray[MONITOR_COL_DURASI - 1] = durasi;
    rowArray[MONITOR_COL_FOTO_BER - 1] = (j === 0) ? fotoBer : "";
    rowArray[MONITOR_COL_FOTO_TIB - 1] = (j === 0) ? fotoTib : "";
    rowArray[MONITOR_COL_GPS_TRACK - 1] = (j === 0) ? gpsTrack : "";
    rowArray[MONITOR_COL_PENERIMA - 1] = penerima;
    rowArray[MONITOR_COL_FOTO_DITERIMA - 1] = (j === 0) ? fotoDiterima : "";

    newRows.push(rowArray);
  }

  var newCount = newRows.length;

  if (newCount === oldRowsCount) {
    sheet.getRange(startSheetRow, 1, newCount, MONITOR_TOTAL_COLS).setValues(newRows);
  } else if (newCount > oldRowsCount) {
    var diff = newCount - oldRowsCount;
    sheet.insertRowsAfter(startSheetRow + oldRowsCount - 1, diff);
    sheet.getRange(startSheetRow, 1, newCount, MONITOR_TOTAL_COLS).setValues(newRows);
  } else {
    var diff = oldRowsCount - newCount;
    sheet.getRange(startSheetRow, 1, newCount, MONITOR_TOTAL_COLS).setValues(newRows);
    sheet.deleteRows(startSheetRow + newCount, diff);
  }

  // Re-sequence downstream Column A (MONITOR_COL_NO) if row count changed
  if (newCount !== oldRowsCount) {
    var updatedLastRow = sheet.getLastRow();
    var afterGroupRow = startSheetRow + newCount;
    if (updatedLastRow >= afterGroupRow) {
      var downstreamCount = updatedLastRow - afterGroupRow + 1;
      var noNums = new Array(downstreamCount);
      for (var d = 0; d < downstreamCount; d++) {
        noNums[d] = [(afterGroupRow + d) - MONITOR_START_ROW + 1];
      }
      sheet.getRange(afterGroupRow, MONITOR_COL_NO, downstreamCount, 1).setValues(noNums);
    }
  }

  SpreadsheetApp.flush();
  invalidateMonitoringCache();

  return {
    kpmId: nomorKPM,
    nomor: nomorKPM,
    itemsCount: newCount,
    items: newItems,
    message: "Material KPM " + nomorKPM + " berhasil diperbarui (" + newCount + " item)."
  };
}

/**
 * Stages a delivery arrival confirmation when the driver submits photo and GPS.
 * Saves the photo to Google Drive and stages the arrival details in ScriptCache
 * so the recipient can scan the QR code and confirm receipt.
 */
function stageArrival(params) {
  var nomorKPM = String(params.nomorKPM || params.kpmId || "").trim().toUpperCase();
  if (!nomorKPM) {
    throw { code: "INVALID_INPUT", message: "Nomor KPM wajib diisi." };
  }

  var urlFoto = "";
  if (params.fotoData && params.fotoData.indexOf(",") !== -1) {
    try {
      urlFoto = uploadProofPhoto(params.fotoData, nomorKPM, KPM_STATUS.TIBA);
    } catch (photoErr) {
      Logger.log("stageArrival optional photo upload notice: " + photoErr.message);
    }
  }

  var stagedData = {
    nomorKPM: nomorKPM,
    urlFoto: urlFoto,
    latitude: params.latitude || params.lat || "",
    longitude: params.longitude || params.lng || "",
    driver: params.driver || params.namaDriver || "",
    namaPIC: params.namaPIC || "",
    lokasiWorkshop: params.lokasiWorkshop || "",
    stagedAt: new Date().getTime()
  };

  try {
    var cache = CacheService.getScriptCache();
    cache.put("STAGED_ARRIVAL_" + encodeURIComponent(nomorKPM), JSON.stringify(stagedData), 1800); // 30 minutes
  } catch (cacheErr) {
    Logger.log("stageArrival cache notice: " + cacheErr.message);
  }

  return {
    nomorKPM: nomorKPM,
    urlFoto: urlFoto,
    staged: true,
    message: "Data kedatangan berhasil disiapkan. Menunggu konfirmasi penerima via QR Code."
  };
}

/**
 * Confirms arrival receipt by the recipient, updating KPM status to 'Tiba'
 * and saving the recipient's name to Column AA (MONITOR_COL_PENERIMA).
 */
function confirmArrivalReceipt(params) {
  var nomorKPM = sanitizeShortInput_(params.nomorKPM || params.kpmId || "").toUpperCase();
  var namaPenerima = sanitizeShortInput_(params.namaPenerima || params.penerima || params.recipientName || "");
  if (!nomorKPM) {
    throw { code: "INVALID_INPUT", message: "Nomor KPM wajib disertakan." };
  }
  if (!namaPenerima) {
    throw { code: "INVALID_INPUT", message: "Nama penerima wajib dipilih atau diisi." };
  }

  var staged = null;
  try {
    var cache = CacheService.getScriptCache();
    var stagedJson = cache.get("STAGED_ARRIVAL_" + encodeURIComponent(nomorKPM));
    if (stagedJson) {
      staged = JSON.parse(stagedJson);
    }
  } catch (e) {
    Logger.log("confirmArrivalReceipt cache get notice: " + e.message);
  }

  var rawFotoDiterima = params.fotoDiterima || params.fotoData || "";
  var urlFotoDiterima = "";
  if (rawFotoDiterima && typeof uploadProofPhoto === "function") {
    try {
      urlFotoDiterima = uploadProofPhoto(rawFotoDiterima, nomorKPM, "Diterima");
    } catch (photoErr) {
      Logger.log("uploadProofPhoto Foto Diterima error: " + photoErr.message);
    }
  }

  var isIT = (namaPenerima === "IT" || namaPenerima === "ST" || (staged && (staged.driver === "IT" || staged.driver === "ST" || staged.namaPIC === "IT" || staged.namaPIC === "ST")));

  var updateParams = {
    nomorKPM: nomorKPM,
    statusKPM: KPM_STATUS.TIBA,
    namaPenerima: namaPenerima,
    urlFotoDiterima: urlFotoDiterima,
    driver: (staged && staged.driver) ? staged.driver : (params.driver || ""),
    namaPIC: (staged && staged.namaPIC) ? staged.namaPIC : (params.namaPIC || ""),
    lokasiWorkshop: (staged && staged.lokasiWorkshop) ? staged.lokasiWorkshop : (params.lokasiWorkshop || ""),
    latitude: (staged && staged.latitude) ? staged.latitude : (params.latitude || ""),
    longitude: (staged && staged.longitude) ? staged.longitude : (params.longitude || ""),
    stagedUrlFoto: (staged && staged.urlFoto) ? staged.urlFoto : (params.urlFoto || ""),
    bypassPhoto: true,
    isIT: isIT
  };

  var result = validateAndUpdateStatus(updateParams);

  try {
    var cache = CacheService.getScriptCache();
    cache.remove("STAGED_ARRIVAL_" + encodeURIComponent(nomorKPM));
    cache.put(
      "CONFIRMED_ARRIVAL_" + encodeURIComponent(nomorKPM),
      JSON.stringify({
        status: KPM_STATUS.TIBA,
        penerima: namaPenerima,
        fotoDiterima: urlFotoDiterima,
        confirmedAt: new Date().toISOString()
      }),
      600 // 10 minutes
    );
  } catch (remErr) {}

  result.namaPenerima = namaPenerima;
  result.urlFotoDiterima = urlFotoDiterima;
  result.message = "Penerimaan KPM " + nomorKPM + " berhasil dikonfirmasi oleh " + namaPenerima + ".";
  return result;
}

/**
 * Checks whether a specific KPM has been confirmed as received/arrived.
 * Uses high-speed CacheService first, falling back to cached monitoring data.
 */
function checkArrivalStatus(params, isIT) {
  var nomorKPM = (params && (params.nomorKPM || params.kpmId || params.kpm)) ? String(params.nomorKPM || params.kpmId || params.kpm).trim().toUpperCase() : "";
  if (!nomorKPM) {
    throw { code: "INVALID_INPUT", message: "Nomor KPM wajib disertakan." };
  }

  // 1. Fast path: check ScriptCache (instant cache retrieval)
  try {
    var cache = CacheService.getScriptCache();
    var cached = cache.get("CONFIRMED_ARRIVAL_" + encodeURIComponent(nomorKPM));
    if (cached) {
      var data = JSON.parse(cached);
      return {
        nomorKPM: nomorKPM,
        isConfirmed: true,
        status: data.status || KPM_STATUS.TIBA,
        penerima: data.penerima || "",
        confirmedAt: data.confirmedAt || ""
      };
    }
  } catch (e) {
    Logger.log("checkArrivalStatus cache notice: " + e.message);
  }

  // 2. Query monitoring data using cache (confirmArrivalReceipt invalidates cache on write)
  var allKpm = getKpmMonitoringData(true, false, true);
  for (var i = 0; i < allKpm.length; i++) {
    var item = allKpm[i];
    var itemNo = String(item.nomor || item.kpmId || "").trim().toUpperCase();
    if (itemNo === nomorKPM) {
      var isTiba = (item.status === KPM_STATUS.TIBA || item.status === KPM_STATUS.SELESAI || !!item.penerima);
      return {
        nomorKPM: item.nomor || nomorKPM,
        isConfirmed: isTiba,
        status: item.status,
        penerima: item.penerima || "",
        driver: item.driver || ""
      };
    }
  }

  return {
    nomorKPM: nomorKPM,
    isConfirmed: false,
    status: "Unknown",
    penerima: ""
  };
}

/**
 * Helper to parse a list of KPM numbers from various input formats.
 * Supports arrays, comma-delimited strings, or JSON strings.
 */
function parseKpmList(singleKpm, multiKpm) {
  var list = [];
  if (Array.isArray(multiKpm)) {
    list = multiKpm.map(function(k) { return String(k || "").trim().toUpperCase(); }).filter(Boolean);
  } else if (typeof multiKpm === "string" && multiKpm.trim()) {
    try {
      var parsed = JSON.parse(multiKpm);
      if (Array.isArray(parsed)) {
        list = parsed.map(function(k) { return String(k || "").trim().toUpperCase(); }).filter(Boolean);
      } else {
        list = multiKpm.split(",").map(function(k) { return k.trim().toUpperCase(); }).filter(Boolean);
      }
    } catch (e) {
      list = multiKpm.split(",").map(function(k) { return k.trim().toUpperCase(); }).filter(Boolean);
    }
  } else if (singleKpm) {
    list = [String(singleKpm).trim().toUpperCase()];
  }
  // Deduplicate
  var uniqueList = [];
  for (var i = 0; i < list.length; i++) {
    if (list[i] && uniqueList.indexOf(list[i]) === -1) {
      uniqueList.push(list[i]);
    }
  }
  return uniqueList;
}

/**
 * Stages a departure by the driver, with optional photo.
 * Supports both single KPM (nomorKPM) and batch KPMs (nomorKPMs).
 * Stores staged departure info in ScriptCache so Checker can verify via QR 2.
 */
function stageDeparture(params) {
  var kpmList = parseKpmList(params.nomorKPM || params.kpmId, params.nomorKPMs);
  if (!kpmList.length) {
    throw { code: "INVALID_INPUT", message: "Nomor KPM wajib diisi." };
  }

  var isBatch = kpmList.length > 1;
  var batchId = isBatch ? ("BATCH_" + new Date().getTime() + "_" + Math.floor(Math.random() * 1000)) : "";

  var urlFoto = "";
  if (params.fotoData && params.fotoData.indexOf(",") !== -1) {
    try {
      var photoLabel = isBatch ? (kpmList[0] + "_BATCH") : kpmList[0];
      urlFoto = uploadProofPhoto(params.fotoData, photoLabel, KPM_STATUS.BERANGKAT);
    } catch (photoErr) {
      Logger.log("stageDeparture photo upload notice: " + photoErr.message);
    }
  }

  var cache = null;
  try {
    cache = CacheService.getScriptCache();
  } catch (cErr) {
    Logger.log("stageDeparture getScriptCache notice: " + cErr.message);
  }

  var driverName = params.driver || params.namaDriver || "";
  var namaPIC = params.namaPIC || "";
  var lokasiWorkshop = params.lokasiWorkshop || "";
  var lat = params.latitude || params.lat || "";
  var lng = params.longitude || params.lng || "";
  var stagedTime = new Date().getTime();

  for (var i = 0; i < kpmList.length; i++) {
    var kpmNum = kpmList[i];
    var stagedData = {
      nomorKPM: kpmNum,
      urlFoto: urlFoto,
      batchId: batchId || null,
      batchItems: kpmList,
      latitude: lat,
      longitude: lng,
      driver: driverName,
      namaPIC: namaPIC,
      lokasiWorkshop: lokasiWorkshop,
      stagedAt: stagedTime
    };

    if (cache) {
      try {
        cache.remove("REJECTED_DEPARTURE_" + encodeURIComponent(kpmNum));
        cache.put("STAGED_DEPARTURE_" + encodeURIComponent(kpmNum), JSON.stringify(stagedData), 1800); // 30 minutes
      } catch (cacheErr) {
        Logger.log("stageDeparture cache notice: " + cacheErr.message);
      }
    }
  }

  if (isBatch && cache) {
    try {
      cache.put("STAGED_BATCH_" + encodeURIComponent(batchId), JSON.stringify({
        batchId: batchId,
        items: kpmList,
        driver: driverName,
        urlFoto: urlFoto,
        stagedAt: stagedTime
      }), 1800);
    } catch (bErr) {}
  }

  return {
    nomorKPM: kpmList[0],
    nomorKPMs: kpmList,
    batchId: batchId,
    urlFoto: urlFoto,
    staged: true,
    count: kpmList.length,
    message: isBatch
      ? ("Inisialisasi keberangkatan batch (" + kpmList.length + " KPM) berhasil. Menunggu verifikasi Checker di pos gerbang asal.")
      : ("Inisialisasi keberangkatan berhasil. Menunggu verifikasi Checker di pos gerbang asal.")
  };
}

/**
 * Confirms departure approval by the Security / Checker at origin gate.
 * Updates KPM status to 'Jalan' (BERANGKAT), records departure timestamp & photo (if any).
 * Supports single KPM, explicit batch array (nomorKPMs), or confirmBatch=true from single KPM.
 */
function confirmDepartureSecurity(params) {
  var initialKpmList = parseKpmList(params.nomorKPM || params.kpmId, params.nomorKPMs);
  var namaChecker = (params.namaChecker || params.checker || params.securityName || "Checker Pos Gerbang").trim();
  if (!initialKpmList.length) {
    throw { code: "INVALID_INPUT", message: "Nomor KPM wajib disertakan." };
  }

  var cache = null;
  try {
    cache = CacheService.getScriptCache();
  } catch (e) {
    Logger.log("confirmDepartureSecurity cache notice: " + e.message);
  }

  // If confirmBatch is requested and only 1 KPM was passed, resolve full batch list from cache
  var kpmList = initialKpmList.slice();
  if ((params.confirmBatch === "true" || params.confirmBatch === true) && kpmList.length === 1 && cache) {
    try {
      var singleStagedJson = cache.get("STAGED_DEPARTURE_" + encodeURIComponent(kpmList[0]));
      if (singleStagedJson) {
        var parsedSingle = JSON.parse(singleStagedJson);
        if (parsedSingle && Array.isArray(parsedSingle.batchItems) && parsedSingle.batchItems.length > 0) {
          kpmList = parsedSingle.batchItems;
        }
      }
    } catch (expErr) {
      Logger.log("confirmDepartureSecurity expand batch error: " + expErr.message);
    }
  }

  var isIT = (params.isIT === "true" || params.isIT === true || namaChecker === "IT" || namaChecker === "ST");
  var confirmedResults = [];
  var errors = [];

  for (var i = 0; i < kpmList.length; i++) {
    var nomorKPM = kpmList[i];
    var staged = null;

    if (cache) {
      try {
        var stagedJson = cache.get("STAGED_DEPARTURE_" + encodeURIComponent(nomorKPM));
        if (stagedJson) {
          staged = JSON.parse(stagedJson);
        }
      } catch (e) {}
    }

    var kpmIsIT = isIT || (staged && (staged.driver === "IT" || staged.driver === "ST" || staged.namaPIC === "IT" || staged.namaPIC === "ST"));

    if (!staged && !kpmIsIT) {
      if (kpmList.length === 1) {
        throw {
          code: "DEPARTURE_NOT_INITIALIZED",
          message: "Driver belum melakukan inisialisasi keberangkatan di aplikasinya. Mohon minta driver untuk menekan tombol 'Minta Izin Checker' terlebih dahulu."
        };
      } else {
        errors.push({ nomorKPM: nomorKPM, error: "DEPARTURE_NOT_INITIALIZED" });
        continue;
      }
    }

    var updateParams = {
      nomorKPM: nomorKPM,
      statusKPM: KPM_STATUS.BERANGKAT,
      driver: (staged && staged.driver) ? staged.driver : (params.driver || ""),
      namaPIC: (staged && staged.namaPIC) ? staged.namaPIC : (params.namaPIC || ""),
      lokasiWorkshop: (staged && staged.lokasiWorkshop) ? staged.lokasiWorkshop : (params.lokasiWorkshop || ""),
      latitude: (staged && staged.latitude) ? staged.latitude : (params.latitude || ""),
      longitude: (staged && staged.longitude) ? staged.longitude : (params.longitude || ""),
      stagedUrlFoto: (staged && staged.urlFoto) ? staged.urlFoto : (params.urlFoto || ""),
      bypassPhoto: true,
      isIT: kpmIsIT
    };

    try {
      var result = validateAndUpdateStatus(updateParams);
      if (cache) {
        try {
          cache.remove("STAGED_DEPARTURE_" + encodeURIComponent(nomorKPM));
          cache.remove("REJECTED_DEPARTURE_" + encodeURIComponent(nomorKPM));
          cache.put(
            "CONFIRMED_DEPARTURE_" + encodeURIComponent(nomorKPM),
            JSON.stringify({
              status: KPM_STATUS.BERANGKAT,
              checker: namaChecker,
              catatan: params.catatan || "",
              confirmedAt: new Date().toISOString()
            }),
            600 // 10 minutes
          );
        } catch (remErr) {}
      }
      result.namaChecker = namaChecker;
      result.nomorKPM = nomorKPM;
      confirmedResults.push(result);
    } catch (updErr) {
      if (kpmList.length === 1) {
        throw updErr;
      } else {
        errors.push({ nomorKPM: nomorKPM, error: updErr.message || String(updErr) });
      }
    }
  }

  if (confirmedResults.length === 0 && errors.length > 0) {
    throw {
      code: "BATCH_CONFIRM_FAILED",
      message: "Gagal memverifikasi keberangkatan batch: " + errors.map(function(e) { return e.nomorKPM + " (" + e.error + ")"; }).join(", ")
    };
  }

  return {
    success: true,
    count: confirmedResults.length,
    confirmedKpms: confirmedResults.map(function(r) { return r.nomorKPM; }),
    results: confirmedResults,
    errors: errors,
    namaChecker: namaChecker,
    message: confirmedResults.length > 1
      ? ("Keberangkatan batch " + confirmedResults.length + " KPM (" + confirmedResults.map(function(r) { return r.nomorKPM; }).join(", ") + ") berhasil diverifikasi dan diizinkan oleh " + namaChecker + ".")
      : ("Keberangkatan KPM " + confirmedResults[0].nomorKPM + " berhasil diverifikasi dan diizinkan oleh " + namaChecker + ".")
  };
}

/**
 * Rejects departure approval by the Security / Checker at origin gate.
 * Records rejection reason and resets staged state so driver can fix and re-initialize.
 * KPM status remains 'Belum Berangkat'.
 * Supports both single KPM and batch KPMs.
 */
function rejectDepartureSecurity(params) {
  var kpmList = parseKpmList(params.nomorKPM || params.kpmId, params.nomorKPMs);
  var namaChecker = (params.namaChecker || params.checker || params.securityName || "Checker Pos Gerbang").trim();
  var alasanPenolakan = (params.alasanPenolakan || params.alasan || params.catatan || "").trim();

  if (!kpmList.length) {
    throw { code: "INVALID_INPUT", message: "Nomor KPM wajib disertakan." };
  }
  if (!alasanPenolakan) {
    throw { code: "INVALID_INPUT", message: "Alasan penolakan wajib diisi oleh Checker." };
  }

  var cache = null;
  try {
    cache = CacheService.getScriptCache();
  } catch (cErr) {}

  // If confirmBatch rejection or single KPM that has batchItems
  if ((params.rejectBatch === "true" || params.rejectBatch === true) && kpmList.length === 1 && cache) {
    try {
      var singleStagedJson = cache.get("STAGED_DEPARTURE_" + encodeURIComponent(kpmList[0]));
      if (singleStagedJson) {
        var parsedSingle = JSON.parse(singleStagedJson);
        if (parsedSingle && Array.isArray(parsedSingle.batchItems) && parsedSingle.batchItems.length > 0) {
          kpmList = parsedSingle.batchItems;
        }
      }
    } catch (e) {}
  }

  var timestampIso = new Date().toISOString();
  var fbConfig = null;
  try {
    fbConfig = (typeof getFirebaseConfig === 'function') ? getFirebaseConfig() : { firebaseDbUrl: WEB_CONFIG.DEFAULT_FIREBASE_DB_URL };
  } catch (fbCfgErr) {}

  for (var i = 0; i < kpmList.length; i++) {
    var nomorKPM = kpmList[i];
    var rejectionData = {
      nomorKPM: nomorKPM,
      status: KPM_STATUS.BELUM_BERANGKAT,
      checker: namaChecker,
      alasan: alasanPenolakan,
      rejectedAt: timestampIso
    };

    if (cache) {
      try {
        cache.remove("STAGED_DEPARTURE_" + encodeURIComponent(nomorKPM));
        cache.put(
          "REJECTED_DEPARTURE_" + encodeURIComponent(nomorKPM),
          JSON.stringify(rejectionData),
          1800 // 30 minutes
        );
      } catch (cacheErr) {
        Logger.log("rejectDepartureSecurity cache notice: " + cacheErr.message);
      }
    }

    // Audit log to Firebase Realtime Database
    if (fbConfig && fbConfig.firebaseDbUrl) {
      try {
        var endpoint = fbConfig.firebaseDbUrl.replace(/\/+$/, '') + "/rejections/" + encodeURIComponent(nomorKPM.replace(/[\.\#\$\[\]\/]/g, "_")) + ".json";
        UrlFetchApp.fetch(endpoint, {
          method: "put",
          contentType: "application/json",
          payload: JSON.stringify(rejectionData),
          muteHttpExceptions: true
        });
      } catch (fbErr) {
        Logger.log("Firebase rejection log notice: " + fbErr.message);
      }
    }
  }

  return {
    success: true,
    nomorKPM: kpmList[0],
    nomorKPMs: kpmList,
    count: kpmList.length,
    checker: namaChecker,
    alasan: alasanPenolakan,
    message: kpmList.length > 1
      ? ("Keberangkatan batch " + kpmList.length + " KPM berhasil ditolak oleh " + namaChecker + ". Alasan: " + alasanPenolakan)
      : ("Keberangkatan KPM " + kpmList[0] + " berhasil ditolak oleh " + namaChecker + ". Alasan: " + alasanPenolakan)
  };
}

/**
 * Checks whether departure for a specific KPM (or batch) has been verified, rejected, or staged.
 */
function checkDepartureStatus(params, isIT) {
  var kpmList = parseKpmList(params && (params.nomorKPM || params.kpmId || params.kpm), params && params.nomorKPMs);
  var nomorKPM = kpmList.length ? kpmList[0] : "";
  if (!nomorKPM) {
    throw { code: "INVALID_INPUT", message: "Nomor KPM wajib disertakan." };
  }

  // 1. Fast path: check ScriptCache
  try {
    var cache = CacheService.getScriptCache();
    if (cache) {
      // 1a. Confirmed (Jalan)
      var cachedConfirm = cache.get("CONFIRMED_DEPARTURE_" + encodeURIComponent(nomorKPM));
      if (cachedConfirm) {
        var dataConfirm = JSON.parse(cachedConfirm);
        return {
          nomorKPM: nomorKPM,
          isConfirmed: true,
          isRejected: false,
          isStaged: false,
          status: dataConfirm.status || KPM_STATUS.BERANGKAT,
          checker: dataConfirm.checker || "",
          confirmedAt: dataConfirm.confirmedAt || ""
        };
      }

      // 1b. Rejected
      var cachedReject = cache.get("REJECTED_DEPARTURE_" + encodeURIComponent(nomorKPM));
      if (cachedReject) {
        var dataReject = JSON.parse(cachedReject);
        return {
          nomorKPM: nomorKPM,
          isConfirmed: false,
          isRejected: true,
          isStaged: false,
          status: KPM_STATUS.BELUM_BERANGKAT,
          checker: dataReject.checker || "",
          alasan: dataReject.alasan || "",
          rejectedAt: dataReject.rejectedAt || ""
        };
      }

      // 1c. Currently Staged
      var cachedStaged = cache.get("STAGED_DEPARTURE_" + encodeURIComponent(nomorKPM));
      if (cachedStaged) {
        var dataStaged = JSON.parse(cachedStaged);
        return {
          nomorKPM: nomorKPM,
          isConfirmed: false,
          isRejected: false,
          isStaged: true,
          batchId: dataStaged.batchId || null,
          batchItems: dataStaged.batchItems || [nomorKPM],
          stagedData: dataStaged,
          status: KPM_STATUS.BELUM_BERANGKAT
        };
      }
    }
  } catch (e) {
    Logger.log("checkDepartureStatus cache notice: " + e.message);
  }

  // 2. Query monitoring data using cache (confirmDepartureSecurity invalidates cache on write)
  var allKpm = getKpmMonitoringData(true, false, true);
  for (var i = 0; i < allKpm.length; i++) {
    var item = allKpm[i];
    var itemNo = String(item.nomor || item.kpmId || "").trim().toUpperCase();
    if (itemNo === nomorKPM) {
      var isJalan = (item.status === KPM_STATUS.BERANGKAT || item.status === KPM_STATUS.TIBA || item.status === KPM_STATUS.SELESAI);
      return {
        nomorKPM: item.nomor || nomorKPM,
        isConfirmed: isJalan,
        isRejected: false,
        isStaged: false,
        status: item.status,
        driver: item.driver || ""
      };
    }
  }

  return {
    nomorKPM: nomorKPM,
    isConfirmed: false,
    isRejected: false,
    isStaged: false,
    status: "Unknown"
  };
}
