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
var SEARCH_FUZZY_BUDGET = 5000;
// Batas skor minimum agar sebuah baris dianggap relevan
var SEARCH_MIN_SCORE = 300;

// Kolom yang dianggap "kunci" (bonus skor kecil agar hasil lebih relevan)
var SEARCH_KEY_COLS = [3, 4, 5, 6, 14]; // C=No LF, D=Item, E=Kode, F=Spesifikasi, N=SN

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

  var html;
  try {
    var tpl = HtmlService.createTemplateFromFile('SearchBarDialog');
    tpl.initialKeywordJson = safeJsonForScript_(keyword);
    tpl.sheetNameJson = safeJsonForScript_(target.sheet.getName());
    tpl.keywordRangeJson = safeJsonForScript_(SEARCH_KEYWORD_RANGE);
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
 * @return {Object} { sheet, query, scannedRows, total, results[] }
 */
function searchKpmRows(query, limit) {
  var target = resolveSearchSheet_();
  var sheet = target.sheet;

  var maxResults = parseInt(limit, 10);
  if (isNaN(maxResults) || maxResults <= 0) maxResults = SEARCH_DEFAULT_LIMIT;
  maxResults = Math.min(maxResults, SEARCH_MAX_LIMIT);

  var qNorm = searchNormalize_(query);
  var qCompact = searchCompact_(qNorm);

  var response = {
    sheet: sheet.getName(),
    query: String(query || ''),
    scannedRows: 0,
    total: 0,
    results: []
  };
  if (!qCompact) return response;

  var lastRow = sheet.getLastRow();
  var lastCol = Math.min(Math.max(sheet.getLastColumn(), 1), SEARCH_TOTAL_COLS);
  if (lastRow < SEARCH_DATA_START_ROW) return response;

  var cached = readSearchGridCache_(sheet, lastRow, lastCol);
  var grid = cached.grid;
  var headerLabels = cached.headerLabels;

  var tokens = buildSearchTokens_(qNorm);
  var budget = { lev: 0, levMax: SEARCH_FUZZY_BUDGET };
  var best = [];

  for (var r = 0; r < grid.length; r++) {
    var rowValues = grid[r];
    var topScore = 0;
    var topCol = 0;
    var topText = '';
    var emptyRow = true;

    for (var c = 0; c < rowValues.length; c++) {
      var raw = rowValues[c];
      if (raw === null || raw === undefined) continue;
      var text = String(raw).trim();
      if (!text) continue;
      emptyRow = false;
      if (text.length > SEARCH_MAX_CELL_LEN) continue;

      var cNorm = searchNormalize_(text);
      var cCompact = searchCompact_(cNorm);
      if (!cCompact) continue;

      var score = searchScoreCell_(qNorm, qCompact, tokens, cNorm, cCompact, budget);
      if (score <= 0) continue;

      if (SEARCH_KEY_COLS.indexOf(c + 1) !== -1) {
        score = Math.min(1000, score + 15);
      }
      if (score > topScore) {
        topScore = score;
        topCol = c + 1;
        topText = text;
      }
    }

    if (emptyRow) continue;

    if (topScore >= SEARCH_MIN_SCORE) {
      best.push({
        row: SEARCH_DATA_START_ROW + r,
        score: topScore,
        col: topCol,
        colLabel: headerLabels[topCol - 1] || columnLetter_(topCol),
        text: topText,
        cells: rowValues
      });
    }
  }

  response.scannedRows = grid.length;

  best.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    var la = String(a.text).length;
    var lb = String(b.text).length;
    if (la !== lb) return la - lb;
    return a.row - b.row;
  });

  var limited = best.slice(0, maxResults);
  var results = [];
  for (var i = 0; i < limited.length; i++) {
    results.push(buildSearchResultItem_(limited[i], i + 1));
  }

  response.total = best.length;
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

  var label = String(sheet.getRange(row, 3).getDisplayValue() || '').trim();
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
 * Membaca blok data pencarian (baris 10 sampai terakhir, kolom 1..AB) beserta
 * label header. Hasilnya di-cache singkat di CacheService agar setiap ketikan
 * pada pop-up tidak memicu pembacaan ulang seluruh sheet.
 *
 * Cache hanya dipakai bila dimensi sheet masih sama (lastRow & lastCol) dan
 * masih dalam TTL; bila berubah, data dibaca ulang agar hasil tidak basi.
 */
function readSearchGridCache_(sheet, lastRow, lastCol) {
  var cacheKey = 'SEARCH_BAR_GRID_' + sheet.getSheetId() + '_' + lastRow + '_' + lastCol;
  var numRows = lastRow - SEARCH_DATA_START_ROW + 1;

  try {
    var cache = CacheService.getScriptCache();
    var hit = cache.get(cacheKey);
    if (hit) {
      var parsed = JSON.parse(hit);
      if (parsed && parsed.grid && parsed.grid.length === numRows) {
        return { grid: parsed.grid, headerLabels: parsed.headerLabels };
      }
    }
  } catch (cacheErr) {
    Logger.log("SearchBar cache read note: " + cacheErr.message);
  }

  var grid = sheet.getRange(SEARCH_DATA_START_ROW, 1, numRows, lastCol).getDisplayValues();
  var headerLabels = readSearchHeaderLabels_(sheet, lastCol);

  try {
    var wCache = CacheService.getScriptCache();
    var payload = JSON.stringify({ grid: grid, headerLabels: headerLabels });
    // CacheService membatasi 100KB per key; lewati cache bila terlalu besar.
    if (payload.length < 95000) {
      wCache.put(cacheKey, payload, 120);
    }
  } catch (wErr) {
    Logger.log("SearchBar cache write note: " + wErr.message);
  }

  return { grid: grid, headerLabels: headerLabels };
}

/**
 * Membersihkan cache grid Search Bar. Panggil ini setelah data sheet berubah
 * secara massal (mis. import/salin-tempel besar) agar hasil pencarian segar.
 */
function clearSearchBarCache_() {
  try {
    var sheet = resolveSearchSheet_().sheet;
    var cache = CacheService.getScriptCache();
    // Cache key memuat lastRow & lastCol, jadi hapus beberapa variasi yang mungkin.
    var lastCol = Math.min(Math.max(sheet.getLastColumn(), 1), SEARCH_TOTAL_COLS);
    var lastRow = sheet.getLastRow();
    var id = sheet.getSheetId();
    for (var dr = 0; dr <= 50; dr++) {
      cache.remove('SEARCH_BAR_GRID_' + id + '_' + (lastRow + dr) + '_' + lastCol);
      cache.remove('SEARCH_BAR_GRID_' + id + '_' + (lastRow - dr) + '_' + lastCol);
    }
  } catch (e) {
    Logger.log("clearSearchBarCache_ note: " + e.message);
  }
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
// NORMALIZATION & SIMILARITY ENGINE
// ============================================

/**
 * Normalisasi teks: lowercase, buang aksen, rapikan spasi.
 * Inilah yang membuat pencarian TIDAK case sensitive.
 */
function searchNormalize_(value) {
  if (value === null || value === undefined) return '';
  var s = String(value);
  if (s.length > 400) s = s.substring(0, 400);
  s = s.replace(/\u00a0/g, ' ').toLowerCase().trim();
  try {
    if (s.normalize) {
      s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
  } catch (e) { }
  return s.replace(/\s+/g, ' ');
}

/**
 * Bentuk "compact": hanya huruf & angka. Membuang spasi, garis miring, tanda
 * hubung, titik, dan sebagainya sehingga pencarian TIDAK format sensitive.
 * Contoh: "001/PPO/LF/IX/2026" -> "001ppolfix2026"
 */
function searchCompact_(norm) {
  return String(norm || '').toLowerCase().replace(/[^a-z0-9]/g, '');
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
 * Memecah kata kunci menjadi token (kata) untuk pencarian multi-kata.
 */
function buildSearchTokens_(qNorm) {
  var parts = String(qNorm || '').split(' ').filter(function (t) { return t !== ''; });
  var tokens = [];
  for (var i = 0; i < parts.length; i++) {
    var compact = searchCompact_(parts[i]);
    if (compact) tokens.push({ compact: compact, norm: parts[i] });
  }
  return tokens;
}

/**
 * Skor kemiripan satu sel terhadap kata kunci. Rentang 0..1000.
 */
function searchScoreCell_(qNorm, qCompact, tokens, cNorm, cCompact, budget) {
  if (!qCompact || !cCompact) return 0;

  var score = searchScorePair_(qNorm, qCompact, cNorm, cCompact, budget);
  if (score <= 0) return 0;

  // Varian tanpa leading zero: "001" harus cocok dengan "1"
  var qStripped = searchStripZeroPad_(qCompact);
  var cStripped = searchStripZeroPad_(cCompact);
  if (qStripped !== qCompact || cStripped !== cCompact) {
    var alt = searchScorePair_(qNorm, qStripped, cNorm, cStripped, budget);
    if (alt > score) score = alt;
  }

  // Pencarian multi-kata: setiap token dicocokkan terpisah (toleran urutan kata)
  if (tokens.length > 1) {
    var matched = 0;
    var total = 0;
    for (var i = 0; i < tokens.length; i++) {
      var tCompact = tokens[i].compact;
      var idx = cCompact.indexOf(tCompact);
      if (idx === -1) {
        idx = cStripped.indexOf(searchStripZeroPad_(tCompact));
      }
      if (idx !== -1) {
        matched++;
        total += 1000 - Math.min(320, idx * 4);
      }
    }
    if (matched > 0) {
      var coverage = matched / tokens.length;
      var avg = total / matched;
      var tokenScore;
      if (coverage >= 1) tokenScore = Math.round(avg * 0.80);
      else if (coverage >= 0.5) tokenScore = Math.round(avg * 0.50);
      else tokenScore = Math.round(avg * 0.28);
      if (tokenScore > score) score = tokenScore;
    }
  }

  return score;
}

/**
 * Skor dasar antara satu pasangan (kata kunci utuh vs isi sel).
 */
function searchScorePair_(qNorm, qCompact, cNorm, cCompact, budget) {
  if (!qCompact || !cCompact) return 0;

  var qLen = qCompact.length;
  var cLen = cCompact.length;

  // 1. Sama persis (setelah normalisasi format)
  if (qCompact === cCompact) return 1000;

  var ratio = Math.min(qLen, cLen) / Math.max(qLen, cLen);

  // 2. Sel diawali kata kunci
  if (cCompact.indexOf(qCompact) === 0) {
    return Math.round(930 + ratio * 50); // 930..980
  }

  // 3. Kata kunci ada di tengah sel
  var pos = cCompact.indexOf(qCompact);
  if (pos > 0) {
    return Math.max(700, Math.round(890 + ratio * 40 - Math.min(90, pos * 3)));
  }

  // 4. Cocok pada teks normal (mis. kata kunci mengandung spasi)
  if (qNorm && cNorm.indexOf(qNorm) !== -1) {
    return Math.max(700, Math.round(870 + ratio * 40));
  }

  // 5. Fuzzy (toleran salah ketik): Levenshtein / Dice coefficient
  if (qLen < 3 || qLen > 64 || cLen > 64) return 0;
  if (Math.abs(qLen - cLen) > Math.max(2, Math.ceil(qLen * 0.5))) return 0;
  if (!budget || budget.lev >= budget.levMax) return 0;
  if (qCompact.charAt(0) !== cCompact.charAt(0) &&
    cCompact.indexOf(qCompact.substring(0, 2)) === -1) {
    return 0;
  }

  budget.lev++;
  var lev = searchLevenshteinRatio_(qCompact, cCompact);
  var dice = searchDiceCoefficient_(qCompact, cCompact);
  var similarity = Math.max(lev, dice);
  if (similarity < 0.5) return 0;

  return Math.round(250 + similarity * 440); // 470..690
}

/**
 * Rasio kemiripan Levenshtein: 1 - (jarak / panjang terpanjang).
 */
function searchLevenshteinRatio_(a, b) {
  var la = a.length;
  var lb = b.length;
  if (!la || !lb) return 0;

  var prev = new Array(lb + 1);
  var cur = new Array(lb + 1);
  var i, j;

  for (j = 0; j <= lb; j++) prev[j] = j;

  for (i = 1; i <= la; i++) {
    cur[0] = i;
    var ca = a.charCodeAt(i - 1);
    for (j = 1; j <= lb; j++) {
      var cost = (ca === b.charCodeAt(j - 1)) ? 0 : 1;
      var v = prev[j] + 1;
      if (cur[j - 1] + 1 < v) v = cur[j - 1] + 1;
      if (prev[j - 1] + cost < v) v = prev[j - 1] + cost;
      cur[j] = v;
    }
    var swap = prev;
    prev = cur;
    cur = swap;
  }

  var distance = prev[lb];
  return 1 - (distance / Math.max(la, lb));
}

/**
 * Koefisien Dice berbasis bigram (tahan terhadap huruf tertukar).
 */
function searchDiceCoefficient_(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;

  var mapA = {};
  var i;
  for (i = 0; i < a.length - 1; i++) {
    var ga = a.substr(i, 2);
    mapA[ga] = (mapA[ga] || 0) + 1;
  }

  var intersection = 0;
  for (i = 0; i < b.length - 1; i++) {
    var gb = b.substr(i, 2);
    if (mapA[gb] && mapA[gb] > 0) {
      mapA[gb] = mapA[gb] - 1;
      intersection++;
    }
  }

  return (2 * intersection) / (a.length - 1 + b.length - 1);
}

// ============================================
// RESULT MAPPING
// ============================================

/**
 * Membentuk objek hasil yang ringkas & siap ditampilkan sebagai satu baris daftar.
 */
function buildSearchResultItem_(match, rank) {
  var cells = match.cells || [];
  var noLf = cleanCell_(cells, 3);
  var item = cleanCell_(cells, 4);
  var kode = cleanCell_(cells, 5);
  var spek = cleanCell_(cells, 6);
  var sn = cleanCell_(cells, 14);
  var pic = cleanCell_(cells, 15);
  var status = cleanCell_(cells, 23);
  var postDate = cleanCell_(cells, 2);

  var titleParts = [];
  if (noLf) titleParts.push(noLf);
  if (item) titleParts.push('Item ' + item);
  if (kode) titleParts.push(kode);
  if (!titleParts.length) {
    titleParts.push(spek || cleanCell_(cells, 8) || cleanCell_(cells, 7) || '(tanpa label)');
  }

  var detailParts = [];
  if (spek && titleParts.indexOf(spek) === -1) detailParts.push(spek);
  if (sn) detailParts.push('SN: ' + sn);
  if (status) detailParts.push('Status: ' + status);
  if (postDate) detailParts.push(postDate);

  return {
    rank: rank,
    row: match.row,
    score: match.score,
    percent: Math.round((match.score / 1000) * 100),
    col: match.col,
    colLabel: match.colLabel,
    matchedText: match.text,
    title: titleParts.join(' · '),
    detail: detailParts.join(' · '),
    noLf: noLf,
    item: item,
    kode: kode,
    spek: spek,
    pic: pic,
    status: status
  };
}

/**
 * Mengambil nilai sel (1-based) dari baris hasil pencarian sebagai teks bersih.
 */
function cleanCell_(cells, colNumber) {
  var raw = cells[colNumber - 1];
  if (raw === null || raw === undefined) return '';
  var text = String(raw).trim();
  if (text.length > 120) text = text.substring(0, 117) + '...';
  return text;
}
