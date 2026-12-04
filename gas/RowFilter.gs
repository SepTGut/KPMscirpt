// ============================================
// MONTH ROW FILTER / COLLAPSE ENGINE (RowFilter.gs)
// ============================================
// Menyembunyikan (collapse) seluruh baris milik SATU bulan tertua pada sheet
// monitor, lalu mengembalikannya (reverse/undo) dengan tepat.
//
// CATATAN PENTING SOAL PERFORMA PENCARIAN:
// Fitur ini BUKAN optimasi kecepatan pencarian. buildSearchIndex_() di
// SearchBar.gs membaca rentang kontigu via getRange().getDisplayValues(), dan
// getDisplayValues() tetap mengembalikan baris yang disembunyikan — jadi waktu
// pencarian tidak berubah sama sekali. Manfaat fitur ini murni UX: pandangan
// user tidak dibanjiri ribuan baris bulan lama.
//
// Jalankan manual dari Apps Script Editor:
//   - collapseOldestMonth()   -> sembunyikan bulan tertua
//   - expandCollapsedMonth()  -> batalkan (undo)
// ============================================

/**
 * Document Property yang menyimpan state lipatan aktif.
 * Disimpan per-dokumen sehingga bertahan setelah spreadsheet ditutup.
 */
var COLLAPSED_MONTH_STATE_KEY = 'COLLAPSED_MONTH_RANGES_V1';

var _MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

// ============================================
// DATE NORMALIZATION
// ============================================

/**
 * Menormalkan isi sel kolom B (POST DATE) menjadi kunci bulan numerik.
 *
 * Sheet ini menyimpan Post Date dalam DUA bentuk berbeda tergantung penulisnya:
 *   1. Objek Date asli          -> DummyData.gs menulis `ctx.today` (Date)
 *   2. String "dd/MM/yyyy ..."  -> KpmAction.gs menulis
 *                                  Utilities.formatDate(..., "dd/MM/yyyy HH:mm:ss")
 * Keduanya wajib dikenali, kalau tidak penentuan bulan tertua akan salah.
 *
 * @param {*} value Nilai mentah sel.
 * @return {{key: number, year: number, month: number}|null}
 *         `key` = year * 12 + (month - 1) sehingga perbandingan bulan cukup
 *         membandingkan angka. `null` bila sel kosong / tidak bisa diurai.
 */
function _parsePostDateToMonthKey_(value) {
  if (value === null || value === undefined || value === '') return null;

  var year, month; // month = 1..12

  if (Object.prototype.toString.call(value) === '[object Date]') {
    if (isNaN(value.getTime())) return null;
    year = value.getFullYear();
    month = value.getMonth() + 1;
  } else {
    var str = String(value).trim();
    if (!str) return null;

    // Bentuk utama sheet ini: "dd/MM/yyyy" atau "dd/MM/yyyy HH:mm:ss".
    var m = str.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
    if (m) {
      month = parseInt(m[2], 10);
      year = parseInt(m[3], 10);
    } else {
      // Bentuk ISO "yyyy-MM-dd" (jaga-jaga bila ada impor dari luar).
      var iso = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (!iso) return null;
      year = parseInt(iso[1], 10);
      month = parseInt(iso[2], 10);
    }
  }

  if (!isFinite(year) || !isFinite(month) || year < 1900 || month < 1 || month > 12) {
    return null;
  }

  return { key: year * 12 + (month - 1), year: year, month: month };
}

/**
 * Label bulan yang ramah dibaca, mis. "Januari 2026".
 * @param {number} year
 * @param {number} month 1..12
 * @return {string}
 */
function _formatMonthLabel_(year, month) {
  var name = _MONTH_NAMES_ID[month - 1] || String(month);
  return name + ' ' + year;
}

// ============================================
// ROW BUCKET READER
// ============================================

/**
 * Membaca kolom POST DATE dalam SATU panggilan batch, lalu mengelompokkan
 * indeks baris per bulan.
 *
 * Baris dengan Post Date kosong / tidak bisa diurai DILEWATI: baris seperti itu
 * (umumnya baris lanjutan item tanpa No LF) tidak bisa diatribusikan ke bulan
 * mana pun, sehingga tidak ikut disembunyikan.
 *
 * @param {Sheet} sheet Sheet monitor.
 * @return {{entries: Array<{rowIndex: number, key: number}>,
 *           oldestKey: number|null, oldestYear: number, oldestMonth: number,
 *           oldestRows: Array<number>}}
 *         `rowIndex` = nomor baris absolut (1-based) di sheet.
 */
function _readPostDateBuckets_(sheet) {
  var result = {
    entries: [],
    oldestKey: null,
    oldestYear: 0,
    oldestMonth: 0,
    oldestRows: []
  };

  var lastRow = sheet.getLastRow();
  if (lastRow < MONITOR_START_ROW) return result;

  var numRows = lastRow - MONITOR_START_ROW + 1;
  // Satu-satunya pembacaan spreadsheet: batch, bukan per sel.
  var dateColumn = sheet
    .getRange(MONITOR_START_ROW, MONITOR_COL_POST_DATE, numRows, 1)
    .getValues();

  for (var i = 0; i < dateColumn.length; i++) {
    var parsed = _parsePostDateToMonthKey_(dateColumn[i][0]);
    if (!parsed) continue;

    result.entries.push({
      rowIndex: MONITOR_START_ROW + i,
      key: parsed.key
    });

    if (result.oldestKey === null || parsed.key < result.oldestKey) {
      result.oldestKey = parsed.key;
      result.oldestYear = parsed.year;
      result.oldestMonth = parsed.month;
    }
  }

  if (result.oldestKey !== null) {
    for (var e = 0; e < result.entries.length; e++) {
      if (result.entries[e].key === result.oldestKey) {
        result.oldestRows.push(result.entries[e].rowIndex);
      }
    }
  }

  return result;
}

/**
 * Menggabungkan daftar nomor baris menjadi rentang kontigu.
 *
 * Wajib agar hideRows/showRows dipanggil per rentang, bukan per baris —
 * sesuai aturan "Zero Single-Cell Loop Writes" di .agents/rules/gas_best_practices.md.
 *
 * @param {Array<number>} rowNumbers Nomor baris (tidak harus terurut).
 * @return {Array<Array<number>>} Array [startRow, rowCount].
 */
function _toContiguousRanges_(rowNumbers) {
  if (!rowNumbers || rowNumbers.length === 0) return [];

  var sorted = rowNumbers.slice().sort(function (a, b) { return a - b; });
  var ranges = [];
  var start = sorted[0];
  var prev = sorted[0];

  for (var i = 1; i < sorted.length; i++) {
    var current = sorted[i];
    if (current === prev) continue;          // duplikat, lewati
    if (current === prev + 1) {              // masih menyambung
      prev = current;
      continue;
    }
    ranges.push([start, prev - start + 1]);
    start = current;
    prev = current;
  }
  ranges.push([start, prev - start + 1]);
  return ranges;
}

// ============================================
// STATE PERSISTENCE (Document Properties)
// ============================================

/**
 * Menyimpan state lipatan aktif ke Document Properties.
 * @param {Sheet} sheet
 * @param {Array<Array<number>>} ranges
 * @param {number} year
 * @param {number} month
 * @param {number} lastRowSnapshot
 */
function _saveCollapsedState_(sheet, ranges, year, month, lastRowSnapshot) {
  var state = {
    sheetId: sheet.getSheetId(),
    sheetName: sheet.getName(),
    year: year,
    month: month,
    label: _formatMonthLabel_(year, month),
    ranges: ranges,
    rowCount: ranges.reduce(function (sum, r) { return sum + r[1]; }, 0),
    lastRowSnapshot: lastRowSnapshot,
    collapsedAt: Utilities.formatDate(
      new Date(), getCachedScriptTimeZone(), 'dd/MM/yyyy HH:mm:ss'
    )
  };
  PropertiesService.getDocumentProperties()
    .setProperty(COLLAPSED_MONTH_STATE_KEY, JSON.stringify(state));
}

/**
 * Membaca state lipatan. Mengembalikan null bila tidak ada, rusak, atau milik
 * sheet lain (mis. state tersisa dari sheet berbeda).
 *
 * @param {Sheet} sheet
 * @return {Object|null}
 */
function _loadCollapsedState_(sheet) {
  var raw;
  try {
    raw = PropertiesService.getDocumentProperties()
      .getProperty(COLLAPSED_MONTH_STATE_KEY);
  } catch (e) {
    Logger.log('_loadCollapsedState_ read note: ' + e.message);
    return null;
  }
  if (!raw) return null;

  var state;
  try {
    state = JSON.parse(raw);
  } catch (parseErr) {
    Logger.log('_loadCollapsedState_ parse note: state rusak, diabaikan.');
    return null;
  }

  if (!state || !state.ranges || !state.ranges.length) return null;
  if (state.sheetId !== sheet.getSheetId()) return null;
  return state;
}

/** Menghapus state lipatan setelah undo. */
function _clearCollapsedState_() {
  try {
    PropertiesService.getDocumentProperties()
      .deleteProperty(COLLAPSED_MONTH_STATE_KEY);
  } catch (e) {
    Logger.log('_clearCollapsedState_ note: ' + e.message);
  }
}

// ============================================
// UI HELPERS
// ============================================

/**
 * Mengambil SpreadsheetApp.getUi() dengan aman. Saat fungsi dijalankan dari
 * Apps Script Editor (bukan dari Google Sheets) getUi() melempar error.
 * @return {Object|null}
 */
function _getUiSafe_() {
  try {
    return SpreadsheetApp.getUi();
  } catch (e) {
    return null;
  }
}

/**
 * Menampilkan pesan ke user lewat toast, dengan fallback Logger bila tidak ada UI.
 * @param {Spreadsheet} ss
 * @param {string} message
 * @param {string} title
 */
function _notify_(ss, message, title) {
  Logger.log('[' + title + '] ' + message);
  try {
    if (ss) ss.toast(message, title, 5);
  } catch (e) { }
}

/**
 * Menampilkan alert, atau hanya log bila UI tidak tersedia.
 * @param {Object|null} ui
 * @param {string} message
 */
function _alertSafe_(ui, message) {
  Logger.log('[RowFilter] ' + message);
  if (!ui) return;
  try {
    ui.alert('Row Filter KPM', message, ui.ButtonSet.OK);
  } catch (e) { }
}

// ============================================
// PUBLIC ENTRYPOINT 1: COLLAPSE OLDEST MONTH
// ============================================

/**
 * Menyembunyikan seluruh baris data milik SATU bulan tertua pada sheet monitor.
 *
 * Bulan tertua ditentukan otomatis dari kolom B (POST DATE) — bulan+tahun
 * dengan nilai paling lama yang benar-benar ada isinya. Baris dengan Post Date
 * kosong tidak ikut disembunyikan.
 *
 * Jalankan manual dari Apps Script Editor: pilih fungsi ini lalu Run.
 * Untuk membatalkan: expandCollapsedMonth().
 */
function collapseOldestMonth() {
  if (typeof verifyAppSignature !== 'function' || !verifyAppSignature()) {
    Logger.log('Sistem dinonaktifkan: Modul About.gs tidak valid atau telah diubah.');
    return;
  }

  var ui = _getUiSafe_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = getMonitoringSheet(ss);
  if (!sheet) {
    _alertSafe_(ui, 'Sheet "' + MONITOR_SHEET_NAME + '" tidak ditemukan.');
    return;
  }

  // Tolak bila masih ada lipatan aktif: menimpa state akan membuat baris
  // yang sudah tersembunyi tidak bisa dipulihkan lagi.
  var existing = _loadCollapsedState_(sheet);
  if (existing) {
    _alertSafe_(ui,
      'Sudah ada lipatan aktif untuk bulan ' + existing.label + ' (' +
      existing.rowCount + ' baris).\n\n' +
      'Jalankan expandCollapsedMonth() terlebih dahulu untuk membukanya.');
    return;
  }

  var buckets = _readPostDateBuckets_(sheet);
  if (buckets.oldestKey === null) {
    _notify_(ss, 'Tidak ada baris dengan Post Date yang valid untuk dilipat.',
      'Row Filter KPM');
    return;
  }

  var ranges = _toContiguousRanges_(buckets.oldestRows);
  if (ranges.length === 0) {
    _notify_(ss, 'Tidak ada baris pada bulan tertua untuk disembunyikan.',
      'Row Filter KPM');
    return;
  }

  var maxRows = sheet.getMaxRows();
  var hiddenCount = 0;
  for (var i = 0; i < ranges.length; i++) {
    var startRow = ranges[i][0];
    var rowCount = ranges[i][1];
    if (startRow > maxRows) continue;
    if (startRow + rowCount - 1 > maxRows) rowCount = maxRows - startRow + 1;
    if (rowCount <= 0) continue;
    sheet.hideRows(startRow, rowCount);
    hiddenCount += rowCount;
  }

  var label = _formatMonthLabel_(buckets.oldestYear, buckets.oldestMonth);
  _saveCollapsedState_(
    sheet, ranges, buckets.oldestYear, buckets.oldestMonth, sheet.getLastRow()
  );

  _notify_(ss,
    hiddenCount + ' baris bulan ' + label + ' disembunyikan (' +
    ranges.length + ' rentang). Jalankan expandCollapsedMonth() untuk membuka.',
    'Row Filter KPM');
}

// ============================================
// PUBLIC ENTRYPOINT 2: EXPAND (REVERSE / UNDO)
// ============================================

/**
 * Mengembalikan (undo) baris yang tadi disembunyikan oleh collapseOldestMonth().
 *
 * Hanya membuka rentang yang dicatat saat collapse. Baris yang user sembunyikan
 * secara manual TIDAK ikut dibuka. Aman dipanggil berkali-kali: bila tidak ada
 * lipatan aktif, fungsi hanya memberi tahu tanpa melakukan apa pun.
 */
function expandCollapsedMonth() {
  if (typeof verifyAppSignature !== 'function' || !verifyAppSignature()) {
    Logger.log('Sistem dinonaktifkan: Modul About.gs tidak valid atau telah diubah.');
    return;
  }

  var ui = _getUiSafe_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = getMonitoringSheet(ss);
  if (!sheet) {
    _alertSafe_(ui, 'Sheet "' + MONITOR_SHEET_NAME + '" tidak ditemukan.');
    return;
  }

  var state = _loadCollapsedState_(sheet);
  if (!state) {
    _notify_(ss, 'Tidak ada lipatan bulan yang aktif untuk dibuka.',
      'Row Filter KPM');
    return;
  }

  // Rentang bisa jadi basi bila user menghapus/menyisipkan baris setelah
  // collapse. Clamp ke getMaxRows() agar showRows tidak melempar error.
  var maxRows = sheet.getMaxRows();
  var restored = 0;
  for (var i = 0; i < state.ranges.length; i++) {
    var startRow = state.ranges[i][0];
    var rowCount = state.ranges[i][1];
    if (startRow > maxRows) continue;
    if (startRow + rowCount - 1 > maxRows) rowCount = maxRows - startRow + 1;
    if (rowCount <= 0) continue;
    sheet.showRows(startRow, rowCount);
    restored += rowCount;
  }

  _clearCollapsedState_();

  _notify_(ss,
    restored + ' baris bulan ' + (state.label || '') + ' ditampilkan kembali.',
    'Row Filter KPM');
}

// ============================================
// HELPER UNTUK NAVIGASI (dipakai SearchBar.gs)
// ============================================

/**
 * Mengecek apakah sebuah baris berada di dalam rentang yang sedang dilipat.
 * Dipakai goToSearchRow() agar lompat dari hasil pencarian tidak mendarat di
 * baris yang tak terlihat (layar seolah tidak bergerak).
 *
 * @param {Sheet} sheet
 * @param {number} rowNumber Nomor baris absolut (1-based).
 * @return {boolean}
 */
function isRowInCollapsedMonth(sheet, rowNumber) {
  if (!sheet || !rowNumber) return false;
  var state;
  try {
    state = _loadCollapsedState_(sheet);
  } catch (e) {
    return false;
  }
  if (!state) return false;

  for (var i = 0; i < state.ranges.length; i++) {
    var startRow = state.ranges[i][0];
    var endRow = startRow + state.ranges[i][1] - 1;
    if (rowNumber >= startRow && rowNumber <= endRow) return true;
  }
  return false;
}
