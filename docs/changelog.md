# Changelog & History of Changes 📜

Dokumentasi historis lengkap mengenai evolusi arsitektur, refaktorisasi kode, peningkatan keamanan, perbaikan bug, dan optimasi performa sistem **KPM Line Feeding**.

---

## 🧭 Ringkasan Milestone Evolusi Sistem

| Versi | Tanggal / Fase | Sorotan Utama |
|:---:|:---|:---|
| **v1.0.0** | Awal Project | Arsitektur legacy dengan file HTML terpisah (`admin.html`, `user.html`), penulisan spreadsheet langsung tanpa proteksi. |
| **v2.0.0** | Migrasi Core | Konsolidasi logika bisnis ke Google Apps Script (`Web.gs`) sebagai *Single Source of Truth* dan format amplop respons terpadu. |
| **v3.0.0** | Hardening & RBAC | Implementasi otentikasi token (`ADMIN_TOKEN`, `DRIVER_TOKEN`), proteksi konkurensi `LockService`, validasi MIME foto, dan *status lockdown*. |
| **v4.0.0** | Unified Frontend | Pembangunan frontend tunggal berbasis Vue 3 + Vite + Tailwind CSS (`WKPM/combined-app`) dengan serverless proxy di Netlify. |
| **v5.0.0** | 5-Step Lifecycle | Pembaruan state machine 5 langkah (`Baru Dibuat` ➔ `Belum Berangkat` ➔ `Jalan` ➔ `Tiba` ➔ `Selesai`) dan pemisahan kolom rute. |
| **v6.0.0** | Multi-Item & Performa | Perbaikan penomoran multi-item, grouping material tanpa duplikasi No LF, normalisasi PIC uppercase, batching query, dan eliminasi error 504. |
| **v7.0.0** | Produksi & QR Assets | Verifikasi endpoint produksi Version 11 dan pembuatan generator QR Code akses portal (`qr code/`). |
| **v1P** | 2026-09-07 | **Production Ready Release**: Redesain total UI/UX spreadsheet menu & web app (M3 Expressive, SVG icons, Google quad-color), User Management & 4-tier RBAC (Super Admin ST), Interactive Tutorial Dialog, QR Auto-Login suite, Live Fleet Radar, dan penguatan arsitektur produksi. |
| **v8.0.0** | 2026-08-22 | **Deep High-Performance & Responsiveness Overhaul**: Multi-tier caching (`ScriptCache` + RAM), eliminasi `SpreadsheetApp.flush()`, pembacaan formula selektif 2-kolom, slice write-back bertarget, kompresi gambar off-thread via `createImageBitmap` + `OffscreenCanvas`, dan smart cache invalidation. |

---

## 📝 Catatan Perubahan Rinci Per Versi

---

### [Unreleased] - 2026-12-22

#### 🧹 Refactor Struktur Monorepo, Tahun Dinamis & Kebersihan `ScriptProperties`

- **Reorganisasi Monorepo**:
  - Backend Google Apps Script dipindah ke `apps/gas/` (`.clasp.json` diperbarui ke `rootDir: "apps/gas"`).
  - Skrip pengujian, benchmark, utilitas GAS, dan perkakas CLI dipisah rapi ke `scripts/tests/`, `scripts/bench/`, `scripts/gas/`, dan `scripts/tools/`.
  - Aset presentasi dipusatkan ke `presentation/assets/` (menghapus duplikasi di root dan `apps/web/public/`).
- **Kebersihan `ScriptProperties` & Migrasi Rate-Limit (`apps/gas/Auth.gs`)**:
  - Rate limiting login (`LOGIN_RATE_LIMIT_*`, maksimal 5 percobaan per 15 menit) dipindahkan dari `PropertiesService.getScriptProperties()` ke `CacheService.getScriptCache()` (TTL 900 detik), dan pengecekan *master bypass* dievaluasi sebelum rate limit agar token master tidak pernah memicu kunci rate limit.
  - `loginAuditLog_()` kini menulis `[LOGIN_AUDIT] ...` ke log eksekusi Apps Script (`Logger.log`) sehingga kuota 9 KB `ScriptProperties` tetap bersih.
  - Menambahkan helper `cleanupUnusedScriptProperties()` untuk membersihkan entri usang `LOGIN_AUDIT_*` / `LOGIN_RATE_LIMIT_*` terhadap daftar properti resmi (`ABOUT_LOGO_ID`, `KPM_ABOUT_LOGO_ID`, `ADMIN_TOKEN`, `DRIVER_TOKEN`, `FIREBASE_DB_URL`, `KPM_LOGO_ID`, `WEB_APP_BASE_URL`, `ST_SECRET_TOKEN`, `APP_VERSION`).
- **Penamaan Sheet & Tahun Dinamis (Year-Agnostic)**:
  - `apps/gas/KPMn.gs` menggunakan `MONITOR_SHEET_NAME = "Lf Monitor"` (dengan alias mundur `kpm monitor 2026`, `kpm monitor`, `monitor`). `TutorialDialog.html` juga diperbarui agar bebas tahun statis `2026` dan merujuk ke `Lf Monitor`.
  - `apps/gas/FixFormat.gs` menambahkan `resolveExpectedYearForRow_()` agar tahun target `NO LF` diturunkan dinamis dari `POST DATE`, anchor grup aktif, atau tahun berjalan (menggantikan hardcode `"2026"`), serta diverifikasi oleh `scripts/tests/test_fix_format.mjs` (**4 test** dalam `npm test`).
  - `apps/gas/About.gs` memperbarui `APP_NAME` menjadi `"Sistem Otomasi KPM"`, menghitung rentang tahun dinamis (`2026–<currentYear>`), dan memperbarui `EXPECTED_META_SEAL`.
  - `apps/web/src/components/LoginScreen.vue` kini menampilkan tahun copyright dinamis (`new Date().getFullYear()`).
- **Pemuatan Logo Tahan Gagal & Token Client Cleanup**:
  - `About.gs` (`getAboutLogoSafe()`) dan `Code.gs` (`getLogoSafe()`) kini memprioritaskan gambar Google CDN terkompresi (`=h180`) + validasi magic-byte binary `_detectImageMime_()` untuk menolak respons HTML error/login, dengan fallback ke `DriveApp` dan badge SVG Base64.
  - `AboutDialog.html` menambahkan rantai fallback `<img>` (`data-fallback-url`, `data-default-logo`) dan `referrerpolicy="no-referrer"` (juga diterapkan di `PrintKPM.html`).
  - `apps/web/src/stores/auth.js` menghapus fallback `import.meta.env.VITE_ADMIN_TOKEN` di `verifyMasterHash` sehingga sesi master memakai `'kpm_master_session'`.

---

### [Unreleased] - 2026-12-04

#### 🔌 Web Portal Dinonaktifkan & URL Bisa Dikonfigurasi

- **Status:** deployment produksi Vercel dihapus. `https://lnfd.vercel.app`
  mengembalikan **HTTP 404**. Project `linefeeding`, seluruh env var, kode
  sumber, dan backend Google Apps Script (@116) **tetap utuh dan hidup**.
  Panduan menghidupkan kembali: [`docs/REHOST_WEB.md`](REHOST_WEB.md).
- **Kenapa perlu perubahan kode sebelum menurunkan:** tiga modul menulis URL
  `lnfd.vercel.app` secara *hardcoded*, dan URL itu tertanam di **QR code yang
  dicetak fisik**. Tanpa perbaikan ini, setiap KPM yang dicetak selama situs
  mati akan menghasilkan QR yang tidak bisa dipindai.
- **URL web kini bisa dikonfigurasi tanpa mengubah kode**:
  - `getWebAppBaseUrl()` di [`WebConfig.gs`](../apps/gas/WebConfig.gs) membaca
    Script Property `WEB_APP_BASE_URL`, dengan fallback ke
    `WEB_CONFIG.DEFAULT_WEB_APP_BASE_URL`.
  - `setWebAppBaseUrl(url)` untuk mengubahnya dari editor, lengkap dengan
    validasi skema `http(s)` dan normalisasi trailing slash.
  - Dipakai oleh [`ShortLink.gs`](../apps/gas/ShortLink.gs) (short link `/r/…` dan
    `/s/…`), [`Auth.gs`](../apps/gas/Auth.gs) (QR login kartu ID), dan
    [`KPMn.gs`](../apps/gas/KPMn.gs) (QR fallback saat cetak KPM).
  - Variabel lama `WEB_APP_BASE_URL` (ShortLink.gs) dan `KPM_WEB_BASE_URL`
    (Auth.gs) dihapus; diganti resolver, menyisakan konstanta fallback saja.
- **Backup terverifikasi:** 14 aset situs live (HTML + 11 JS chunk + 3 CSS,
  662 KB) diunduh ke `scratch/vercel-backup-2026-12-04/` dan diverifikasi
  **identik byte-per-byte** (SHA-256) dengan hasil `npm run build` lokal.
- **Pengujian:** `scripts/tests/test_web_base_url.mjs` (7 test) — default, override
  via property, normalisasi trailing slash, property kosong, pemakaian di
  ShortLink & Auth, serta validasi `setWebAppBaseUrl()`.

---

#### ⚡ Optimasi Kecepatan Pencarian (Search Bar v4)

Tiga perbaikan berurutan, dari yang paling mendesak. Semuanya berangkat dari
satu temuan pengukuran: **92% waktu pencarian habis di round-trip
klien→server (250ms per panggilan), bukan di CPU** (CPU hanya 4%). Karena itu
optimasi algoritma skoring tidak akan berarti — yang menentukan adalah
*apakah pencarian berjalan sepenuhnya di browser* (0 round-trip) atau hybrid.

- **1. Perbaikan Cache Invalidation (bug korektnes)**:
  - *Masalah:* versi index dihitung dari `lastRow + lastColumn`
    ([`getSearchIndexVersion_`](../apps/gas/SearchBar.gs)). Mengedit ISI sel (ubah
    driver, status, PIC, spesifikasi) tidak mengubah jumlah baris, sehingga
    index cache tetap dianggap valid dan pencarian menyajikan **data basi
    hingga TTL 300 detik habis**.
  - *Masalah kedua:* `clearSearchBarCacheForSheet_()` tidak pernah dipanggil
    dari mana pun (tidak ada caller di `onEdit` maupun jalur tulis KPM).
  - *Solusi:* diganti mekanisme **generasi cache** yang disimpan di Document
    Properties (`SB_GEN_<sheetId>`). Setiap tulisan menaikkan satu angka, dan
    angka itu ikut masuk ke nama key index sehingga cache lama otomatis tidak
    terpakai.
  - *Efek samping positif:* invalidasi turun dari **1.600 panggilan
    `cache.remove()`** (loop 64 × 25) menjadi **1 get + 1 set**.
  - Invalidasi kini terpasang di: `onEdit`, `validateAndCreateKpm`,
    `validateAndUpdateStatus`, dan `fixFormat`.
- **2. Pemangkasan Payload Index 19%**:
  - *Masalah:* index berukuran 501 byte/baris. Komposisinya: `c` 58%, `d` 26%,
    `i` (nomor kolom) 15%.
  - *Solusi a —* kolom **X, Y, Z, AB tidak lagi diindeks** (`SEARCH_SKIP_COLS`).
    Keempat kolom ini berisi label hyperlink **konstan** di semua baris
    ("📷 Foto Asal", "📷 Foto Tiba", "🗺️ Buka Rute Maps", "📸 Bukti Diterima")
    karena `createHyperlinkFormula()` hanya mengganti URL. Selain membuang
    payload, ini juga menghilangkan noise nyata: mencari kata "foto" atau
    "maps" dulu mengembalikan **seluruh baris** sebagai hasil.
  - *Solusi b —* field `i` (array nomor kolom) diganti field `m` berupa
    **bitmask 28 karakter** `'0'/'1'`. Nomor kolom disimpulkan dari posisi bit.
  - *Hasil terukur:* **501 → 404 byte/baris (−19,3%)**. Pada anggaran payload
    yang sama, kapasitas mode klien naik dari 3.000 → **3.717 baris (+24%)**.
- **3. Partisi Index per Bulan (scope adaptif)**:
  - *Masalah:* mengirim SELURUH riwayat ke browser membuat payload membengkak
    seiring waktu, dan di atas ambang 3.000 baris dialog jatuh ke mode hybrid
    (250ms **per ketikan**). Ini yang disebut "cliff" performa.
  - *Solusi:* index kini membawa kunci bulan per baris (`k`, dari kolom B
    memakai parser yang **sama** dengan `RowFilter.gs`). Dialog hanya menerima
    `SEARCH_DEFAULT_MONTH_WINDOW = 3` bulan terakhir. Data lama tetap bisa
    dicari lewat tombol **"Cari semua arsip"** yang memanggil server.
  - *Integrasi dengan collapse:* bulan yang dilipat lewat
    `collapseOldestMonth()` **otomatis keluar dari scope pencarian**. Satu
    tindakan user mengendalikan dua hal sekaligus — tampilan sheet *dan* beban
    index — sesuai keputusan desain.
  - *Hasil terukur:* pada 12.000 baris, payload klien tetap **473 KB (3 bulan)
    dan tetap 0 round-trip** — sebelumnya 4.892 KB dan hybrid.
- **Pengaman Anti-Kehilangan Data**:
  - Baris tanpa `POST DATE` **tetap** disertakan dalam scope (tidak bisa
    ditentukan bulannya, jadi tidak boleh dibuang).
  - Bila **semua** bulan kebetulan dilipat, scope tidak dibiarkan kosong —
    fallback ke bulan terbaru agar pencarian tidak kehilangan seluruh data.
  - UI wajib memberi tahu cakupan ("· Jan 2026 – Mar 2026") dan menyediakan
    jalan keluar lewat tombol "Cari semua arsip".
- **Pengujian**:
  - `scripts/tests/test_search_scope.mjs` (7 test) — partisi, integrasi collapse,
    baris tanpa tanggal, kondisi semua-bulan-dilipat, dan konsistensi parser.
  - `test_search_bar.mjs` naik ke 22 test, termasuk regresi bugfix
    **"edit sel tanpa ubah jumlah baris harus menggugurkan cache"** (Test 21)
    dan "pencarian tidak boleh menaikkan generasi" (Test 22).
  - Benchmark baru: `scripts/bench/bench_index_payload.mjs` (ukuran payload),
    `scripts/bench/bench_index_optimize.mjs` (dampak kandidat), `scripts/bench/bench_search_e2e.mjs`
    (waktu ketik end-to-end).

---

#### 🗂️ Month Row Filter — Collapse & Expand Bulan Tertua (`RowFilter.gs`)

- **Fitur Baru**:
  - `collapseOldestMonth()` menyembunyikan seluruh baris data milik **satu bulan tertua** pada sheet monitor, ditentukan otomatis dari kolom B (`POST DATE`).
  - `expandCollapsedMonth()` adalah kebalikannya (*undo*): membuka kembali **tepat** rentang baris yang tadi disembunyikan.
  - Keduanya dipanggil manual dari Apps Script Editor. Tidak ada item menu dan tidak ada action API baru — fitur murni operasi tampilan spreadsheet.
- **Lipatan Bertumpuk (Stack)**:
  - `collapseOldestMonth()` **boleh dipanggil berkali-kali**; setiap panggilan melipat satu bulan berikutnya yang belum terlipat. Bulan yang sudah dilipat dilewati, sehingga selalu ada kemajuan.
  - `expandCollapsedMonth()` membuka **satu** bulan per panggilan, yaitu bulan yang **terakhir** dilipat (LIFO / perilaku undo). Panggil berulang untuk membuka semuanya.
  - State disimpan sebagai tumpukan (`stack`) di Document Properties. State format lama (v1, satu bulan) **dimigrasikan otomatis** saat dibaca, sehingga lipatan yang sudah ada tidak hilang setelah pembaruan.
  - `getCollapsedMonths()` mengembalikan **seluruh** bulan terlipat — dipakai Search Bar untuk mengecualikan semuanya dari scope pencarian, bukan hanya lapisan teratas.
  - `isRowInCollapsedMonth()` kini memeriksa **semua** lapisan, bukan hanya yang teratas.
- **Deteksi Bulan yang Tangguh**:
  - Helper `_parsePostDateToMonthKey_()` menangani **dua format** isi kolom B yang hidup berdampingan di sheet ini: objek `Date` asli (ditulis `DummyData.gs`) dan string `"dd/MM/yyyy HH:mm:ss"` (ditulis `KpmAction.gs`). Format ISO `yyyy-MM-dd` juga dikenali sebagai cadangan.
  - Bulan tertua dipilih berdasarkan **nilai**, bukan urutan baris, dan dibandingkan lewat kunci numerik `year * 12 + (month - 1)` sehingga urutan lintas tahun (Des 2025 vs Jan 2026) tetap benar.
  - Baris dengan Post Date kosong atau tidak dapat diurai **tidak** ikut disembunyikan, karena tidak bisa diatribusikan ke bulan mana pun.
- **Zero Single-Cell Loop**:
  - `_toContiguousRanges_()` menggabungkan baris berurutan menjadi rentang, sehingga `hideRows()`/`showRows()` dipanggil **per rentang**, bukan per baris. 30 baris sebulan = 1 panggilan API, sesuai aturan di [`.agents/rules/gas_best_practices.md`](../.agents/rules/gas_best_practices.md).
  - Pembacaan Post Date dilakukan dalam satu batch `getRange(...).getValues()`.
- **State Persisten & Aman**:
  - Rentang yang disembunyikan dicatat di Document Properties (`COLLAPSED_MONTH_RANGES_V1`) sebagai **tumpukan**, lengkap dengan `sheetId`, label bulan, `rowCount`, dan timestamp, sehingga undo tetap akurat setelah spreadsheet ditutup.
  - `collapseOldestMonth()` melewati bulan yang sudah dilipat, sehingga panggilan berulang selalu melipat bulan berikutnya dan tidak pernah mengulang bulan yang sama.
  - Saat undo, rentang di-*clamp* ke `getMaxRows()`, sehingga tidak error bila user sempat menghapus/menyisipkan baris setelah collapse.
  - Hanya membuka baris yang dicatat tool; baris yang user sembunyikan manual tidak tersentuh.
- **Integrasi Search Bar**:
  - `goToSearchRow()` ([`SearchBar.gs`](../apps/gas/SearchBar.gs)) membuka satu baris lebih dulu bila baris target sedang terlipat. Tanpa ini, memilih hasil pencarian akan mendarat di baris tak terlihat dan layar seolah tidak bergerak.
  - Kegagalan fitur lipatan sengaja tidak memblokir navigasi (dibungkus `try/catch`).
- **Catatan Penting Soal Performa**:
  - Fitur ini **bukan** optimasi kecepatan pencarian. `buildSearchIndex_()` membaca rentang kontigu via `getDisplayValues()`, dan fungsi tersebut tetap mengembalikan baris tersembunyi — sehingga waktu pencarian tidak berubah.
  - Manfaatnya murni **UX**: pandangan user tidak dibanjiri ribuan baris bulan lama.
- **Pengujian**:
  - `scripts/tests/test_row_filter.mjs` (**18 test**) mencakup: deteksi campuran tipe sel, pemilihan berdasarkan nilai, pengabaian Post Date kosong, jaminan satu panggilan `hideRows` per rentang, bulan terpecah dua blok, undo dengan rentang identik, undo tanpa state, **collapse berulang yang menumpuk**, **semua bulan dilipat**, **undo berlapis LIFO**, siklus collapse→expand→collapse, sheet monitor tidak ditemukan, akurasi `isRowInCollapsedMonth()`, perbandingan lintas tahun, unit test `_toContiguousRanges_`, **migrasi state v1→v2**, `getCollapsedMonths()`, dan pemeriksaan semua lapisan.
  - Didaftarkan sebagai `npm run test:rowfilter` dan disertakan dalam rantai `npm test` (CI otomatis mencakup).

---
### [v1P] - 2026-09-07
#### 🚀 Rilis Resmi Produksi (Production Ready Milestone)
- **UI/UX Overhaul Menyeluruh**:
  - Menu Google Sheets berjenjang (*Hierarchical Submenus*) mengisolasi operasi pemeliharaan dan mencegah salah klik.
  - Dialog interaktif `TutorialDialog.html` dengan pencarian instan dan timeline operasional.
  - Dialog `MasterKPM.html` dengan live preview nomor surat KPM secara real-time.
  - Web App Vue 3 dipoles dengan Material Design 3 Expressive, SVG icon system (`Icon.vue`), Breadcrumb bar, Google Quad-Color ambient glows, dan responsive mobile touch targets >= 44px.
- **Role-Based Access Control (4-Tier RBAC) & Super Admin**:
  - Penambahan panel khusus `UserManagementPanel.vue` untuk manajemen akun pengguna secara visual.
  - Peran Super Admin / IT (`ST` - Setyo Guntur Samudro) dengan bypass login aman via token QR, dual-mode switcher (Admin ⇄ Driver), dan status override.
- **Generator QR Code Akses Portal & Kartu Cetak**:
  - Script otomatisasi `scripts/generate_qr.mjs` menghasilkan QR code beresolusi tinggi untuk Super Admin ST, Universal Portal, dan Driver Portal.
  - Template cetak fisik siap pakai `assets/qr-codes/print_qr_codes.html` untuk display meja workshop dan driver clipboard.
- **Integrasi Versioning v1P**:
  - Standarisasi nomor versi `v1P (Production Ready)` pada `About.gs`, `AboutDialog.html`, `WebConfig.gs`, `App.vue`, `LoginScreen.vue`, dan dokumentasi resmi.

---

### [v8.0.0] - 2026-08-22
#### ⚡ Optimasi Performa Mendalam & Peningkatan Responsivitas Sistem
- **Multi-Tier Caching untuk Seluruh Material Catalog (`Code.gs`)**:
  - *Masalah:* Setiap pengetikan kode material atau pembuatan KPM membaca sheet `DataBase` berulang-ulang melalui RPC spreadsheet yang lambat.
  - *Solusi:* Diimplementasikan fungsi `getMaterialDatabaseMap()` yang memuat seluruh katalog material ke dalam RAM dan `ScriptCache` (TTL 6 jam) dengan skema chunking aman (>100KB). Fungsi `getMaterialByKode(kode)` kini beroperasi secara instan ($O(1)$ di memori).
- **Pembacaan Formula Selektif 2 Kolom (`Web.gs`)**:
  - *Masalah:* `getKpmMonitoringData` sebelumnya memanggil `range.getFormulas()` dan `range.getValues()` untuk seluruh 24 kolom sheet, menghasilkan network payload yang sangat besar.
  - *Solusi:* `photoFormulas` kini hanya membaca 2 kolom foto (Kolom W & X), memangkas data transfer dari Google Sheets sebesar lebih dari 60%.
- **Penulisan Bounded Slice pada Pembaruan Status (`Web.gs`)**:
  - *Masalah:* `validateAndUpdateStatus` menulis kembali seluruh matriks spreadsheet ribuan baris (`fullRange.setValues(allData)`), memicu latency tinggi.
  - *Solusi:* Sistem kini menghitung batas indeks baris yang berubah (`minIdx` hingga `maxIdx`) dan hanya menulis irisan baris yang terpengaruh (`allData.slice(minIdx, maxIdx + 1)`).
- **Caching Target Google Drive Folder (`Web.gs`)**:
  - *Masalah:* `DriveApp.getFoldersByName()` memindai seluruh direktori Google Drive setiap kali personel mengunggah foto bukti.
  - *Solusi:* Fungsi `getTargetDriveFolder()` menyimpan ID folder di `ScriptCache` (TTL 6 jam) dan RAM, sehingga foto disimpan langsung via `DriveApp.getFolderById()`.
- **Chunked Caching & Instant Invalidation untuk Monitoring API (`Web.gs`)**:
  - *Solusi:* Data monitoring di-cache di `ScriptCache` (TTL 60 detik) dengan pembagian chunking. Cache langsung dibersihkan (*invalidated*) secara instan ketika KPM baru dibuat, status diperbarui, atau KPM diarsipkan.
- **Smart Refresh & Cache Bypass pada Frontend (`WKPM/combined-app`)**:
  - *Solusi:* Tombol "↻ Segarkan" / "↻" pada frontend secara eksplisit mengirim parameter `&refresh=true` untuk mem-bypass cache saat pengguna menginginkan data terbaru secara instan.
- **Kompresi Foto Off-Main-Thread (`App.vue`)**:
  - *Solusi:* Fungsi `compressImage()` memanfaatkan `createImageBitmap` dan `OffscreenCanvas` agar proses *decoding* dan *resizing* foto resolusi tinggi berjalan di *background thread* tanpa memblokir UI browser pada perangkat mobile.
- **Optimasi `onEdit` Spreadsheet Engine (`KPMn.gs`)**:
  - *Solusi:* Menambahkan `_cachedPrevActiveRow` untuk menghindari pembacaan ganda blok baris sebelumnya, prekomputasi `MONITOR_SHEET_NAME_LOWER`, pemangkasan penulisan downstream sync ke baris yang benar-benar terscan, dan eliminasi loop `getValue()` sel demi sel pada `printKpmM()`.

---

### [v7.0.0] - 2026-08-22
#### 🌟 Fitur Baru & Rilis Produksi
- **QR Code Portal Generator**:
  - Membuat script [`generate_qr.mjs`](file:///d:/MyCode/KPMscirpt/generate_qr.mjs) untuk menghasilkan QR Code beresolusi tinggi 1000×1000 PNG untuk Admin Portal (`/kpm`) dan Personel Driver Portal (`/kpm/personel`).
  - Menyediakan layout cetak siap pakai di [`qr code/print_qr_codes.html`](file:///d:/MyCode/KPMscirpt/qr%20code/print_qr_codes.html) untuk kebutuhan lamination / display di meja workshop.
- **Dokumentasi Komprehensif**:
  - Membuat [`README.md`](file:///d:/MyCode/KPMscirpt/README.md) di root workspace mencakup arsitektur, alur state machine, skema kolom A-X, spesifikasi API, dan panduan deployment.
  - Membuat [`History/change.md`](file:///d:/MyCode/KPMscirpt/History/change.md) sebagai catatan historis seluruh perubahan teknis.

---

### [v6.0.0] - 2026-08-21
#### 🐛 Perbaikan Bug Kritis & Optimasi Performa
- **Perbaikan Overwriting Baris Multi-Material (`barisKosong`)**:
  - *Masalah:* Fungsi `validateAndCreateKpm` sebelumnya mencari baris kosong hanya dengan memeriksa kolom C (`No LF`). Untuk KPM dengan banyak barang di mana baris 2 & 3 tidak memiliki No LF berulang, pembuatan KPM baru menimpa (*overwrite*) barang ke-2 dan ke-3 dari KPM sebelumnya.
  - *Solusi:* `barisKosong` diperbarui menggunakan `Math.max(MONITOR_START_ROW, sheet.getLastRow() + 1)` sehingga memeriksa seluruh kolom A–X dan selalu menambahkan baris setelah baris data terakhir.
- **Dukungan Grouping Multi-Material pada Monitoring Dashboard**:
  - *Masalah:* `getKpmMonitoringData` sebelumnya melewati baris yang memiliki nilai `No LF` kosong (`if (!kpm) continue;`), menyebabkan item barang ke-2 dan seterusnya hilang dari tampilan dashboard.
  - *Solusi:* Ditambahkan pelacak state `lastSeenKpm`, `lastSeenPic`, `lastSeenProyek`, dll. Baris anak (*child items*) otomatis mewarisi metadata induk sehingga semua barang tampil lengkap pada kartu KPM di web.
- **Normalisasi PIC Huruf Kapital (Data Validation Error O10 / O12)**:
  - *Masalah:* Validasi data Google Sheets pada kolom O menolak nama PIC berhuruf campuran (contoh: `"Aang"` ditolak dengan pesan `Masukkan salah satu nilai: EKO, RULI, EGI, NUGRAHA, TAUFIQ, AANG`).
  - *Solusi:* `WEB_CONFIG.PICS` disesuaikan ke format uppercase dan fungsi `validateAndCreateKpm` serta `validateAndUpdateStatus` otomatis mengonversi input nama PIC ke uppercase yang cocok sebelum disimpan ke spreadsheet.
- **Penyertaan Status "Selesai" pada Validasi Dropdown (Cell V13)**:
  - *Masalah:* Pengarsipan KPM ke status `"Selesai"` gagal karena dropdown validasi kolom V hanya mengizinkan 4 status awal.
  - *Solusi:* Menambahkan `KPM_STATUS.SELESAI` ke dalam aturan validasi di `setupTrackingHeaders()` dan `getMasterData()`.
- **Eliminasi Error 504 Gateway Timeout di Netlify**:
  - *Masalah:* Operasi Google Apps Script (Drive upload + Sheets sync) membutuhkan waktu ~11-12 detik pada beban awal, sedangkan default timeout Netlify Function adalah 10 detik.
  - *Solusi:* Mengonfigurasi `timeout = 26` pada `[functions."api"]` di [`netlify.toml`](file:///d:/MyCode/KPMscirpt/WKPM/combined-app/netlify.toml).
- **Batching Status Updates pada Pembacaan Data Monitoring**:
  - *Masalah:* Pengecekan KPM lama (> 5 menit) di `getKpmMonitoringData` memanggil `setValue()` sel demi sel secara berulang, menimbulkan latency tinggi (500ms per panggilan).
  - *Solusi:* Seluruh pembaruan status dikumpulkan dalam array `pendingStatusRowUpdates` dan ditulis dalam **1 kali pemanggilan batch** `setValues()`.
- **Penyempurnaan Proteksi Concurrency (`LockService`)**:
  - Mengganti `lock.waitLock(15000)` dengan `lock.tryLock(15000)` dan menambahkan pengecekan `if (lockAcquired)` pada blok `finally` untuk mencegah error pelepasan lock yang tidak terakuisisi.

---

### [v5.0.0] - 2026-08-21
#### 🔄 Refaktorisasi State Machine & Kolom Rute
- **Transisi ke Alur 5 Status**:
  - Memperkenalkan alur hidup KPM: `Baru Dibuat` ➔ `Belum Berangkat` ➔ `Jalan` ➔ `Tiba` ➔ `Selesai`.
  - Membuat fungsi pembantu `normalizeKpmStatus()` untuk menjaga kompatibilitas mundur dengan data spreadsheet lama yang menggunakan label `"Berangkat"`.
- **Pemisahan Kolom Rute Workshop**:
  - Kolom Q dialokasikan khusus untuk `Dari` (Workshop Keberangkatan) dan Kolom R dialokasikan khusus untuk `Tujuan` (Workshop Kedatangan).
  - Menambahkan normalisasi otomatis untuk baris legacy yang menyimpan string rute gabungan (`"Candi Sewu ➔ Tiron"`).
- **Pembaruan Filter Portal Driver**:
  - Portal Driver diperbarui agar hanya menampilkan KPM dengan status `Belum Berangkat` atau `Jalan` (menyembunyikan status `Baru Dibuat` dan `Tiba`).

---

### [v4.0.0] - 2026-08-20
#### 💻 Pembangunan Frontend Terpadu (Unified Web App)
- **Migrasi ke Single Page Application (SPA)**:
  - Membangun aplikasi terpadu berbasis Vue 3 (Composition API) + Vite + Tailwind CSS di folder `WKPM/combined-app`.
  - Mengintegrasikan rute `/kpm` untuk Admin Dashboard dan `/kpm/personel` untuk Personel Driver dalam satu bundle aplikasi.
- **Serverless Netlify Proxy (`api.mjs`)**:
  - Membuat fungsi serverless Netlify di `netlify/functions/api.mjs` untuk menginjeksi token otentikasi secara server-side (`process.env.ADMIN_TOKEN` dan `process.env.DRIVER_TOKEN`), sehingga token tidak terekspos di kode sumber browser.
- **Kompresi Foto di Sisi Klien**:
  - Menambahkan fungsi `compressImage()` di browser untuk mengompres foto beresolusi tinggi menjadi JPEG kualitas 72% dengan batas lebar 1000px sebelum dikonversi ke Base64, menghemat waktu upload dan kuota mobile.
- **Pembersihan File Legacy**:
  - Menghapus file HTML terpisah yang sudah tidak digunakan (`generate.html`, `index.html`, `index.hmtl`).

---

### [v3.0.0] - 2026-08-19
#### 🛡️ Penguatan Keamanan & Role-Based Access Control (RBAC)
- **Penghapusan Kredensial Hardcoded**:
  - Menghapus seluruh token default dari kode sumber [`Web.gs`](file:///d:/MyCode/KPMscirpt/Web.gs) dan frontend scripts.
  - Memindahkan penyimpanan rahasia ke Google Apps Script `ScriptProperties` (`ADMIN_TOKEN` dan `DRIVER_TOKEN`).
- **Otorisasi Berbasis Peran Ganda**:
  - Membatasi aksi administratif (`createKpm`, `archiveKpm`, `getMonitoring`) khusus untuk pemegang `ADMIN_TOKEN`.
  - Membatasi peran Driver hanya dapat mengakses `getDeliveries` dan `updateStatus`.
- **Status Lockdown pada Pembuatan KPM**:
  - Parameter status dari sisi klien diabaikan secara mutlak pada fungsi `validateAndCreateKpm`. Status awal KPM baru selalu dipaksa menjadi `Baru Dibuat`.
- **Validasi Ketat Format Material & Foto**:
  - Parser JSON material baru yang menolak JSON malformed (*no fallthrough*).
  - Validasi kuantitas positif angka (`/^\d+(?:\.\d+)?$/`) dan batas maksimal 100 item per KPM.
  - Validasi MIME type foto (`image/jpeg`, `image/jpg`, `image/png`, `image/webp`) dan batas ukuran maksimal ~5MB.

---

### [v2.0.0] - 2026-08-18
#### ⚙️ Standardisasi Backend API
- **Google Apps Script sebagai Single Source of Truth**:
  - Memindahkan seluruh logika validasi rute, status transisi, dan kalkulasi durasi perjalanan ke sisi server ([`Web.gs`](file:///d:/MyCode/KPMscirpt/Web.gs)).
- **Format Amplop Respons Terpadu**:
  - Semua output `doGet` dan `doPost` distandarisasi dalam amplop JSON `{ success: boolean, action: string, data: any, error: object|null }`.
- **Penanganan Hyperlink Google Drive**:
  - Membuat helper `extractHyperlinkUrl()` untuk mengekstrak URL Drive bersih dari formula `=HYPERLINK("...", "[Link]")` maupun nilai teks biasa.

---

### [v1.0.0] - 2026-08-15
#### 🧱 Implementasi Awal (Legacy Baseline)
- Sheet database `"KPM Monitor 2026"` di Google Sheets.
- File HTML mandiri (`admin.html` dan `user.html`) dengan panggilan `fetch(..., { mode: 'no-cors' })`.
- Skrip engine spreadsheet awal di [`KPMn.gs`](file:///d:/MyCode/KPMscirpt/KPMn.gs) dan antarmuka cetak di [`PrintKPM.html`](file:///d:/MyCode/KPMscirpt/PrintKPM.html).

---

## 🏆 Matriks Penyelesaian Isu & Technical Debt

| Isu / Kebutuhan | Solusi Teknis yang Diterapkan | Status |
|:---|:---|:---:|
| Penolakan request tanpa token | Middleware `authenticateRequest()` berbasis `ScriptProperties` | ✅ Selesai |
| Token terekspos di browser source | Netlify Function Proxy (`api.mjs`) menyuntikkan token dari env | ✅ Selesai |
| Status ilegal saat KPM dibuat | Enforced status lockdown `statusKPM = KPM_STATUS.BARU_DIBUAT` | ✅ Selesai |
| Duplikasi KPM saat klik bersamaan | `LockService.getScriptLock()` dengan timeout 15 detik | ✅ Selesai |
| Upload foto gagal tapi status maju | Throw `PHOTO_UPLOAD_FAILED` dan abort status update | ✅ Selesai |
| Multi-item KPM tertimpa | `barisKosong` mendeteksi `getLastRow() + 1` di seluruh kolom A-X | ✅ Selesai |
| Multi-item hilang di monitoring | Grouping data anak ke induk KPM via `lastSeenKpm` | ✅ Selesai |
| Cell validation error pada PIC | Auto-normalisasi nama PIC ke uppercase (`AANG`, `EKO`, dll.) | ✅ Selesai |
| Cell validation error pada Selesai | Menyertakan `Selesai` pada data validation dropdown kolom V | ✅ Selesai |
| 504 Gateway Timeout di Netlify | Konfigurasi timeout 26s & batch status update di `Web.gs` | ✅ Selesai |
| Akses mobile lapangan yang lambat | Kompresi JPEG 72% di browser & penyediaan kartu QR Code fisik | ✅ Selesai |
