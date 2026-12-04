# Panduan Rehost Web Portal KPM

> **Status saat ini: SITUS DINONAKTIFKAN (2026-12-04).**
> `https://lnfd.vercel.app` mengembalikan HTTP 404. Project Vercel, env var, dan
> seluruh kode sumber tetap utuh. Dokumen ini menjelaskan cara menghidupkannya lagi.

---

## 1. Apa yang sudah disiapkan (dan kenapa)

Situs diturunkan dengan **menghapus deployment saja**, bukan project. Konsekuensinya:

| Item | Status | Catatan |
| :--- | :--- | :--- |
| Deployment produksi | ❌ Dihapus | `lnfd.vercel.app` → 404 |
| Project `linefeeding` | ✅ Utuh | ID `prj_AGyxOpySKKpcdVeZljxQJL83Q3PB` |
| Env var (`GOOGLE_SCRIPT_URL`, `ADMIN_TOKEN`, `DRIVER_TOKEN`) | ✅ Utuh | Bertipe *Sensitive*, **tidak bisa dibaca ulang** — jangan pernah dihapus |
| Kode sumber | ✅ Utuh | Branch `beta0`, git |
| Backup aset situs live | ✅ Ada | `scratch/vercel-backup-2026-12-04/` (14 file, 662 KB, hash terverifikasi) |
| Backend Google Apps Script | ✅ **Tetap hidup** | Deployment @116, tidak terpengaruh |

---

## 2. Cara menghidupkan kembali (rehost)

### Langkah 1 — Pastikan URL backend sudah benar

Web memanggil Google Apps Script lewat proxy `/api`. URL-nya diambil dari env var
`GOOGLE_SCRIPT_URL`. Karena env var bertipe *Sensitive* dan tidak bisa dibaca
ulang, verifikasi nilainya masih mengarah ke deployment aktif:

```powershell
cd apps\web
npx vercel env ls production
```

Bila ragu, nilai yang benar adalah:

```text
https://script.google.com/macros/s/AKfycbz1XwsnPkZ7-gqV8CMgeg0GWpp6jLn13nR_CTqSWppVgYwr4IpqSIA710W8OUQz43g2IA/exec
```

Cara memperbarui (bila perlu):

```powershell
npx vercel env rm GOOGLE_SCRIPT_URL production
npx vercel env add GOOGLE_SCRIPT_URL production
# tempel URL di atas saat diminta
```

### Langkah 2 — Deploy ulang

```powershell
cd apps\web
npm run build
npx vercel --prod
```

Atau lewat script yang sudah ada:

```powershell
npm run deploy:vercel
```

> [!WARNING]
> `npm run deploy:vercel` memakai `.vercel/project.json` yang menunjuk ke project
> **`combined-app`**, sedangkan project produksi sebenarnya bernama
> **`linefeeding`**. Project ID-nya sama (`prj_AGyxOpySKKpcdVeZljxQJL83Q3PB`),
> jadi biasanya aman — tetapi bila deploy mendarat di project lain, hubungkan
> ulang dengan `npx vercel link` lalu pilih `linefeeding`.

### Langkah 3 — Verifikasi

```powershell
# Halaman utama harus 200
curl.exe -s -o NUL -w "%{http_code}`n" https://lnfd.vercel.app/

# API proxy harus mengembalikan JSON, bukan HTML
curl.exe -s "https://lnfd.vercel.app/api?action=getRecipients"
```

Hasil yang benar untuk perintah kedua:

```json
{"success":true,"action":"getRecipients","data":["AANG","EKO",...],"error":null}
```

> [!IMPORTANT]
> Bila API mengembalikan **HTML** (bukan JSON) atau mengarah ke
> `accounts.google.com`, itu tanda `appsscript.json` kehilangan
> `webapp.access: ANYONE_ANONYMOUS`. Periksa
> [`gas/appsscript.json`](../gas/appsscript.json) dan redeploy GAS.

### Langkah 4 — Bila domain berubah

Jika rehost memakai domain baru (bukan `lnfd.vercel.app`), **wajib** perbarui
base URL di Apps Script. Kalau tidak, semua QR code yang dicetak akan mengarah
ke domain mati.

**Via Script Property (tanpa ubah kode):**

1. Buka spreadsheet → **Extensions → Apps Script**
2. **Project Settings** → **Script Properties** → **Add script property**
3. Name: `WEB_APP_BASE_URL`
   Value: `https://domain-baru.example`
4. Simpan. Tidak perlu deploy ulang — nilainya dibaca saat runtime.

**Via editor fungsi:**

```javascript
setWebAppBaseUrl('https://domain-baru.example');
```

Base URL ini dipakai oleh:

| Modul | Kegunaan |
| :--- | :--- |
| [`ShortLink.gs`](../gas/ShortLink.gs) | Short link `/r/…` (serah terima) dan `/s/…` (gerbang) |
| [`Auth.gs`](../gas/Auth.gs) | QR login pada kartu ID pengguna |
| [`KPMn.gs`](../gas/KPMn.gs) | QR fallback saat mencetak dokumen KPM |

Verifikasi cepat bahwa resolver bekerja:

```powershell
node scripts/test_web_base_url.mjs
```

---

## 3. Yang rusak selama situs mati

Selama `lnfd.vercel.app` 404, bagian berikut **tidak berfungsi**:

| Fitur | Dampak |
| :--- | :--- |
| Web portal (admin, radar, monitoring) | Tidak bisa diakses |
| Portal driver (APK Android) | Login & kirim status gagal |
| Scan QR serah terima | Halaman konfirmasi penerima mati |
| Scan QR gerbang | Halaman verifikasi checker mati |
| QR login kartu ID pengguna | Tidak bisa dipindai |
| **Dokumen KPM yang dicetak** | **QR-nya mengarah ke situs mati** |

Yang **tetap berfungsi**:

- Google Sheets beserta seluruh menu `⚡ Menu KPM`
- Pembuatan, pemantauan, dan pengarsipan KPM dari spreadsheet
- Cetak dokumen KPM (fisik) — hanya QR-nya yang tidak bisa dipindai
- Backend Apps Script dan API-nya (bila diakses langsung)

> [!TIP]
> Bila perlu mencetak KPM saat situs mati, isi Script Property
> `WEB_APP_BASE_URL` ke URL sementara yang aktif lebih dulu, atau terima bahwa
> QR pada dokumen tersebut tidak akan berfungsi sampai situs dihidupkan lagi.

---

## 4. Backup aset (opsional)

Folder `scratch/vercel-backup-2026-12-04/` menyimpan situs persis seperti saat
terakhir live:

```text
index.html
assets/  (14 file: 11 JS chunk + 2 CSS + 1 lazy CSS)
```

Seluruh file terverifikasi **identik byte-per-byte** dengan hasil `npm run build`
dari branch `beta0`. Jadi folder ini hanya arsip — untuk rehost, build ulang dari
sumber lebih dianjurkan daripada menyajikan file statis lama.

Folder `scratch/` masuk `.gitignore`, jadi backup ini lokal dan tidak ikut ke repo.
