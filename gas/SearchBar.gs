// ============================================
// SEARCH BAR / QUICK FINDER (SearchBar.gs)
// ============================================
// Fitur "search bar" sederhana untuk sheet aktif:
// 1. Saat dipanggil, membaca kata kunci dari sel merge J4:L5 pada sheet aktif.
// 2. Menampilkan pop-up berisi daftar baris (row 10 ke bawah, kolom A:AB) yang
//    MIRIP / SAMA dengan kata kunci tersebut — TIDAK case sensitive dan TIDAK
//    format sensitive (spasi, tanda baca, leading zero diabaikan).
// 3. Urutan daftar: dari yang paling mirip (skor tertinggi) ke yang paling jauh.
// 4. Saat salah satu item dipilih, sheet otomatis scroll dan baris tersebut terpilih.
//
// STRATEGI PERFORMA (lihat scripts/bench_search_bar.mjs):
// - Sheet hanya dibaca SEKALI per TTL (bukan per ketikan). Hasil baca diubah
//   menjadi bentuk "compact" SEKALI waktu build, lalu di-cache dalam potongan
//   kecil (CacheService membatasi 100KB per key).
// - Saat user mengetik, server hanya membandingkan string compact mentah —
//   tanpa lowercase/trim/regex/normalizeUnicode per sel.
// - Kerja yang tidak bergantung pada isi sel (strip leading zero kata kunci,
//   token) dihitung sekali per pencarian, bukan sekali per sel.
// - Frontend memfilter ulang secara lokal selama ketikan cepat (<1 detik),
//   sehingga mayoritas ketikan TIDAK memanggil server sama sekali.
//
// Cara pakai:
//   - Menu: ⚡ Menu KPM > 🔎 Pencarian Cepat (Search Bar)
//   - Macro shortcut: Ctrl + Alt + Shift + 5 (fungsi macroOpenSearchBar)
//   - Manual: panggil openSearchBar() dari Apps Script Editor lalu Run
// ============================================

// Range sumber kata kunci (merge kotak besar J4:L5)
var SEARCH_KEYWORD_RANGE = 'J4:L5';
// Baris header kolom (label nama kolom) pada sheet monitor
var SEARCH_HEADER_ROW = 8;
// Baris pertama data
var SEARCH_DATA_START_ROW = 10;
// Batas kolom pencarian: A sampai AB (28 kolom)
var SEARCH_TOTAL_COLS = 28;
// Jumlah hasil default yang dikirim ke pop-up
var SEARCH_DEFAULT_LIMIT = 40;
var SEARCH_MAX_LIMIT = 200;
// Panjang maksimum teks sel yang ikut dievaluasi (URL/base64 panjang dilewati)
var SEARCH_MAX_CELL_LEN = 180;
// Batas jumlah perhitungan fuzzy (Levenshtein) per pemanggilan, menjaga performa
var SEARCH_FUZZY_BUDGET = 1200;
// Batas skor minimum agar sebuah baris dianggap relevan
var SEARCH_MIN_SCORE = 300;

// Kolom yang dianggap "kunci" (bonus skor kecil agar hasil lebih relevan)
var SEARCH_KEY_COLS = [3, 4, 5, 6, 14]; // C=No LF, D=Item, E=Kode, F=Spesifikasi, N=SN

// Versi skema cache. Naikkan bila format compact berubah agar cache lama diabaikan.
var SEARCH_CACHE_VERSION = 'v3';
// TTL cache index (detik). Grid besar di-cache lebih lama karena mahal dibaca.
var SEARCH_CACHE_TTL = 300;
// CacheService membatasi 100KB per key; sisakan margin aman.
var SEARCH_CACHE_CHUNK_BYTES = 90000;
// Ambang batas jumlah baris untuk pencarian penuh di klien.
//
// Ukuran payload terukur (JSON mentah / perkiraan gzip):
//     500 baris ->  300KB /  66KB
//   1.500 baris ->  900KB / 200KB
//   3.000 baris -> 1.8MB  / 400KB
// Di atas 3.000 baris, payload terlalu berat untuk dialog sehingga klien
// memakai mode hybrid (panggil server per kata kunci, ~250ms per ketikan).
var SEARCH_CLIENT_INDEX_MAX_ROWS = 3000;

// ============================================
// ENTRY POINT
// ============================================

/**
 * Membuka pop-up pencarian (search bar) berdasarkan kata kunci di sel merge J4:L5
 * pada sheet yang sedang aktif.
 */
function openSearchBar() {
  if (typeof verifyAppSignature === 'function' && !verifyAppSignature()) {
    Logger.log("Sistem dinonaktifkan: Modul About.gs tidak valid atau telah diubah.");
    return;
  }

  var target;
  try {
    target = resolveSearchSheet_();
  } catch (resolveErr) {
    Logger.log("SearchBar: " + resolveErr.message);
    try {
      SpreadsheetApp.getUi().alert("Search Bar: " + resolveErr.message);
    } catch (uiErr) { }
    return;
  }

  var keyword = readSearchKeyword_(target.sheet);
  var payload = {
    initialKeyword: keyword,
    sheetName: target.sheet.getName(),
    keywordRange: SEARCH_KEYWORD_RANGE,
    foundKeyword: keyword !== ''
  };

  // Siapkan index untuk pencarian sisi klien bila ukurannya wajar.
  // Dengan index di klien, SEMUA ketikan berikutnya = 0 round-trip.
  var clientIndex = null;
  try {
    var index = getSearchIndex_(target.sheet);
    if (index && index.rows && index.rows.length > 0 &&
      index.rows.length <= SEARCH_CLIENT_INDEX_MAX_ROWS) {
      clientIndex = {
        rows: index.rows,
        columnLabels: index.columnLabels,
        startRow: SEARCH_DATA_START_ROW,
        minScore: SEARCH_MIN_SCORE,
        keyCols: SEARCH_KEY_COLS,
        version: getSearchIndexVersion_(target.sheet)
      };
    }
  } catch (idxErr) {
    Logger.log("SearchBar client index note: " + idxErr.message);
  }

  var html;
  try {
    var tpl = HtmlService.createTemplateFromFile('SearchBarDialog');
    tpl.initialKeywordJson = safeJsonForScript_(keyword);
    tpl.sheetNameJson = safeJsonForScript_(target.sheet.getName());
    tpl.keywordRangeJson = safeJsonForScript_(SEARCH_KEYWORD_RANGE);
    tpl.indexVersionJson = safeJsonForScript_(getSearchIndexVersion_(target.sheet));
    // Index dikirim sebagai JSON ter-escape; null berarti mode hybrid.
    tpl.clientIndexJson = safeJsonForScript_(clientIndex);
    html = tpl.evaluate()
      .setWidth(1120)
      .setHeight(800);
  } catch (err) {
    Logger.log("SearchBar template error: " + err.message);
    try {
      SpreadsheetApp.getUi().alert("Gagal membuka Search Bar: " + err.message);
    } catch (uiErr) { }
    return;
  }

  try {
    SpreadsheetApp.getUi().showModalDialog(html, '🔎 Pencarian Cepat KPM');
  } catch (e) {
    // Dipanggil dari Apps Script Editor (tidak ada UI spreadsheet)
    Logger.log("SearchBar tidak dapat menampilkan dialog: " + e.message);
    Logger.log("Kata kunci terdeteksi dari " + SEARCH_KEYWORD_RANGE + ": [" + keyword + "]");
    Logger.log("Jalankan openSearchBar() dari Google Sheets (menu/editor yang terikat spreadsheet).");
  }

  return payload;
}

/**
 * Dipanggil oleh pop-up: mengembalikan daftar baris yang mirip dengan kata kunci,
 * diurutkan dari yang paling mirip ke yang paling jauh.
 *
 * @param {string} query Kata kunci pencarian (biasanya dari J4:L5, bisa diedit user).
 * @param {number} limit Jumlah maksimum hasil.
 * @return {Object} { sheet, query, scannedRows, total, results[], indexVersion }
 */
function searchKpmRows(query, limit) {
  var target = resolveSearchSheet_();
  var sheet = target.sheet;

  var maxResults = parseInt(limit, 10);
  if (isNaN(maxResults) || maxResults <= 0) maxResults = SEARCH_DEFAULT_LIMIT;
  maxResults = Math.min(maxResults, SEARCH_MAX_LIMIT);

  var response = {
    sheet: sheet.getName(),
    query: String(query || ''),
    scannedRows: 0,
    total: 0,
    results: [],
    indexVersion: getSearchIndexVersion_(sheet)
  };

  // --- Normalisasi kata kunci: SEKALI per pencarian, bukan per sel ---
  var qCompact = searchCompactRaw_(query);
  if (!qCompact) return response;

  var qStripped = searchStripZeroPad_(qCompact);
  var tokenList = buildSearchTokenCompacts_(qCompact);
  // Selalu cocokkan versi asli DAN versi tanpa leading zero.
  var qVariants = [qCompact];
  if (qStripped !== qCompact) qVariants.push(qStripped);

  var index = getSearchIndex_(sheet);
  if (!index || !index.rows.length) return response;

  var rows = index.rows;
  var labels = index.columnLabels;
  var numRows = rows.length;

  var budget = { lev: 0, levMax: SEARCH_FUZZY_BUDGET };
  var best = [];
  var minScore = SEARCH_MIN_SCORE;

  for (var r = 0; r < numRows; r++) {
    var packed = rows[r];
    if (!packed) continue;

    // Setiap baris = { c: [compact per kolom non-kosong], i: [indeks kolom] }
    var compacts = packed.c;
    var colIdx = packed.i;
    var topScore = 0;
    var topCol = 0;

    for (var k = 0; k < compacts.length; k++) {
      var cCompact = compacts[k];
      var score = searchScoreCompact_(qVariants, tokenList, cCompact, budget);
      if (score <= 0) continue;

      var colNumber = colIdx[k];
      if (SEARCH_KEY_COLS.indexOf(colNumber) !== -1) {
        score = score > 985 ? 1000 : score + 15;
      }
      if (score > topScore) {
        topScore = score;
        topCol = colNumber;
      }
    }

    if (topScore >= minScore) {
      best.push({
        row: SEARCH_DATA_START_ROW + packed.r,
        score: topScore,
        col: topCol,
        colLabel: labels[topCol - 1] || columnLetter_(topCol),
        display: packed.d
      });
    }
  }

  response.scannedRows = numRows;

  // Urutkan: skor tertinggi, lalu judul lebih pendek (lebih spesifik), lalu baris awal.
  best.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    var la = (a.display.t || '').length;
    var lb = (b.display.t || '').length;
    if (la !== lb) return la - lb;
    return a.row - b.row;
  });

  response.total = best.length;
  var results = [];
  var upto = Math.min(best.length, maxResults);
  for (var x = 0; x < upto; x++) {
    results.push(buildSearchResultItem_(best[x], x + 1));
  }
  response.results = results;
  return response;
}

/**
 * Dipanggil saat user memilih salah satu hasil: scroll ke baris tersebut dan
 * jadikan baris itu sebagai seleksi aktif.
 *
 * @param {number} rowNumber Nomor baris (1-based) yang dipilih.
 * @return {Object} { ok, row, note }
 */
function goToSearchRow(rowNumber) {
  var target = resolveSearchSheet_();
  var sheet = target.sheet;
  var row = parseInt(rowNumber, 10);

  if (isNaN(row) || row < 1) {
    throw new Error('Nomor baris tidak valid: ' + rowNumber);
  }
  if (row > Math.max(sheet.getMaxRows(), sheet.getLastRow())) {
    throw new Error('Baris ' + row + ' di luar jangkauan sheet "' + sheet.getName() + '".');
  }

  var lastCol = Math.min(Math.max(sheet.getLastColumn(), 1), SEARCH_TOTAL_COLS);
  sheet.activate();

  var rowRange = sheet.getRange(row, 1, 1, lastCol);
  sheet.setActiveRange(rowRange);
  try {
    rowRange.activate();
  } catch (e) { }

  // Baca label No LF dari cache index bila ada, agar tidak perlu 1 round-trip
  // SpreadsheetApp lagi. Fallback ke baca sel langsung.
  var label = '';
  try {
    var index = getSearchIndex_(sheet);
    var rel = row - SEARCH_DATA_START_ROW;
    if (index && rel >= 0 && rel < index.rows.length) {
      var display = index.rows[rel].d || '';
      label = String(display.split(' · ')[0] || '').trim();
    }
  } catch (labelErr) { }
  if (!label) {
    try {
      label = String(sheet.getRange(row, 3).getDisplayValue() || '').trim();
    } catch (e3) { }
  }

  var note = 'Baris ' + row + (label ? ' · ' + label : '');
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast('Menuju ' + note, 'Pencarian KPM', 3);
  } catch (e2) { }

  return { ok: true, row: row, note: note };
}

/**
 * Mengembalikan kata kunci yang saat ini ada di sel merge J4:L5 (untuk refresh).
 */
function getSearchKeyword() {
  var target = resolveSearchSheet_();
  return {
    sheet: target.sheet.getName(),
    keyword: readSearchKeyword_(target.sheet)
  };
}

/**
 * Membentuk literal JSON yang aman disisipkan ke dalam <script> pada template.
 * Mencegah keyword berisi "</script>" atau karakter pemutus script memecah halaman.
 */
function safeJsonForScript_(value) {
  var json = JSON.stringify(value === undefined ? null : value);
  return json
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// ============================================
// SHEET & KEYWORD RESOLUTION
// ============================================

/**
 * Menentukan sheet target: sheet aktif. Bila tidak ada (mis. dipanggil dari editor),
 * fallback ke sheet monitoring.
 */
function resolveSearchSheet_() {
  var ss = null;
  try {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  } catch (e) { }

  if (!ss) {
    throw new Error('Tidak ada spreadsheet aktif. Jalankan openSearchBar() dari Google Sheets.');
  }

  var sheet = null;
  try {
    sheet = ss.getActiveSheet();
  } catch (e2) { }

  if (!sheet && typeof getMonitoringSheet === 'function') {
    sheet = getMonitoringSheet(ss);
  }
  if (!sheet) {
    throw new Error('Sheet aktif tidak ditemukan.');
  }
  return { ss: ss, sheet: sheet };
}

/**
 * Membaca kata kunci dari range J4:L5. Karena J4:L5 biasanya satu merge,
 * seluruh sel non-kosong digabung agar tetap aman bila merge dibuka.
 */
function readSearchKeyword_(sheet) {
  if (!sheet) return '';
  var parts = [];
  try {
    var values = sheet.getRange(SEARCH_KEYWORD_RANGE).getDisplayValues();
    for (var r = 0; r < values.length; r++) {
      for (var c = 0; c < values[r].length; c++) {
        var text = String(values[r][c] || '').trim();
        if (!text) continue;
        if (parts.indexOf(text) !== -1) continue;
        parts.push(text);
      }
    }
  } catch (e) {
    Logger.log("Gagal membaca " + SEARCH_KEYWORD_RANGE + ": " + e.message);
  }
  return parts.join(' ').trim();
}

/**
 * Konversi nomor kolom (1-based) menjadi huruf kolom A, B, ... AB.
 */
function columnLetter_(colNumber) {
  var n = parseInt(colNumber, 10);
  if (isNaN(n) || n < 1) return '?';
  var letters = '';
  while (n > 0) {
    var rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

// ============================================
// SEARCH INDEX: BUILD ONCE, CACHE IN CHUNKS
// ============================================

/**
 * Versi index ringkas. Dipakai sebagai bagian cache key dan dikirim ke klien
 * supaya cache lokal otomatis gugur saat data sheet berubah.
 */
function getSearchIndexVersion_(sheet) {
  return SEARCH_CACHE_VERSION + '_' + sheet.getLastRow() + '_' + sheet.getLastColumn();
}

/**
 * Mengambil index pencarian dari cache, atau membangunnya bila cache kosong
 * (atau sudah basi karena jumlah baris/kolom berubah).
 *
 * Index adalah bentuk PRA-OLAH: setiap sel sudah lowercase + hanya huruf/angka,
 * sehingga saat mengetik server tinggal membandingkan string tanpa normalisasi.
 *
 * @return {{rows: Array, tokens: Array, columnLabels: Array}}
 */
function getSearchIndex_(sheet) {
  var lastRow = sheet.getLastRow();
  var lastCol = Math.min(Math.max(sheet.getLastColumn(), 1), SEARCH_TOTAL_COLS);
  if (lastRow < SEARCH_DATA_START_ROW) {
    return { rows: [], tokens: [], columnLabels: [] };
  }

  var version = getSearchIndexVersion_(sheet);
  var base = 'SB_' + SEARCH_CACHE_VERSION + '_' + sheet.getSheetId() + '_' + version;
  var metaKey = base + '_n';
  var chunkKey = function (i) { return base + '_' + i; };

  var cache = null;
  try {
    cache = CacheService.getScriptCache();
  } catch (cacheErr) {
    cache = null;
  }

  // --- 1. Coba ambil dari cache: meta (jumlah potongan) lalu semua potongan ---
  if (cache) {
    try {
      var countRaw = cache.get(metaKey);
      var count = countRaw ? parseInt(countRaw, 10) : 0;
      if (!isNaN(count) && count > 0 && count <= 64) {
        var chunkKeys = [];
        for (var ci = 0; ci < count; ci++) chunkKeys.push(chunkKey(ci));
        var all = cache.getAll(chunkKeys);
        var joined = '';
        var complete = true;
        for (var cj = 0; cj < count; cj++) {
          var part = all[chunkKeys[cj]];
          if (part === undefined || part === null) { complete = false; break; }
          joined += part;
        }
        if (complete && joined) {
          var parsed = null;
          try {
            parsed = JSON.parse(joined);
          } catch (parseErr) {
            parsed = null; // cache rusak/terpotong -> bangun ulang
          }
          if (parsed && parsed.rows) return parsed;
        }
      }
    } catch (readErr) {
      Logger.log("SearchBar index cache read note: " + readErr.message);
    }
  }

  // --- 2. Bangun index dari sheet (baca grid SEKALI) ---
  var built = buildSearchIndex_(sheet, lastRow, lastCol);

  // --- 3. Simpan ke cache dalam potongan <100KB ---
  // Nama key potongan dihitung langsung dari `base`, BUKAN dari array hasil
  // pembacaan meta (array itu bisa lebih pendek dari jumlah potongan sebenarnya).
  if (cache) {
    try {
      var json = JSON.stringify(built);
      var parts = splitIntoChunks_(json, SEARCH_CACHE_CHUNK_BYTES);
      if (parts.length > 0 && parts.length <= 64) {
        var toWrite = {};
        for (var p = 0; p < parts.length; p++) {
          toWrite[chunkKey(p)] = parts[p];
        }
        cache.putAll(toWrite, SEARCH_CACHE_TTL);
        // Meta ditulis TERAKHIR: index dianggap valid hanya bila semua potongan ada.
        cache.put(metaKey, String(parts.length), SEARCH_CACHE_TTL);
      }
    } catch (writeErr) {
      Logger.log("SearchBar index cache write note: " + writeErr.message);
    }
  }

  return built;
}

/**
 * Memecah string JSON panjang menjadi potongan yang aman untuk CacheService.
 * Pemecahan dilakukan pada batas karakter; JSON dirakit ulang utuh saat dibaca
 * sehingga tidak perlu penanganan khusus.
 */
function splitIntoChunks_(str, maxBytes) {
  var parts = [];
  if (!str) return parts;
  var len = str.length;
  var start = 0;
  while (start < len) {
    var end = Math.min(start + maxBytes, len);
    parts.push(str.substring(start, end));
    start = end;
  }
  return parts;
}

/**
 * Membangun index pencarian dari sheet (SATU kali baca grid).
 *
 * Struktur per baris:
 *   { r: offset dari baris 10, c: [compact per kolom non-kosong], i: [nomor kolom],
 *     d: teks tampilan }
 *
 * Hanya kolom non-kosong yang disimpan, sehingga baris dengan sedikit isi
 * tidak memakan ruang sebanyak 28 kolom penuh.
 */
function buildSearchIndex_(sheet, lastRow, lastCol) {
  var numRows = lastRow - SEARCH_DATA_START_ROW + 1;
  var grid = sheet.getRange(SEARCH_DATA_START_ROW, 1, numRows, lastCol).getDisplayValues();
  var columnLabels = readSearchHeaderLabels_(sheet, lastCol);

  var rows = [];
  var tokenSet = {};
  var tokens = [];

  for (var r = 0; r < grid.length; r++) {
    var values = grid[r];
    var compacts = [];
    var colIdx = [];
    var empty = true;

    for (var c = 0; c < values.length; c++) {
      var raw = values[c];
      if (raw === null || raw === undefined) continue;
      var text = String(raw);
      if (!text) continue;
      empty = false;
      if (text.length > SEARCH_MAX_CELL_LEN) continue;

      var compact = searchCompactRaw_(text);
      if (!compact) continue;
      compacts.push(compact);
      colIdx.push(c + 1);

      // Kumpulkan token untuk saran cepat di klien (mis. kata yang sering muncul)
      if (compact.length >= 3 && compact.length <= 24 && tokens.length < 400) {
        if (!tokenSet[compact]) {
          tokenSet[compact] = 1;
          tokens.push(compact);
        }
      }
    }

    if (empty || !compacts.length) continue;

    rows.push({
      r: r,
      c: compacts,
      i: colIdx,
      d: buildSearchDisplay_(values)
    });
  }

  return { rows: rows, tokens: tokens, columnLabels: columnLabels };
}

/**
 * Membentuk teks tampilan satu baris saat index dibangun, sehingga tidak
 * dihitung ulang setiap pencarian. Judul dan detail disimpan TERPISAH agar
 * tidak perlu diurai ulang (parsing berbasis heuristik mudah salah).
 *
 * @return {{t: string, x: string}} t=judul, x=detail
 */
function buildSearchDisplay_(values) {
  var noLf = cleanCell_(values, 3);
  var item = cleanCell_(values, 4);
  var kode = cleanCell_(values, 5);
  var spek = cleanCell_(values, 6);
  var sn = cleanCell_(values, 14);
  var status = cleanCell_(values, 23);
  var postDate = cleanCell_(values, 2);

  var titleParts = [];
  if (noLf) titleParts.push(noLf);
  if (item) titleParts.push('Item ' + item);
  if (kode) titleParts.push(kode);
  if (!titleParts.length) {
    titleParts.push(spek || cleanCell_(values, 8) || cleanCell_(values, 7) || '(tanpa label)');
  }

  var detailParts = [];
  if (spek && titleParts.indexOf(spek) === -1) detailParts.push(spek);
  if (sn) detailParts.push('SN: ' + sn);
  if (status) detailParts.push('Status: ' + status);
  if (postDate) detailParts.push(postDate);

  return {
    t: titleParts.join(' · '),
    x: detailParts.join(' · ')
  };
}

/**
 * Mengembalikan label kolom dari baris header (baris 8) untuk ditampilkan di pop-up.
 */
function readSearchHeaderLabels_(sheet, lastCol) {
  var labels = [];
  try {
    var header = sheet.getRange(SEARCH_HEADER_ROW, 1, 1, lastCol).getDisplayValues()[0];
    for (var i = 0; i < header.length; i++) {
      var label = String(header[i] || '').trim();
      labels.push(label || columnLetter_(i + 1));
    }
  } catch (e) {
    for (var j = 1; j <= lastCol; j++) labels.push(columnLetter_(j));
  }
  return labels;
}

/**
 * Membersihkan cache index Search Bar. Panggil ini setelah data sheet berubah
 * secara massal (mis. import/salin-tempel besar) agar hasil pencarian segar.
 */
function clearSearchBarCache_() {
  try {
    var sheet = resolveSearchSheet_();
    clearSearchBarCacheForSheet_(sheet.sheet);
  } catch (e) {
    Logger.log("clearSearchBarCache_ note: " + e.message);
  }
}

/**
 * Versi yang menerima sheet langsung (dipakai onEdit / fixFormat bila perlu).
 */
function clearSearchBarCacheForSheet_(sheet) {
  if (!sheet) return;
  try {
    var cache = CacheService.getScriptCache();
    var base = 'SB_' + SEARCH_CACHE_VERSION + '_' + sheet.getSheetId() + '_';
    // Hapus meta + potongan untuk beberapa variasi versi (lastRow/lastCol berubah).
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    for (var dr = -3; dr <= 60; dr++) {
      var version = SEARCH_CACHE_VERSION + '_' + (lastRow + dr) + '_' + lastCol;
      var prefix = base + version;
      cache.remove(prefix + '_n');
      for (var c = 0; c < 24; c++) {
        cache.remove(prefix + '_' + c);
      }
    }
  } catch (e) {
    Logger.log("clearSearchBarCacheForSheet_ note: " + e.message);
  }
}

// ============================================
// NORMALIZATION (BUILD-TIME ONLY)
// ============================================

/**
 * Normalisasi cepat untuk index/pencarian: lowercase, buang aksen, lalu ambil
 * hanya huruf & angka. Ini yang membuat pencarian TIDAK case sensitive dan
 * TIDAK format sensitive ("001/PPO/LF" === "001 ppo lf" === "001ppolf").
 *
 * CATATAN PERFORMA: fungsi ini dipanggil SAAT MEMBANGUN index dan sekali per
 * ketikan untuk kata kunci. TIDAK dipanggil per sel saat mengetik.
 */
function searchCompactRaw_(value) {
  if (value === null || value === undefined) return '';
  var s = value;
  if (typeof s !== 'string') s = String(s);
  if (s.length > 400) s = s.substring(0, 400);
  // Lowercase dulu supaya A-Z ikut lolos filter di bawah.
  s = s.toLowerCase();
  // Buang aksen/diakritik bila ada (aman untuk teks Indonesia pada umumnya).
  if (s.charCodeAt(0) > 127 || /[^\x00-\x7F]/.test(s)) {
    try {
      if (s.normalize) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    } catch (e) { }
  }
  return s.replace(/[^a-z0-9]/g, '');
}

/**
 * Membuang leading zero pada setiap deret angka agar "001" == "1".
 * Contoh: "001ppo" -> "1ppo", "mtr000123" -> "mtr123", "100" tetap "100".
 */
function searchStripZeroPad_(compact) {
  var s = String(compact || '');
  var out = s.replace(/(^|\D)0+(\d)/g, '$1$2');
  // ulangi untuk deret seperti "0000" -> "0"
  while (out !== s) {
    s = out;
    out = s.replace(/(^|\D)0+(\d)/g, '$1$2');
  }
  return out;
}

/**
 * Memecah kata kunci menjadi token compact untuk pencarian multi-kata.
 * Dihitung SEKALI per pencarian.
 */
function buildSearchTokenCompacts_(qCompact) {
  // Kata kunci sudah dalam bentuk compact (tanpa pemisah), jadi multi-kata
  // dideteksi lewat batas huruf<->angka: "bearing6205" -> ["bearing","6205"].
  var words = String(qCompact || '').match(/[a-z]+|\d+/g);
  if (!words || words.length < 2) return [];
  var out = [];
  for (var i = 0; i < words.length; i++) {
    if (words[i].length >= 2) out.push(words[i]);
  }
  return out.length >= 2 ? out : [];
}

// ============================================
// SCORING (HOT PATH — NO ALLOCATION)
// ============================================

/**
 * Skor satu sel compact terhadap kata kunci. Rentang 0..1000.
 *
 * Operasi yang tidak bergantung pada isi sel (qVariants, tokenList) sudah
 * dihitung sekali oleh pemanggil, jadi fungsi ini hanya melakukan indexOf.
 */
function searchScoreCompact_(qVariants, tokenList, cCompact, budget) {
  if (!cCompact) return 0;

  var best = 0;
  var qLen, cLen, ratio, pos;

  // --- 1. Cocokkan kata kunci utuh (asli + tanpa leading zero) ---
  for (var v = 0; v < qVariants.length; v++) {
    var q = qVariants[v];
    if (q === cCompact) return 1000; // exact: berhenti lebih awal

    pos = cCompact.indexOf(q);
    if (pos === 0) {
      qLen = q.length;
      cLen = cCompact.length;
      ratio = qLen / cLen;
      var sPrefix = 930 + (ratio * 50) | 0;
      if (sPrefix > best) best = sPrefix;
    } else if (pos > 0) {
      qLen = q.length;
      cLen = cCompact.length;
      ratio = qLen / cLen;
      var sSub = 890 + (ratio * 40) | 0;
      var penalty = pos * 3;
      if (penalty > 90) penalty = 90;
      sSub -= penalty;
      if (sSub < 700) sSub = 700;
      if (sSub > best) best = sSub;
    }
  }

  // Kalau sudah sangat yakin, tidak perlu fuzzy sama sekali.
  if (best >= 700) return best;

  // --- 2. Multi-token: sebagian kata kunci cocok (toleran urutan) ---
  if (tokenList && tokenList.length > 1) {
    var matched = 0;
    var total = 0;
    for (var t = 0; t < tokenList.length; t++) {
      var idx = cCompact.indexOf(tokenList[t]);
      if (idx !== -1) {
        matched++;
        var partial = 1000 - idx * 4;
        if (partial < 680) partial = 680;
        total += partial;
      }
    }
    if (matched > 0) {
      var coverage = matched / tokenList.length;
      var avg = total / matched;
      var tokenScore;
      if (coverage >= 1) tokenScore = (avg * 0.80) | 0;
      else if (coverage >= 0.5) tokenScore = (avg * 0.50) | 0;
      else tokenScore = (avg * 0.28) | 0;
      if (tokenScore > best) best = tokenScore;
    }
  }

  if (best > 0) return best;

  // --- 3. Fuzzy (toleran salah ketik) — dibatasi budget ---
  var qMain = qVariants[0];
  var qMainLen = qMain.length;
  if (qMainLen < 4 || qMainLen > 32) return 0;
  if (!budget || budget.lev >= budget.levMax) return 0;

  var cLen2 = cCompact.length;
  if (cLen2 > 32) return 0;
  var diff = qMainLen > cLen2 ? qMainLen - cLen2 : cLen2 - qMainLen;
  var maxDiff = qMainLen * 0.5;
  if (maxDiff < 2) maxDiff = 2;
  if (diff > maxDiff) return 0;

  // Saringan murah: huruf pertama harus sama, atau 2 huruf pertama muncul di sel.
  if (qMain.charCodeAt(0) !== cCompact.charCodeAt(0)) {
    if (cCompact.indexOf(qMain.substring(0, 2)) === -1) return 0;
  }

  budget.lev++;
  var sim = searchDiceCoefficient_(qMain, cCompact);
  if (sim < 0.6) return 0;
  return 250 + (sim * 440) | 0;
}

/**
 * Koefisien Dice berbasis bigram: tahan terhadap huruf tertukar.
 * Dipakai sebagai satu-satunya ukuran fuzzy (Levenshtein dihapus karena
 * kontribusinya kecil tetapi biayanya paling mahal di hot path).
 */
function searchDiceCoefficient_(a, b) {
  var la = a.length;
  var lb = b.length;
  if (!la || !lb) return 0;
  if (a === b) return 1;
  if (la < 2 || lb < 2) return 0;
  if (la > 32 || lb > 32) return 0;

  // Map bigram a (dibatasi 32 bigram, jadi array lebih cepat dari object)
  var keys = [];
  var vals = [];
  var i, g, found;

  for (i = 0; i < la - 1; i++) {
    g = a.charCodeAt(i) * 256 + a.charCodeAt(i + 1);
    found = -1;
    for (var k = 0; k < keys.length; k++) {
      if (keys[k] === g) { found = k; break; }
    }
    if (found === -1) { keys.push(g); vals.push(1); }
    else vals[found]++;
  }

  var intersection = 0;
  for (i = 0; i < lb - 1; i++) {
    g = b.charCodeAt(i) * 256 + b.charCodeAt(i + 1);
    for (var m = 0; m < keys.length; m++) {
      if (keys[m] === g && vals[m] > 0) { vals[m]--; intersection++; break; }
    }
  }

  return (2 * intersection) / (la - 1 + lb - 1);
}

// ============================================
// RESULT MAPPING
// ============================================

/**
 * Membentuk objek hasil ringkas untuk pop-up. Judul & detail sudah disiapkan
 * terpisah saat index dibangun, jadi di sini tidak ada parsing sama sekali.
 */
function buildSearchResultItem_(match, rank) {
  var display = match.display || { t: '', x: '' };
  return {
    rank: rank,
    row: match.row,
    score: match.score,
    percent: Math.round((match.score / 1000) * 100),
    col: match.col,
    colLabel: match.colLabel,
    title: display.t || '(tanpa label)',
    detail: display.x || ''
  };
}

/**
 * Mengambil nilai sel (1-based) sebagai teks bersih untuk tampilan.
 */
function cleanCell_(cells, colNumber) {
  var raw = cells[colNumber - 1];
  if (raw === null || raw === undefined) return '';
  var text = String(raw).trim();
  if (text.length > 120) text = text.substring(0, 117) + '...';
  return text;
}
