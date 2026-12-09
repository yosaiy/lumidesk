<div align="center">
  <img src="public/desk.png" alt="Logo LumiDesk" width="144" height="144" />
  <h1>LumiDesk</h1>
  <p>Dashboard multi-akun lokal untuk Lumivara Online dengan profil Chromium terisolasi, pembacaan telemetri CDP pasif, dan mode headless hemat RAM.</p>
  <p>
    <a href="#disclaimer">Disclaimer</a> ·
    <a href="#fitur-utama">Fitur</a> ·
    <a href="#cara-install-dan-menjalankan">Cara Install</a> ·
    <a href="#headless-shell-dan-mode-ultra-eco">Ultra Eco</a> ·
    <a href="#proxy-opsional-per-profil">Proxy</a> ·
    <a href="#data-lokal-dan-privasi">Privasi</a>
  </p>
</div>

<p align="center">
  <img src="public/mockup.png" alt="Tampilan dashboard LumiDesk menampilkan profil terisolasi, portrait karakter, Party, dan In-Game Farm Meter" width="100%" />
</p>

## Disclaimer

> [!IMPORTANT]
> LumiDesk tidak memodifikasi Lumivara Online. Aplikasi ini tidak mengubah file game, tidak menambal skrip klien, tidak mengubah paket WebSocket, dan tidak mengotomatisasi pertarungan atau pergerakan karakter.

Server lokal LumiDesk (`127.0.0.1:4177`) hanya menjalankan dua tugas:

- Membaca elemen HUD publik dan frame WebSocket masuk lewat Chrome DevTools Protocol lokal (`127.0.0.1`) untuk menampilkan status sesi, Farm Meter, daftar party, log aktivitas, dan laporan farm per 3 jam.
- Mengoptimalkan cara browser Chromium lokal menjalankan sesi tersebut memakai argumen standar browser (`chrome-headless-shell`, `--disable-gpu`, ukuran viewport kecil saat headless, pemblokiran aset audio/video/font, dan pembersihan memori V8 berkala).

Tombol bantu opsional di dashboard (pindah antara mode Window dan Headless, menyalakan Battery Saver atau Farm Meter bawaan game, serta memilih karakter tersimpan di layar Character Select) hanya menekan tombol UI standar milik game. Pengguna tetap bertanggung jawab mematuhi aturan dan Terms of Service Lumivara Online, termasuk ketentuan jumlah akun dan IP.

LumiDesk adalah proyek komunitas independen dan tidak terafiliasi dengan pengembang Lumivara Online.

## Fitur utama

| Area | Cara kerja |
| :--- | :--- |
| Isolasi multi-akun | Mengelompokkan 1 sampai 3 akun per profil, dengan folder `--user-data-dir` terpisah per akun agar cookie dan `localStorage` tetap terjaga saat restart. |
| Mode Headless hemat RAM | Menjalankan login melalui browser Chromium resmi (Chrome, Brave, Edge, atau Chromium), lalu memindahkan sesi AFK ke `chrome-headless-shell` dengan `--disable-gpu`, viewport `320x240`, dan batas V8 heap `256 MB`. |
| Farm Meter dan Party | Membaca langsung In-Game Farm Meter (Silver/menit harga Market/NPC, EXP/menit, DPS, jumlah kill, best hit, crit), daftar anggota party, bonus share, dan log event/chat. |
| Proxy opsional per profil | Mendukung HTTP, HTTPS, SOCKS4, dan SOCKS5 per profil lengkap dengan tes koneksi ke server game sebelum dijalankan, plus jembatan autentikasi lokal `127.0.0.1` untuk proxy ber-username dan password. |
| Watchdog, Alert, dan Remote LAN | Menyediakan notifikasi Telegram, Discord, dan desktop, pemulihan otomatis saat browser crash atau WebSocket putus, laporan farm 3 jam, Live Peek screenshot, serta akses LAN ber-PIN (termasuk mode Read-Only). |

## Kebutuhan sistem

- Node.js versi 22.18 atau lebih baru (server menjalankan TypeScript langsung memakai fitur bawaan Node dan `WebSocket` native).
- Minimal satu browser berbasis Chromium terpasang di komputer: Google Chrome, Brave, Microsoft Edge, atau Chromium.

## Cara install dan menjalankan

Clone repository, install dependensi, build tampilan web, lalu jalankan server lokal:

```bash
git clone https://github.com/yosaiy/lumidesk.git
cd lumidesk
npm install
npm run build
npm start
```

Setelah server aktif, buka `http://127.0.0.1:4177` di browser.

Untuk mode development dengan reload otomatis pada frontend dan server:

```bash
npm run dev
```

## Headless Shell dan mode Ultra Eco

Chrome penuh di mode `--headless=new` tetap memuat lapisan UI browser dan proses GPU untuk setiap akun. LumiDesk bisa mengalihkan sesi headless ke `chrome-headless-shell` dengan `--disable-gpu` agar pemakaian RAM jauh lebih ringan.

Buka menu **Eco Mode** di sidebar kiri:

- Jika `chrome-headless-shell` sudah ada di komputermu, LumiDesk langsung mendeteksinya dan menampilkan status `Shell Ready`.
- Jika belum terpasang, klik **Install** di panel Eco Mode untuk mengunduh build resmi Chrome for Testing sesuai OS ke `data/engines/chrome-headless-shell/`.
- Pemindahan cookie sesi antara Chrome dan `chrome-headless-shell` berjalan otomatis saat berganti mode sehingga kamu tidak perlu login ulang.
- Mode **Window** dan **Clean Login** tetap memakai browser Chromium normal dengan GPU aktif.

## Proxy opsional per profil

Secara default, semua profil tersambung langsung memakai IP lokalmu. Jika ingin mengatur proxy untuk profil tertentu, klik **Proxy** di header profil atau isi kolom proxy opsional saat membuat profil baru.

Format paste yang didukung:

```text
http://host:port
https://host:port
socks5://user:pass@host:port
socks4://host:port
host:port
host:port:user:pass
```

Klik **Test Proxy** sebelum menyimpan untuk mengecek handshake, latency, status HTTP dari server game, dan exit IP. Untuk proxy yang memakai username dan password, LumiDesk menjalankan jembatan lokal di `127.0.0.1` agar Chromium bisa terhubung tanpa jendela popup login.

## Data lokal dan privasi

Semua data runtime disimpan di dalam folder `data/`, yang sudah masuk ke `.gitignore`:

- `data/accounts.json` menyimpan daftar profil, slot akun, pengaturan Eco/Alert/Watchdog, alamat proxy opsional, dan hash PIN scrypt (ditulis dengan izin file `0o600`).
- `data/chrome-engine/` menyimpan cookie dan penyimpanan lokal browser yang terisolasi per akun.
- `data/reports.json` menyimpan ringkasan laporan farm per 3 jam.

API lokal hanya terikat ke `127.0.0.1` kecuali kamu secara sadar menyalakan akses Remote LAN dengan PIN. Jangan pernah meng-commit atau membagikan folder `data/`.

<details>
<summary>Perintah npm dan variabel lingkungan</summary>

### Perintah npm

| Perintah | Fungsi |
| :--- | :--- |
| `npm run dev` | Menjalankan server lokal (`--watch`) dan Vite dev server bersamaan |
| `npm run build` | Mengecek tipe dengan `tsc -b` dan mem-build bundle produksi ke `dist/` |
| `npm start` | Menjalankan dashboard hasil build dan API lokal di `127.0.0.1:4177` |
| `npm test` | Menjalankan rangkaian pengujian otomatis (`tests/isolation.test.mjs`) |

### Variabel lingkungan

| Variabel | Default | Fungsi |
| :--- | :--- | :--- |
| `LUMIDESK_PORT` | `4177` | Port HTTP dan SSE lokal pada `127.0.0.1` |
| `LUMIDESK_DATA_DIR` | `./data` | Direktori penyimpanan `accounts.json`, laporan, dan profil browser |
| `LUMIDESK_HEADLESS_SHELL_PATH` | deteksi otomatis | Path manual ke file executable `chrome-headless-shell` |

</details>

## Lisensi

Tambahkan file lisensi pilihanmu (misalnya `LICENSE` MIT) sebelum rilis publik.
