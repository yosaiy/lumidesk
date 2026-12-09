# LumiDesk

LumiDesk adalah dashboard multi-akun lokal untuk Lumivara Online. Aplikasi ini berjalan di komputermu sendiri (`127.0.0.1:4177`), membuka setiap akun di folder profil Chromium yang terpisah, membaca data sesi langsung dari klien game, serta menekan pemakaian RAM dan GPU saat farming di latar belakang.

## Disclaimer

LumiDesk tidak memodifikasi Lumivara Online. Aplikasi ini tidak mengubah file game, tidak menambal skrip klien, tidak memodifikasi paket WebSocket, dan tidak mengotomatisasi pertarungan atau pergerakan karakter.

Server lokal LumiDesk hanya menjalankan dua fungsi:

- Membaca elemen HUD publik dan frame WebSocket masuk lewat Chrome DevTools Protocol lokal (`127.0.0.1`) untuk menampilkan status sesi, Farm Meter, daftar party, log aktivitas, dan laporan farm per 3 jam.
- Mengoptimalkan cara browser Chromium lokal menjalankan sesi tersebut memakai argumen standar browser (`chrome-headless-shell`, `--disable-gpu`, ukuran viewport kecil saat headless, pemblokiran aset audio/video/font, dan pembersihan memori V8 berkala).

Tombol bantu opsional di dashboard (pindah antara mode Window dan Headless, menyalakan Battery Saver atau Farm Meter bawaan game, serta memilih karakter tersimpan di layar Character Select) hanya menekan tombol UI standar milik game. Pengguna tetap bertanggung jawab mematuhi aturan dan Terms of Service Lumivara Online, termasuk ketentuan jumlah akun dan IP.

LumiDesk adalah proyek komunitas independen dan tidak terafiliasi dengan pengembang Lumivara Online.

## Fitur utama

- Mengelompokkan 1 sampai 3 akun per profil, dengan folder `--user-data-dir` terpisah untuk tiap akun agar cookie dan `localStorage` tidak saling bertabrakan saat restart.
- Menjalankan browser Chromium resmi (Google Chrome, Brave, Microsoft Edge, atau Chromium) untuk login normal dan tampilan layar penuh, lalu bisa dipindah ke mode headless agar jauh lebih hemat memori.
- Mendukung `chrome-headless-shell` dan preset Ultra Eco headless (`--disable-gpu`, viewport `320x240`, blokir audio/video/font, dan batas V8 heap 256 MB) lengkap dengan pemindahan cookie otomatis antara Chrome dan Headless Shell.
- Menampilkan Farm Meter bawaan game (Silver/menit berdasarkan harga Market/NPC, EXP/menit, DPS, jumlah kill, best hit, dan persentase crit), daftar anggota party beserta bonusnya, serta feed aktivitas dan chat.
- Menyediakan pengaturan proxy opsional per profil (HTTP, HTTPS, SOCKS4, atau SOCKS5) lengkap dengan tombol tes koneksi ke server game dan jembatan lokal `127.0.0.1` otomatis untuk proxy yang memakai username dan password.
- Mendukung notifikasi Telegram, Discord, dan popup desktop, watchdog auto-reconnect saat crash atau WebSocket putus, laporan farm 3 jam, Live Peek screenshot, serta akses remote LAN berproteksi PIN.

## Kebutuhan sistem

- Node.js versi 22.18 atau lebih baru (server menjalankan file TypeScript langsung memakai fitur bawaan Node dan `WebSocket` native).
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

Jika ingin menjalankan mode development (reload frontend dan server otomatis):

```bash
npm run dev
```

## Headless Shell dan mode Ultra Eco

Chrome penuh di mode `--headless=new` tetap memuat lapisan UI browser dan proses GPU untuk setiap akun. LumiDesk bisa mengalihkan sesi headless ke `chrome-headless-shell` dengan `--disable-gpu` agar pemakaian RAM jauh lebih kecil.

Buka menu **Eco Mode** di sidebar kiri untuk memeriksa statusnya:

- Jika `chrome-headless-shell` sudah ada di komputermu, LumiDesk langsung mendeteksinya dan menampilkan status `Shell Ready`.
- Jika belum terpasang, klik tombol **Install** di panel Eco Mode untuk mengunduh build resmi Chrome for Testing sesuai OS ke folder `data/engines/chrome-headless-shell/`.
- Kamu bisa menyalakan atau mematikan **Headless Shell** dan **Ultra Eco (No GPU)** kapan saja. Mode **Window** dan **Clean Login** tetap memakai browser Chromium normal dengan GPU aktif.

## Proxy opsional per profil

Secara default, semua profil tersambung langsung memakai IP lokalmu. Jika ingin mengatur proxy untuk profil tertentu, klik tombol **Proxy** di header profil (atau isi kolom proxy opsional saat membuat profil baru).

Format yang diterima:

- `http://host:port` atau `https://host:port`
- `socks5://user:pass@host:port` atau `socks4://host:port`
- `host:port`
- `host:port:user:pass`

Klik **Test Proxy** sebelum menyimpan untuk mengecek handshake, latency, status HTTP dari server game, dan exit IP. Jika proxy memakai kredensial, LumiDesk membuat jembatan lokal di `127.0.0.1` sehingga Chromium bisa memakai proxy tersebut tanpa jendela popup login.

## Notifikasi, watchdog, dan akses remote LAN

Klik **Settings** di bar atas untuk mengatur:

- Bot Telegram, webhook Discord, popup desktop, suara peringatan, dan jeda cooldown alert.
- Auto-reconnect saat browser crash atau WebSocket terputus, serta pembersihan memori V8 (GC) terjadwal atau saat heap melewati ambang tertentu.
- Akses remote LAN opsional dengan PIN (termasuk mode Read-Only) untuk memantau akun dari HP di jaringan Wi-Fi yang sama.

## Data lokal dan privasi

Semua data runtime disimpan di dalam folder `data/`, yang sudah masuk ke `.gitignore`:

- `data/accounts.json` menyimpan daftar profil, slot akun, pengaturan Eco/Alert/Watchdog, alamat proxy opsional, dan hash PIN scrypt (disimpan dengan izin file `0o600`).
- `data/chrome-engine/` menyimpan cookie dan penyimpanan lokal browser yang terisolasi per akun.
- `data/reports.json` menyimpan ringkasan laporan farm per 3 jam.

API lokal hanya terikat ke `127.0.0.1` kecuali kamu secara sadar menyalakan akses Remote LAN dengan PIN. Jangan pernah meng-commit atau membagikan folder `data/`.

## Perintah npm

| Perintah | Fungsi |
| :--- | :--- |
| `npm run dev` | Menjalankan server lokal (`--watch`) dan Vite dev server bersamaan |
| `npm run build` | Mengecek tipe dengan `tsc -b` dan mem-build bundle produksi ke `dist/` |
| `npm start` | Menjalankan dashboard hasil build dan API lokal di `127.0.0.1:4177` |
| `npm test` | Menjalankan rangkaian pengujian otomatis (`tests/isolation.test.mjs`) |

## Variabel lingkungan

| Variabel | Default | Fungsi |
| :--- | :--- | :--- |
| `LUMIDESK_PORT` | `4177` | Port HTTP dan SSE lokal pada `127.0.0.1` |
| `LUMIDESK_DATA_DIR` | `./data` | Direktori penyimpanan `accounts.json`, laporan, dan profil browser |
| `LUMIDESK_HEADLESS_SHELL_PATH` | deteksi otomatis | Path manual ke file executable `chrome-headless-shell` |

## Lisensi

Tambahkan file lisensi pilihanmu (misalnya `LICENSE` MIT) sebelum memublikasikan repository.
