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
//
// State disimpan sebagai TUMPUKAN (stack) bulan yang dilipat, bukan satu bulan
// saja. Alasannya: user boleh memanggil collapseOldestMonth() berkali-kali untuk
// menumpuk beberapa bulan, dan setiap expandCollapsedMonth() membuka SATU bulan
// terakhir (perilaku undo). Urutan pada array = urutan pelipatan.
//
// Format v2:
//   { sheetId, sheetName, stack: [ { year, month, label, ranges, rowCount,
//                                   lastRowSnapshot, collapsedAt }, ... ] }
// State v1 (satu objek tanpa `stack`) dimigrasikan otomatis saat dibaca agar
// lipatan yang sudah ada tidak hilang setelah pembaruan ini.

var COLLAPSED_MONTH_STATE_VERSION = 2;

/**
 * Menormalkan state dari format lama (v1, satu bulan) ke format tumpukan (v2).
 * @param {Object} state
 * @return {Object|null} state v2
 */
function _normalizeCollapsedState_(state) {
  if (!state) return null;

  // v1: satu bulan disimpan langsung di root.
  if (!state.stack && state.ranges && state.ranges.length) {
    return {
      version: COLLAPSED_MONTH_STATE_VERSION,
      sheetId: state.sheetId,
      sheetName: state.sheetName,
      stack: [{
        year: state.year,
        month: state.month,
        label: state.label,
        ranges: state.ranges,
        rowCount: state.rowCount,
        lastRowSnapshot: state.lastRowSnapshot,
        collapsedAt: state.collapsedAt
      }]
    };
  }

  if (!state.stack || !state.stack.length) return null;
  return state;
}

/**
 * Menyimpan tumpukan lipatan ke Document Properties.
 * @param {Sheet} sheet
 * @param {Array<Object>} stack
 */
function _saveCollapsedStack_(sheet, stack) {
  if (!stack || !stack.length) {
    _clearCollapsedState_();
    return;
  }
  var state = {
    version: COLLAPSED_MONTH_STATE_VERSION,
    sheetId: sheet.getSheetId(),
    sheetName: sheet.getName(),
    stack: stack
  };
  PropertiesService.getDocumentProperties()
    .setProperty(COLLAPSED_MONTH_STATE_KEY, JSON.stringify(state));
}

/**
 * Membaca tumpukan lipatan. Mengembalikan array kosong bila tidak ada, rusak,
 * atau milik sheet lain.
 *
 * @param {Sheet} sheet
 * @return {Array<Object>} entri bulan, urut dari yang paling awal dilipat
 */
function _loadCollapsedStack_(sheet) {
  var raw;
  try {
    raw = PropertiesService.getDocumentProperties()
      .getProperty(COLLAPSED_MONTH_STATE_KEY);
  } catch (e) {
    Logger.log('_loadCollapsedStack_ read note: ' + e.message);
    return [];
  }
  if (!raw) return [];

  var state;
  try {
    state = JSON.parse(raw);
  } catch (parseErr) {
    Logger.log('_loadCollapsedStack_ parse note: state rusak, diabaikan.');
    return [];
  }

  state = _normalizeCollapsedState_(state);
  if (!state) return [];
  if (state.sheetId !== sheet.getSheetId()) return [];

  var out = [];
  for (var i = 0; i < state.stack.length; i++) {
    var entry = state.stack[i];
    if (entry && entry.ranges && entry.ranges.length) out.push(entry);
  }
  return out;
}

/**
 * Kompatibilitas: state lama dipakai oleh kode lain untuk mengecek "apakah ada
 * lipatan aktif". Sekarang mengembalikan entri teratas (bulan terakhir dilipat)
 * atau null bila tumpukan kosong.
 *
 * @param {Sheet} sheet
 * @return {Object|null}
 */
function _loadCollapsedState_(sheet) {
  var stack = _loadCollapsedStack_(sheet);
  if (!stack.length) return null;
  return stack[stack.length - 1];
}

/**
 * Mengembalikan SEMUA bulan yang sedang dilipat (dipakai SearchBar untuk
 * mengeluarkan semuanya dari scope pencarian, bukan hanya yang teratas).
 *
 * @param {Sheet} sheet
 * @return {Array<{year: number, month: number, key: number}>}
 */
function getCollapsedMonths(sheet) {
  var stack = _loadCollapsedStack_(sheet);
  var out = [];
  for (var i = 0; i < stack.length; i++) {
    var e = stack[i];
    if (!e.year || !e.month) continue;
    out.push({
      year: e.year,
      month: e.month,
      key: e.year * 12 + (e.month - 1)
    });
  }
  return out;
}

/** Menghapus seluruh state lipatan. */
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
 * dengan nilai paling lama yang BELUM dilipat. Baris dengan Post Date kosong
 * tidak ikut disembunyikan.
 *
 * BISA DIPANGGIL BERKALI-KALI: setiap panggilan melipat satu bulan berikutnya
 * yang lebih baru, sehingga lipatan menumpuk. Setiap panggilan
 * expandCollapsedMonth() membuka satu bulan (yang terakhir dilipat).
 *
 * Contoh dengan data Jan..Jun 2026:
 *   collapse -> Januari    (1 lipatan)
 *   collapse -> Februari   (2 lipatan)
 *   expand   -> Februari terbuka, Januari masih terlipat
 *   expand   -> Januari terbuka, selesai
 *
 * Jalankan manual dari Apps Script Editor: pilih fungsi ini lalu Run.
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

  var stack = _loadCollapsedStack_(sheet);

  // Bulan yang sudah dilipat tidak boleh dipilih lagi — kalau tidak, panggilan
  // kedua akan "melipat" bulan yang sama dan tidak ada kemajuan.
  var alreadyCollapsed = {};
  for (var s = 0; s < stack.length; s++) {
    var e = stack[s];
    if (e.year && e.month) alreadyCollapsed[e.year * 12 + (e.month - 1)] = 1;
  }

  var buckets = _readPostDateBuckets_(sheet);
  if (buckets.oldestKey === null) {
    _notify_(ss, 'Tidak ada baris dengan Post Date yang valid untuk dilipat.',
      'Row Filter KPM');
    return;
  }

  // Pilih bulan tertua yang BELUM dilipat.
  var targetKey = null;
  var targetYear = 0;
  var targetMonth = 0;
  var targetRows = [];

  for (var i = 0; i < buckets.entries.length; i++) {
    var key = buckets.entries[i].key;
    if (alreadyCollapsed[key]) continue;
    if (targetKey === null || key < targetKey) {
      targetKey = key;
    }
  }

  if (targetKey === null) {
    _notify_(ss,
      'Semua bulan sudah dilipat (' + stack.length + ' bulan). ' +
      'Jalankan expandCollapsedMonth() untuk membuka satu per satu.',
      'Row Filter KPM');
    return;
  }

  targetYear = Math.floor(targetKey / 12);
  targetMonth = (targetKey % 12) + 1;

  for (var j = 0; j < buckets.entries.length; j++) {
    if (buckets.entries[j].key === targetKey) {
      targetRows.push(buckets.entries[j].rowIndex);
    }
  }

  var ranges = _toContiguousRanges_(targetRows);
  if (ranges.length === 0) {
    _notify_(ss, 'Tidak ada baris pada bulan tertua untuk disembunyikan.',
      'Row Filter KPM');
    return;
  }

  var maxRows = sheet.getMaxRows();
  var hiddenCount = 0;
  for (var r = 0; r < ranges.length; r++) {
    var startRow = ranges[r][0];
    var rowCount = ranges[r][1];
    if (startRow > maxRows) continue;
    if (startRow + rowCount - 1 > maxRows) rowCount = maxRows - startRow + 1;
    if (rowCount <= 0) continue;
    sheet.hideRows(startRow, rowCount);
    hiddenCount += rowCount;
  }

  var label = _formatMonthLabel_(targetYear, targetMonth);
  stack.push({
    year: targetYear,
    month: targetMonth,
    label: label,
    ranges: ranges,
    rowCount: hiddenCount,
    lastRowSnapshot: sheet.getLastRow(),
    collapsedAt: Utilities.formatDate(
      new Date(), getCachedScriptTimeZone(), 'dd/MM/yyyy HH:mm:ss'
    )
  });
  _saveCollapsedStack_(sheet, stack);

  var hint = stack.length > 1
    ? ' Total ' + stack.length + ' bulan terlipat.'
    : '';
  _notify_(ss,
    hiddenCount + ' baris bulan ' + label + ' disembunyikan (' +
    ranges.length + ' rentang).' + hint +
    ' Jalankan collapseOldestMonth() lagi untuk melipat bulan berikutnya.',
    'Row Filter KPM');
}

// ============================================
// PUBLIC ENTRYPOINT 2: EXPAND (REVERSE / UNDO)
// ============================================

/**
 * Membuka SATU bulan yang terakhir dilipat (perilaku undo).
 *
 * Setiap panggilan membuka satu lapisan tumpukan, dari yang paling akhir
 * dilipat. Panggil berulang kali untuk membuka semuanya.
 *
 * Hanya membuka rentang yang dicatat saat collapse. Baris yang user sembunyikan
 * secara manual TIDAK ikut dibuka. Aman dipanggil berkali-kali: bila tumpukan
 * kosong, fungsi hanya memberi tahu tanpa melakukan apa pun.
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

  var stack = _loadCollapsedStack_(sheet);
  if (!stack.length) {
    _notify_(ss, 'Tidak ada lipatan bulan yang aktif untuk dibuka.',
      'Row Filter KPM');
    return;
  }

  // Ambil lapisan teratas (bulan yang terakhir dilipat).
  var entry = stack.pop();

  // Rentang bisa jadi basi bila user menghapus/menyisipkan baris setelah
  // collapse. Clamp ke getMaxRows() agar showRows tidak melempar error.
  var maxRows = sheet.getMaxRows();
  var restored = 0;
  for (var i = 0; i < entry.ranges.length; i++) {
    var startRow = entry.ranges[i][0];
    var rowCount = entry.ranges[i][1];
    if (startRow > maxRows) continue;
    if (startRow + rowCount - 1 > maxRows) rowCount = maxRows - startRow + 1;
    if (rowCount <= 0) continue;
    sheet.showRows(startRow, rowCount);
    restored += rowCount;
  }

  _saveCollapsedStack_(sheet, stack);

  var remaining = stack.length
    ? ' Masih ada ' + stack.length + ' bulan terlipat.'
    : ' Semua lipatan sudah dibuka.';
  _notify_(ss,
    restored + ' baris bulan ' + (entry.label || '') + ' ditampilkan kembali.' +
    remaining,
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

  var stack;
  try {
    stack = _loadCollapsedStack_(sheet);
  } catch (e) {
    return false;
  }
  if (!stack.length) return false;

  // Periksa SEMUA lapisan, bukan hanya yang teratas — baris bisa berada di
  // bulan mana pun yang sedang terlipat.
  for (var s = 0; s < stack.length; s++) {
    var ranges = stack[s].ranges || [];
    for (var i = 0; i < ranges.length; i++) {
      var startRow = ranges[i][0];
      var endRow = startRow + ranges[i][1] - 1;
      if (rowNumber >= startRow && rowNumber <= endRow) return true;
    }
  }
  return false;
}
