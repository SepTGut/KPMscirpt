/**
 * macros.gs
 * ---------
 * Google Sheets Macro definitions and keyboard shortcut mappings.
 *
 * CARA MENGAKTIFKAN SHORTCUT DI GOOGLE SHEETS:
 * 1. Buka spreadsheet Google Sheets "KPM Monitor".
 * 2. Di menu atas, klik: Ekstensi (Extensions) > Makro (Macros) > Impor makro (Import macro).
 * 3. Cari fungsi "macroPrintKpmDocument" lalu klik "Tambahkan fungsi" (Add function).
 * 4. Buka kembali: Ekstensi > Makro > Kelola makro (Manage macros).
 * 5. Isi angka shortcut, misalnya: 1 (akan menjadi: Ctrl + Alt + Shift + 1).
 * 6. (Opsional) Ulangi untuk "macroPrintKpmBlank" dengan angka 2 (Ctrl + Alt + Shift + 2).
 *
 * Setelah disetel, pengguna cukup memilih baris KPM lalu menekan:
 *   Windows/ChromeOS: Ctrl + Alt + Shift + 1
 *   macOS:            Cmd + Option + Shift + 1
 * untuk langsung mencetak Dokumen KPM tanpa membuka menu atau mencetak grid tabel sheet.
 */

/**
 * Macro Shortcut: Cetak Dokumen KPM dari baris aktif
 * Default binding: Ctrl + Alt + Shift + 1 (Mac: Cmd + Option + Shift + 1)
 */
function macroPrintKpmDocument() {
  if (typeof printKpmM === 'function') {
    printKpmM();
  } else {
    SpreadsheetApp.getUi().alert("Fungsi printKpmM() tidak ditemukan.");
  }
}

/**
 * Macro Shortcut: Cetak Lembar KPM Kosong (Blank Sheet)
 * Default binding: Ctrl + Alt + Shift + 2 (Mac: Cmd + Option + Shift + 2)
 */
function macroPrintKpmBlank() {
  if (typeof printKpmBlank === 'function') {
    printKpmBlank();
  } else {
    SpreadsheetApp.getUi().alert("Fungsi printKpmBlank() tidak ditemukan.");
  }
}

/**
 * Macro Shortcut: Loncat ke Baris Terakhir Berisi Data
 * Default binding: Ctrl + Alt + Shift + 3 (Mac: Cmd + Option + Shift + 3)
 */
function macroGoToLatestRow() {
  if (typeof goToLatestRow === 'function') {
    goToLatestRow();
  }
}

/**
 * Macro Shortcut: Loncat ke Baris Baru Kosong (Siap Ketik)
 * Default binding: Ctrl + Alt + Shift + 4 (Mac: Cmd + Option + Shift + 4)
 */
function macroGoToNextEmptyRow() {
  if (typeof goToNextEmptyRow === 'function') {
    goToNextEmptyRow();
  }
}

/**
 * Macro Shortcut: Buka Search Bar (Pencarian Cepat)
 * Default binding: Ctrl + Alt + Shift + 5 (Mac: Cmd + Option + Shift + 5)
 *
 * Kata kunci dibaca dari sel merge J4:L5 pada sheet aktif, lalu pop-up
 * menampilkan daftar baris paling mirip (terdekat -> terjauh).
 */
function macroOpenSearchBar() {
  if (typeof openSearchBar === 'function') {
    openSearchBar();
  } else {
    SpreadsheetApp.getUi().alert("Fungsi openSearchBar() tidak ditemukan.");
  }
}

