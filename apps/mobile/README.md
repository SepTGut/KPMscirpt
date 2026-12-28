# Driver KPM Line Feeding Mobile App 🚚📱

Aplikasi mobile mandiri yang dioptimalkan khusus untuk **Personel Pengemudi (Driver)** dalam sistem tracking KPM Line Feeding.

---

## 🌟 Fitur Utama

1. 🔍 **Scan QR / Barcode Fisik**: Scan QR code pada lembar KPM dengan kamera untuk membuka KPM secara instan.
2. 🚚 **Batch Departure & Gate Out**: Dukungan pengajuan banyak KPM dalam satu keberangkatan truk ke Checker Gerbang serta *auto-poll* konfirmasi serah terima QR.
3. 📷 **Kamera Cepat & Kompresi Otomatis**: Pengambilan foto bukti muat & tiba dengan kompresi off-thread (`OffscreenCanvas`) sehingga hemat kuota dan tidak membuat HP lag.
4. 📍 **Live GPS Tracking (Firebase RTDB)**: Mengirim koordinat armada ke node `/active_tracking/{kpmId}` secara periodik saat status *Jalan* dan menghapusnya otomatis saat *Tiba*.
5. 📶 **Offline Queue Sync (IndexedDB)**: Jika koneksi hilang di lapangan, status dan foto disimpan di memori HP dan otomatis di-upload saat sinyal internet kembali.
6. 📳 **Haptic Vibration & Audio Feedback**: Konfirmasi getar & suara saat scan berhasil atau status terkirim.
7. 📱 **Native Android APK (Capacitor 7) & PWA**: Dapat di-compile menjadi APK Android (`Driver-KPM-v1.0-Signed.apk`) maupun di-"Add to Home Screen" di browser.

---

## 🚀 Cara Menjalankan

### Development Lokal:

```bash
cd apps/mobile
npm install
npm run dev
```
Buka browser di `http://localhost:5174`.

### Build Produksi (Web Bundle):
```bash
npm run build
```
Hasil build tersimpan di folder `dist/`.

### Build APK Android Native (Capacitor 7):
```powershell
cd apps/mobile
npm install
npm run build
npx cap sync android
.\build-apk.ps1
```
Output APK tersimpan di `apps/mobile/releases/`. *(Catatan: pastikan URL endpoint GAS & Firebase RTDB sudah disinkronkan sebelum kompilasi produksi — lihat [`../../problem.md`](../../problem.md)).*
