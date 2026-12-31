# KPM Line Feeding Tracking System 📦⚡

<div align="center">

![Project Version](https://img.shields.io/badge/version-v1P--PROD-2ea44f?style=for-the-badge&logo=semver)
![Vue 3](https://img.shields.io/badge/Vue.js_3-35495E?style=for-the-badge&logo=vuedotjs&logoColor=4FC08D)
![Vite](https://img.shields.io/badge/Vite_6-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Google Apps Script](https://img.shields.io/badge/Google_Apps_Script-4285F4?style=for-the-badge&logo=google&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase_RTDB-FFCA28?style=for-the-badge&logo=firebase&logoColor=black)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel_Edge-000000?style=for-the-badge&logo=vercel&logoColor=white)
![Capacitor](https://img.shields.io/badge/Capacitor_7-119EFF?style=for-the-badge&logo=capacitor&logoColor=white)

<p align="center">
  <b>Sistem Manajemen & Pelacakan Kartu Permintaan Material (KPM) Line Feeding Terpadu</b><br>
  Real-time Fleet Radar • Strict State Machine • Google Sheets Cloud Database • Hybrid Web & Mobile Native Architecture
</p>

[🌐 Live Web Portal](https://lnfd.vercel.app) ⚠️ *dinonaktifkan — lihat [panduan rehost](docs/REHOST_WEB.md)* • [📱 Download Driver APK](https://github.com/SepTGut/KPMscirpt/releases) • [📇 Akses Kartu QR](assets/qr-codes/print_qr_codes.html)

</div>

---

## Daftar Isi

- [Arsitektur Sistem](#arsitektur-sistem)
- [Struktur Repositori Monorepo](#struktur-repositori-monorepo)
- [Fitur Utama](#fitur-utama)
- [Alur State Machine Status KPM](#alur-state-machine-status-kpm)
- [Modul Backend Google Apps Script](#modul-backend-google-apps-script)
- [Struktur Database Spreadsheet (Kolom A-AB)](#struktur-database-spreadsheet-kolom-a-ab)
- [Hak Akses & Keamanan Sistem](#hak-akses--keamanan-sistem-4-tier-rbac)
- [Panduan Instalasi & Deployment](#panduan-instalasi--deployment)
  - [1. Jalankan via Docker (Lokal)](#1-jalankan-via-docker-lokal)
  - [2. Deploy Web Portal (Vercel)](#2-deploy-web-portal-vercel)
  - [3. Deploy Backend Google Apps Script](#3-deploy-backend-google-apps-script)
  - [4. Build APK Driver Android](#4-build-apk-driver-android)
  - [5. Menjalankan Lokal Development](#5-menjalankan-lokal-development)
- [Perintah Pintas Automasi (up & syc)](#perintah-pintas-automasi-up--syc)
- [Pengujian Otomatis & Diagnostik](#pengujian-otomatis--diagnostik)
- [Tentang Pembuat & Lisensi](#tentang-pembuat--lisensi)

---

## Arsitektur Sistem

Sistem ini menggabungkan ekosistem **Google Cloud**, **Firebase Realtime Database**, **Vercel Edge**, **Docker Containers**, dan **Android Native**.

```mermaid
flowchart TD
    subgraph Clients["📱 Antarmuka Klien"]
        DriverApp["📱 Driver Mobile App<br/>(Capacitor 7 + Vue 3)"]
        WebPortal["💻 Web Portal Admin & Ekspedisi<br/>(Vue 3 + Leaflet Radar)"]
    end

    subgraph Streaming["⚡ Real-time Fleet Layer"]
        Firebase["🔥 Firebase RTDB<br/>/active_tracking/{kpmId}"]
    end

    subgraph Backend["⚙️ Cloud State Machine & API"]
        VercelProxy["▲ Vercel Edge Serverless Proxy<br/>/api"]
        DockerProxy["🐳 Standalone Docker Server<br/>server.mjs (Port 3000)"]
        GAS["🛡️ Google Apps Script Modular<br/>(apps/gas/*.gs REST Controller)"]
    end

    subgraph StorageLayer["💾 Persistence Layer"]
        Sheets["📊 Google Sheets<br/>- Lf Monitor / alias KPM Monitor 2026 (Col A-AB)<br/>- T.Log (Cold Retention Archive)<br/>- Users (RBAC) & Recipients (Penerima)"]
        Drive["📁 Google Drive<br/>Folder Foto Bukti Muat, Tiba & Diterima"]
    end

    DriverApp -->|"Streaming GPS (10s)"| Firebase
    DriverApp -->|"Direct POST Status & Foto"| GAS
    WebPortal -->|"Polling Radar Visual (3s)"| Firebase
    WebPortal -->|"API Requests"| VercelProxy
    WebPortal -->|"Local API Requests"| DockerProxy
    VercelProxy -->|"Secure HTTPS Forward"| GAS
    DockerProxy -->|"Secure HTTPS Forward"| GAS
    GAS -->|"Batch Data Sync"| Sheets
    GAS -->|"Photo Upload Stream"| Drive
```

---

## Struktur Repositori Monorepo

```text
KPMscirpt/
├── .agents/                      # AI agents, rules & automated workflows
├── .github/                      # GitHub Actions CI/CD workflows
│   ├── workflows/ci.yml          # Build test & cryptographic seal validator
│   ├── workflows/lint.yml        # Markdown standards validator
│   └── workflows/release-apk.yml # Automated signed APK publisher
├── apps/                         # 3 Komponen Inti Sistem (GAS, Web, Mobile APK)
│   ├── gas/                      # Backend Google Apps Script & Add-on Sheet (Clasp rootDir: "apps/gas")
│   │   ├── About.gs              # Proteksi Digital Seal Anti-Tamper Kriptografis
│   │   ├── Auth.gs               # Autentikasi User, QR Tokens & ST Master Bypass
│   │   ├── Code.gs               # Custom Menu Spreadsheet & Trigger Lifecycle
│   │   ├── FixFormat.gs          # Utilitas Normalisasi Nomor 3-Digit & Format Kolom
│   │   ├── Gps.gs                # Generator Link GPS, Router & Sheet T.Log
│   │   ├── KpmAction.gs          # Mutasi KPM, Edit Material & State Machine
│   │   ├── KpmMonitor.gs         # Engine Query Monitoring & In-Memory Caching
│   │   ├── KPMn.gs               # Konstanta Kolom, Print KPM & Formula Spreadsheet
│   │   ├── Router.gs             # HTTP Dispatcher (doGet/doPost) & Concurrency Lock
│   │   ├── Storage.gs            # Manajemen Folder & Upload Foto Google Drive
│   │   ├── WebConfig.gs          # System Enums, Error Envelope & Formula Injection Sanitizer
│   │   └── appsscript.json       # Manifest Google Apps Script
│   ├── web/                      # Unified Vue 3 Web Application (Admin, Radar, Driver)
│   │   ├── api/                  # Vercel Serverless Function Proxy
│   │   ├── src/                  # Vue 3 source (Composables, Components, Services)
│   │   ├── Dockerfile            # Multi-stage production container
│   │   └── server.mjs            # Standalone high-performance Node.js server
│   └── mobile/                   # Native Android Driver App (Capacitor 7)
│       ├── android/              # Android Native project & Gradle Wrapper
│       ├── releases/             # File APK Release (Signed/Unsigned)
│       └── build-apk.ps1         # Script kompilasi 1-klik APK
├── assets/                       # Aset Proyek & Dokumen Fisik
│   └── qr-codes/                 # File PNG QR Code & Template Cetak Kartu ID A4
├── presentation/                 # Deck Presentasi HTML & Aset Visual Terpadu
│   ├── index.html                # Slide deck interaktif
│   └── assets/                   # Diagram & screenshot UI terverifikasi
├── docs/                         # Dokumentasi Teknis & Riwayat Proyek
│   ├── changelog.md              # Catatan pembaruan per rilis
│   └── archive/                  # Arsip historis
├── scripts/                      # Development, Test, Benchmark & Sync CLI Tools
│   ├── tests/                    # Unit & integration test harnesses
│   ├── bench/                    # Benchmark & profiler SearchBar / GAS hotspots
│   ├── gas/                      # Sintaks checker, seal integrity & sync-gas.ps1
│   └── tools/                    # Deep scan, QR generator, presentation assets & git-sync
├── docker-compose.yml            # Production container orchestration
├── database.rules.json           # Firebase RTDB Security Rules
├── package.json                  # Root monorepo automation scripts
└── README.md                     # Dokumentasi arsitektur utama
```

---

## Fitur Utama

- 👥 **Arsitektur Hak Akses 4-Tier Berbasis Peran (RBAC)**:
  - **IT ("The Makers")**: Hak akses penuh tanpa batasan (*full access*), audit log, konfigurasi sistem, dan manajemen pengguna.
  - **Super Admin**: Akses manajerial menyeluruh dengan *Dual Mode Switcher* (dapat bertindak sebagai Admin Logistik maupun Driver Lapangan).
  - **Admin Logistik**: Pembuatan KPM multi-item, pemantauan status, pengeditan item muatan, dan pengarsipan; integritas status terkunci (`🔒`) demi akurasi data lapangan.
  - **Driver Lapangan**: Portal khusus pengemudi, navigasi rute Google Maps 1-klik, konfirmasi keberangkatan & kedatangan disertai bukti foto kamera dan titik koordinat GPS.
- 📖 **Buku Panduan & Tutorial Interaktif Terpadu (In-App Tutorial)**:
  - Menu khusus `📖 Tutorial` terintegrasi langsung di dalam aplikasi (dapat diakses oleh Admin maupun Driver melalui navigasi tab dan tombol pintas header).
  - Dilengkapi panduan interaktif 6 kategori: Ringkasan Peran, Alur Kerja Admin 5-Langkah, Alur Kerja Driver 4-Langkah, Live Fleet Radar, Fitur Khusus IT/Super Admin, serta FAQ & Pemecahan Kendala Lapangan.
- 📇 **Manajemen Pengguna & Cetak Kartu ID QR (User Management)**:
  - Pengelolaan data akun staf dan pengemudi (tambah akun, reset PIN, aktif/nonaktifkan akun, ubah nomor kontak dan penempatan workshop).
  - Fitur cetak kartu identitas (ID Card) pengemudi lengkap dengan QR Code login instan berstandar ukuran cetak kartu A4.
- 📲 **Konfirmasi Kedatangan Penerima via Scan QR Code & Kolom AA (`Penerima`)**:
  - Alur serah terima tervalidasi dua arah: Driver mengambil foto bukti tiba -> sistem menyimpan foto dan menampilkan QR Code di layar HP Driver.
  - Penerima men-scan QR Code dengan kamera ponselnya -> membuka halaman web konfirmasi (`/kpm/confirm?kpm=...`) -> memilih nama penerima dari database sheet `Penerima` -> klik "Konfirmasi Penerimaan Barang ✓".
  - Status resmi beralih ke *Tiba*, nama penerima dicatat otomatis di **Kolom AA** (*Penerima*) sheet `Lf Monitor` (alias `KPM Monitor 2026`) dan arsip `T.Log`.
  - Layar HP Driver otomatis mendeteksi konfirmasi penerima (*auto-poll*) dan menampilkan pesan sukses tanpa perlu refresh manual.
- 🗺️ **Live Fleet GPS Radar (Leaflet.js & Firebase Realtime Database)**:
  - Pelacakan posisi armada truk bergerak secara visual di atas peta interaktif.
  - Animasi denyut radar dan orientasi rotasi truk sesuai sudut hadap (*heading*).
  - Jejak garis lintasan biru (*breadcrumb polyline*) merekam rute aktual perjalanan.
  - Titik landmark 4 Workshop Utama (*Candi Sewu, Tiron, Sukosari, Remul*).
- 📱 **Aplikasi Mobile Driver Native (Android APK)**:
  - Dibangun dengan tema **Google Material Design 3**.
  - Background Geolocation Watcher otomatis membaca GPS saat status *"Jalan"*.
  - Tombol 1-klik navigasi *turn-by-turn* Google Maps langsung ke workshop tujuan.
  - Kompresi instan kamera (<150KB) untuk penghematan bandwidth operator lapangan.
- 📋 **Penomoran KPM Cerdas & Terstandarisasi 3-Digit**:
  - Penomoran otomatis terkunci pada format 3-digit: `001/PPO/LF/IX/2026` ➔ `010` ➔ `011` ➔ `100`.
  - Dilengkapi modul [FixFormat.gs](apps/gas/FixFormat.gs) untuk merapikan data lama yang kelebihan digit secara massal dalam 1-klik.
- ⚡ **Zero Single-Cell Loop Writes Performance**:
  - Seluruh manipulasi spreadsheet dilakukan in-memory RAM menggunakan 2D array dan ditulis serentak dalam 1 panggilan `setValues()` batch.
- 🔒 **Spreadsheet Formula Injection Defense**:
  - Sanitasi otomatis karakter berbahaya (`=`, `+`, `-`, `@`) untuk mencegah eksekusi formula liar dari input pengguna eksternal.
- 👑 **Super Admin "ST" Secret Recovery Door**:
  - Akun master kebal penghapusan (*invisible from spreadsheet*), tidak dapat di-brute force, dan diakses eksklusif melalui token master rahasia yang dikonfigurasi pada Script Property `ST_SECRET_TOKEN` (dengan fallback `ST_SECRET_MASTER_TOKEN` di `apps/gas/Auth.gs`).

---

## Alur State Machine Status KPM

```mermaid
stateDiagram-v2
    [*] --> BARU_DIBUAT : Admin Membuat KPM
    BARU_DIBUAT --> BELUM_BERANGKAT : Cetak / Konfirmasi Persiapan
    BELUM_BERANGKAT --> BERANGKAT : Driver Konfirmasi Muat + Upload Foto Berangkat
    BERANGKAT --> TIBA : Driver Upload Foto Tiba + Penerima Scan QR & Konfirmasi
    TIBA --> SELESAI : Admin Arsipkan Dokumen
    SELESAI --> [*]

    note right of BERANGKAT
        - Streaming GPS aktif ke Firebase
        - Kolom Z terisi: Link Google Maps Live
    end note

    note right of TIBA
        - GPS dibersihkan dari Firebase
        - Durasi dihitung otomatis (hh:mm:ss)
        - Kolom Z terisi: Link Rute Google Maps Selesai
        - Kolom AA terisi: Nama Penerima Barang
        - Data diarsipkan ke Sheet T.Log
    end note
```

---

## Modul Backend Google Apps Script

| File Modul | Peran & Tanggung Jawab |
| :--- | :--- |
| [`WebConfig.gs`](apps/gas/WebConfig.gs) | Konfigurasi sistem, konstanta status, enum role, resolver `WEB_APP_BASE_URL`, format response envelope, sanitasi injeksi formula. |
| [`Auth.gs`](apps/gas/Auth.gs) | Autentikasi pengguna, manajemen sheet `Users`, verifikasi QR Token, rate limit via `CacheService` (15 menit), log audit ke `Logger.log`, pembersih `cleanupUnusedScriptProperties()`, & Super Admin "ST" Bypass. |
| [`Storage.gs`](apps/gas/Storage.gs) | Pengelolaan folder Google Drive, streaming upload foto bukti, dan deduplikasi berkas. |
| [`KpmMonitor.gs`](apps/gas/KpmMonitor.gs) | Query agregasi data monitoring KPM, Master Data workshop/PIC/UOM, dan in-memory/chunked cache engine. |
| [`KpmAction.gs`](apps/gas/KpmAction.gs) | Mesin mutasi pembuatan KPM multi-item, gate staging/batch departure, state machine transisi status, dan pengarsipan data. |
| [`Router.gs`](apps/gas/Router.gs) | Dispatcher HTTP `doGet` & `doPost`, registry aksi `API_ACTIONS`, penanganan concurrency via `LockService`, dan verifikasi integritas. |
| [`ShortLink.gs`](apps/gas/ShortLink.gs) | Generator dan resolver tautan ringkas 3-tier (`/r/...` serah terima & `/s/...` checker gerbang) via Firebase RTDB + sheet `ShortLinks`. |
| [`FixFormat.gs`](apps/gas/FixFormat.gs) | Normalisasi nomor KPM ke format 3-digit, resolusi tahun dinamis (`resolveExpectedYearForRow_`), perataan teks, dan standardisasi grid border. |
| [`Gps.gs`](apps/gas/Gps.gs) | Pemrosesan URL Google Maps Live/Directions, konfigurasi Firebase, dan arsip data dingin ke sheet `T.Log`. |
| [`KPMn.gs`](apps/gas/KPMn.gs) | Engine spreadsheet sheet `Lf Monitor` (alias `KPM Monitor 2026`), konstanta kolom A–AB, generator formula, dan modul cetak fisik Triple-QR KPM. |
| [`SearchBar.gs`](apps/gas/SearchBar.gs) | Pencarian fuzzy multi-kolom berindeks terkompresi (v4 bitmask, generasi cache `SB_GEN_*`, cakupan 3 bulan + mode arsip penuh). |
| [`RowFilter.gs`](apps/gas/RowFilter.gs) | Pelipatan & pembukaan bertumpuk (LIFO) baris bulan tertua (`collapseOldestMonth` / `expandCollapsedMonth`). |
| [`Code.gs`](apps/gas/Code.gs) | Custom menu `⚡ Menu KPM`, sinkronisasi katalog material & kedatangan, serta pemuat logo cetak CDN + magic-byte validation (`getLogoSafe()`). |
| [`DummyData.gs`](apps/gas/DummyData.gs) & [`macros.gs`](apps/gas/macros.gs) | Generator data uji terisolasi (*test cloaking*) dan binding shortcut makro spreadsheet (`Ctrl+Alt+Shift+5`). |
| [`About.gs`](apps/gas/About.gs) | Segel tanda tangan digital kriptografis SHA-256 (`Sistem Otomasi KPM`), tahun dinamis, dan loader logo sekolah (`getAboutLogoSafe()`). |

---

## Struktur Database Spreadsheet (Kolom A-AB)

Setiap pengiriman dicatat pada sheet **`Lf Monitor`** *(mendukung alias legacy `KPM Monitor 2026`, `KPM Monitor`, `Monitor`)* dengan format kolom terstandarisasi:

| Kolom | Nama Header | Tipe Data | Alignment | Keterangan |
| :---: | :--- | :--- | :---: | :--- |
| **A** | `NO` | Integer | Center | Nomor baris otomatis (1, 2, 3...) |
| **B** | `POST DATE` | Date | Center | Tanggal posting KPM (`dd/MM/yyyy`) |
| **C** | `NO LF` | Text | Center | Nomor unik KPM 3-digit (`001/PPO/LF/IX/2026`) |
| **D** | `ITEM` | Integer | Center | Nomor urut material dalam KPM |
| **E** | `KODE MATERIAL` | Text | Center | Kode identifikasi barang / material |
| **F** | `SPESIFIKASI` | Text | Left | Nama lengkap & spesifikasi teknis barang |
| **G** | `WBS` | Text | Left | Work Breakdown Structure kode proyek |
| **H** | `PROYEK` | Text | Left | Nama proyek pemesan |
| **I** | `TYPE CAR` | Text | Center | Tipe kendaraan pengangkut |
| **J** | `TS / BATCH` | Text | Center | Nomor batch / set pengerjaan |
| **K** | `QTY DIMINTA` | Number | Center | Jumlah kuantitas yang diajukan |
| **L** | `QTY DISERAHKAN` | Number | Center | Jumlah aktual yang diserahkan |
| **M** | `UOM` | Text | Center | Satuan ukuran (`PCS`, `SET`, `UNIT`, dll.) |
| **N** | `S/N` | Text | Center | Serial number / nomor seri unit |
| **O** | `PIC KPM` | Text | Center | Nama penanggung jawab pembuatan KPM |
| **P** | `KETERANGAN` | Text | Left | Catatan tambahan logistik |
| **Q** | `WS AWAL` | Text | Center | Workshop lokasi muat asal |
| **R** | `WS TUJUAN` | Text | Center | Workshop lokasi bongkar tujuan |
| **S** | `DRIVER` | Text | Center | Nama personil pengemudi armada |
| **T** | `WAKTU BERANGKAT` | DateTime | Center | Waktu aktual armada berangkat |
| **U** | `WAKTU TIBA` | DateTime | Center | Waktu aktual armada tiba di tujuan |
| **V** | `DURASI` | Time | Center | Durasi total perjalanan (`hh:mm:ss`) |
| **W** | `STATUS TRACKING` | Text | Center | Status aktif (`BARU DIBUAT` s/d `SELESAI`) |
| **X** | `FOTO BERANGKAT` | Formula | Center | Hyperlink Google Drive bukti muat |
| **Y** | `FOTO TIBA` | Formula | Center | Hyperlink Google Drive bukti tiba |
| **Z** | `GPS TRACK` | Formula | Center | Hyperlink Google Maps Live Track / Selesai |
| **AA** | `PENERIMA` | Text | Center | Nama personil penerima barang tervalidasi |
| **AB** | `FOTO DITERIMA` | Formula | Center | Hyperlink Google Drive bukti foto serah terima |

---

## Hak Akses & Keamanan Sistem (4-Tier RBAC)

Sistem menerapkan arsitektur *Role-Based Access Control* (RBAC) 4 tingkat yang memisahkan wewenang pengembang, pimpinan operasional, staf logistik, dan operator lapangan:

| Fitur & Wewenang | ⚡ IT ("The Makers") | 👑 Super Admin | 🛡️ Admin Logistik | 🚚 Driver |
| :--- | :---: | :---: | :---: | :---: |
| **Cakupan Akses** | Kontrol Penuh Tanpa Batas | Dual Operasional (Admin & Driver) | Operasional Kantor Logistik | Khusus Lapangan / Armada |
| **Penerbitan KPM Baru** | ✅ Ya | ✅ Ya | ✅ Ya | ❌ Tidak |
| **Pantau KPM & Live Radar** | ✅ Ya | ✅ Ya | ✅ Ya | ❌ Tidak |
| **Edit Material Pra-Jalan** | ✅ Ya | ✅ Ya | ✅ Ya | ❌ Tidak |
| **Arsip Dokumen Selesai** | ✅ Ya | ✅ Ya | ✅ Ya | ❌ Tidak |
| **Ubah Status Manual** | ✅ Ya (Override) | ✅ Ya (Override) | 🚫 **DIKUNCI (🔒)** | ❌ Tidak |
| **Penugasan Driver & GPS** | ✅ Ya (Bisa Switch) | ✅ Ya (Bisa Switch) | ❌ Tidak | ✅ Ya |
| **Konfirmasi Foto & GPS** | ✅ Ya | ✅ Ya | ❌ Tidak | ✅ Ya |
| **Tombol Switcher Mode** | ✅ Ya (Admin/Driver) | ✅ Ya (Admin/Driver) | ❌ Tidak | ❌ Tidak |
| **Menu Kelola Pengguna** | ✅ Ya (Penuh) | ✅ Ya (Staf) | ❌ Tidak | ❌ Tidak |
| **Buku Panduan & Tutorial** | ✅ Ya | ✅ Ya | ✅ Ya | ✅ Ya |
| **Jalur Login Utama** | 🔑 Secret Link / Token | 📋 PIN / Google / QR | 📋 PIN / Google / QR | 📇 Scan Kartu QR / PIN |

> [!NOTE]
> **Aturan Integritas Status:** Admin biasa tidak diizinkan mengubah status pengiriman secara manual dari tabel monitoring. Status otomatis diperbarui secara otentik saat Driver menekan tombol Berangkat/Tiba disertai bukti foto dan koordinat GPS. Super Admin dan IT memiliki tombol override status darurat.

---

## Panduan Instalasi & Deployment

### 1. Jalankan via Docker (Lokal)

Menjalankan server web mandiri lengkap dengan API proxy dan serving static asset (<15MB RAM):

```bash
# Build dan jalankan container di background
npm run docker:up

# Hentikan container
npm run docker:down
```

Aplikasi langsung live di 👉 `http://localhost:3000`.

### 2. Deploy Web Portal (Vercel)

Deploy frontend Vue 3 dan Edge Serverless Function Proxy ke Vercel:

```bash
npm run deploy:vercel
```

Production URL: 👉 **[https://lnfd.vercel.app](https://lnfd.vercel.app)**

> [!WARNING]
> **Situs sedang dinonaktifkan** (sejak 2026-12-04, HTTP 404). Project Vercel, env var, dan backend GAS tetap utuh. Untuk menghidupkan kembali, ikuti **[`docs/REHOST_WEB.md`](docs/REHOST_WEB.md)**.
>
> Bila rehost ke domain berbeda, wajib perbarui Script Property `WEB_APP_BASE_URL` di Apps Script — kalau tidak, QR pada dokumen KPM yang dicetak akan mengarah ke domain mati.

### 3. Deploy Backend Google Apps Script

Push seluruh modul backend dari folder `apps/gas/` dan validasi segel integritas kriptografis:

```bash
# Update segel integritas dan push ke Apps Script
npm run gas:push

# Push dan deploy versi baru ke Deployment ID aktif
npx @google/clasp deploy -i AKfycbz1XwsnPkZ7-gqV8CMgeg0GWpp6jLn13nR_CTqSWppVgYwr4IpqSIA710W8OUQz43g2IA -d "Production Release"
```

### 4. Build APK Driver Android

```bash
cd apps/mobile
npm install
npm run build
npx cap sync android
./build-apk.ps1
```

File output APK siap install: `apps/mobile/releases/Driver-KPM-v1.0-Signed.apk`.

### 5. Menjalankan Lokal Development

1. **Jalankan Web App (Vite Dev Server)**:

   ```bash
   cd apps/web
   npm run dev
   ```

2. **Jalankan Docker Container**:

   ```bash
   npm run docker:up
   ```

---

## Perintah Pintas Automasi (up & syc)

Proyek ini mendukung shortcut automasi workflow:

### 🟢 Ketik `"up"` (Upload, Commit & Push)

Otomatis melakukan staging, pembuatan conventional commit, push branch aktif, sinkronisasi Google Apps Script (`npm run gas:push`), dan pembaruan knowledge graph.

### 🔵 Ketik `"syc"` (Cross-Branch Sync Prioritas `main`)

Menyinkronkan seluruh branch kerja dengan prioritas utama ke branch **`main`**:

```bash
npm run git:sync
```

*(Merge branch aktif ➔ Push `main` ➔ Propagasi `main` ke `Beta` & `Apps(personel)` ➔ Kembali ke branch asal).*

---

## Pengujian Otomatis & Diagnostik

1. **Audit Statis & Pemeriksaan Integritas Monorepo**:

   ```bash
   node scripts/tools/deep_scan.mjs
   ```

2. **Uji Simulasi Live GPS Armada (26 Titik Gerak Halus)**:

   ```bash
   npm run test:gps:simulate
   ```

3. **Verifikasi Segel Kriptografis Digital**:

   ```bash
   npm run gas:integrity
   ```

4. **Validasi Standar Markdown**:

   ```bash
   npx markdownlint-cli README.md
   ```

---

## Dokumentasi Terkait

- [Diagram Alur Sistem Lengkap (Mermaid)](docs/SYSTEM_FLOW_DIAGRAMS.md)
- [Panduan Penggunaan Spreadsheet](docs/PANDUAN_SPREADSHEET.md)
- [Alur Proses End-to-End (Admin, Driver, Checker, Penerima)](docs/PROCESS_FLOW.md)
- [Panduan Rehost Web Portal](docs/REHOST_WEB.md)
- [Riwayat Perubahan & Optimasi](docs/changelog.md)
- [Laporan Kesiapan Produksi & Kendala (`problem.md`)](problem.md)

---

## Tentang Pembuat & Lisensi

- **Pengembang:** Setyo Guntur Samudro
- **Instansi:** SMK Negeri 1 Madiun
- **Jurusan / Kompetensi:** T.I.T.L (Teknik Instalasi Tenaga Listrik)
- **Sistem:** KPM Line Feeding Tracking System (v8.0.0, 2026)
- **Keamanan & Lisensi:** Hak cipta dan logika bisnis dilindungi modul integritas digital [`About.gs`](apps/gas/About.gs).
