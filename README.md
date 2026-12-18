# Focus Event Kit

Focus Event Kit tersedia sebagai halaman `/events`. Setiap event memperoleh 18 SOP Event Organizer. PM dan VPM event, Admin, dan IT bisa menugaskan SOP. PIC dan anggota yang ditugaskan bisa memperbarui progres mereka. Penugasan dan progres tersimpan di Supabase, lalu halaman yang sedang terbuka mengambil perubahan setiap sekitar 2,5 detik.

## Deploy ke Vercel

1. Hubungkan repo ini sebagai proyek Vercel tanpa framework. Build menggunakan Node.js 24, `npm run build`, dan output `vercel-output`. Fungsi API berada di `api/event-kit.mjs`. Website membuka `/events` langsung.
2. Terapkan migrasi [Supabase](supabase/migrations/20261218134251_focus_event_kit.sql) pada database Supabase. Schema `focus_event_kit` hanya digunakan oleh backend. Jangan tambahkan schema ini ke daftar **Exposed schemas** di Data API.
3. Atur environment variables di Vercel menggunakan [.env.example](.env.example). Gunakan URL Postgres dari **Connect → Transaction pooler**. Driver memakai kueri tanpa nama dan memverifikasi sertifikat TLS. Jika diperlukan, masukkan sertifikat CA dari pengaturan database di `SUPABASE_DB_CA` sebagai PEM multiline. Simpan kredensial database sebagai secret server. [Panduan koneksi Postgres Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres)
4. Aktifkan email login di Supabase Auth. Tambahkan URL `https://<domain-produksi>/events/api/email-callback` ke **Redirect URLs** agar tautan login kembali ke Events. Email berisi kode angka juga diterima jika template memakai `{{ .Token }}`. Konfigurasikan SMTP untuk mengirim email ke anggota tim. [Panduan URL redirect Supabase](https://supabase.com/docs/guides/auth/redirect-urls) · [Panduan SMTP Supabase](https://supabase.com/docs/guides/auth/auth-smtp)
5. Buka `/events` dan masuk dengan email yang disetel di `FOCUS_OWNER_EMAIL`. Setelah alamat tersebut diverifikasi oleh Supabase Auth, aplikasi membuat akun Admin pertama. Daftarkan email anggota lewat **Events → Add person**, lalu pilih mereka saat membuat event. Aplikasi hanya mengirim kode login untuk email yang terdaftar.

Repo ini belum memiliki sistem login sebelumnya. Route `/events` menerima kata sandi akun Focus Event Kit yang sudah disetel di Supabase Auth, tautan login, atau kode dari email. Aplikasi memakai cookie sesi dan hanya menerima alamat yang sudah diverifikasi dan terdaftar. Jika website utama nantinya memakai sistem login bersama, adaptor autentikasi di backend perlu mengambil identitas terverifikasi dari sesi tersebut. Aturan assignment tetap berada di `event-service.mjs`.

## Pengembangan dan pengujian

```powershell
npm ci
npm run build
npm test
```

Untuk pengembangan UI tanpa koneksi Supabase, `node server.mjs` menjalankan versi lokal dengan SQLite di [localhost:4173](http://localhost:4173/). Mode itu menggunakan akun lokalnya sendiri. Pengujian Vercel menggunakan mesin PostgreSQL lokal dan respons Supabase Auth yang disimulasikan. Untuk menguji pengiriman OTP dan konfigurasi Vercel, diperlukan proyek Supabase dan Vercel aktif.
