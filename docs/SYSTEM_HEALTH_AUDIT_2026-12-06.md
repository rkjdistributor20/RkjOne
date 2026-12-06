# Audit Kesihatan Sistem — 6 Disember 2026 (MYT)

Baseline production, disegar pada 20:46:04 MYT: **15 semakan: 6 OK, 9 Perlu
Pantau, 0 Perlu Baiki**. Warna asal bukan bukti kawalan operasi. Tiada tindakan
bayaran, perubahan profil, pelepasan kaunter, ubah konfigurasi atau migrasi
pangkalan data dilakukan dalam audit ini.

## Sembilan Perlu Pantau

| Semakan | Bukti | Baki tindakan |
| --- | --- | --- |
| Audit kod CLI | Audit fail tempatan mengesan security headers dalam konfigurasi, proxy dan gitignore. | Admin Teknikal: sahkan header pada binaan yang akan dilancar; audit fail bukan bukti akses setiap peranan. |
| Admin operasi | 0 ADMIN; 2 SUPER_ADMIN aktif. | Pemilik: sahkan model liputan pentadbiran; jangan tambah akses untuk memadam amaran. |
| Entiti untuk profil aktif | 9 profil STAFF terjejas; 6 ada satu calon dari rekod HR aktif yang dipautkan dalam organisasi sama, 3 tiada bukti. | HR: sahkan 6 padanan dan bekalkan rekod bagi 3 lagi; buat perubahan hanya melalui aliran rasmi. |
| Log masuk pertama | 26 belum pernah log masuk: 21 STAFF, 3 DRIVER, 1 HR, 1 CEO_FACTORY. Tiada profil aktif tanpa Auth. | HR/AM: jalankan onboarding dan UAT peranan; jangan reset kata laluan secara pukal. |
| Sejarah migrasi | Repo 238 fail; production 237 rekod (terakhir `20261203205100`); staging 194 (terakhir `20261121210000`). Rutin padanan HQ `resolve_pos_fiuu_vt_portal_capture` wujud di production tetapi versi `20261205111200` tidak direkodkan di sana; staging belum ada rutin itu. | Admin Teknikal: bandingkan set versi dan definisi rutin tepat sebelum cadangkan pembetulan sejarah. Jangan anggap fungsi tiada di production atau jalankan push pukal. |
| Sandaran dan checkpoint | Checkpoint repo wujud. Sandaran DB production terkini yang kelihatan ketika audit: 5 Disember 22:59:34 MYT (Supabase 14:59:34 UTC). | Admin Teknikal: sahkan sandaran objek Storage dan uji pemulihan dalam persekitaran terasing. Jangan restore production. |
| PWA / binaan mudah alih | Manifest dan service worker wujud dalam repo. Audit mobile CLI tidak boleh diteruskan tanpa pemboleh ubah staging yang diperlukan dalam sesi lokal. | Admin Teknikal: jalankan audit daripada persekitaran staging yang sah dan UAT pada peranti, tanpa bayaran ujian. |
| Penerbitan gedung | Play Console menunjukkan keluaran production Android 25 (1.8.7). Status iOS/D-U-N-S tidak disahkan. | Pemilik: semak App Store Connect secara berasingan. |
| Fiuu | Dashboard production: `fiuu_vt`, skop VT/pelepasan dikonfigurasi, worker tersedia dan heartbeat segar ketika semakan. OPA dan cloudECR bukan syarat untuk mod itu. | Finance/Operasi: semak peranti rasmi dan padankan bukti jualan sebenar dengan resit/settlement; heartbeat bukan bukti pembayaran. Kekalkan BR020 RM6.50 …85C62052 dalam semakan HQ. |

## Enam OK

| Semakan | Bukti dan batasan |
| --- | --- |
| Rahsia | Panel tidak memaparkan nilai rahsia. Ujian regresi memastikan mesej ralat dalaman tidak dipulangkan. |
| Supabase | Bacaan agregat production berjaya; pembaikan kini menguji bacaan dan bukan sekadar kewujudan env. |
| Profil aktif | 129 profil pada dashboard dan jumlah agregat SQL sepadan. |
| Entiti | 3 entiti direkod; kiraan bukan bukti pengasingan data. |
| Cawangan | 36 rekod, termasuk BR012 yang diarahkan tidak dikira untuk operasi. DB masih melabel BR012 ACTIVE; audit tidak mengubah statusnya. |
| Pentadbir | Sesi SUPER_ADMIN boleh mendapatkan dashboard. Ini tidak meluluskan UAT peranan lain atau membenarkan bypass. |
