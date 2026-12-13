import type { Metadata } from 'next';
import Link from 'next/link';

import { PublicInfoShell } from '@/components/public/public-info-shell';

export const metadata: Metadata = {
 title: 'RKJ One Gmail Reconciliation',
 description: 'Penggunaan Gmail baca sahaja untuk menyemak notifikasi bayaran Fiuu dalam RKJ One.',
};

export default function FiuuGmailReconciliationOverview() {
 return (
 <PublicInfoShell
  eyebrow="RKJ One · Integrasi kewangan"
  title="RKJ One Gmail Reconciliation"
  intro="Ciri ini membantu pasukan kewangan RKJ memadankan notifikasi pembayaran berjaya daripada Fiuu dengan rekod bayaran POS yang sedia ada."
  updatedOn="11 Disember 2026"
 >
  <section className="space-y-2">
   <h2 className="text-xl font-bold text-[#14120f]">Mengapa akses Gmail diperlukan?</h2>
   <p>
    Pengendali peti mel syarikat memberi kelulusan Gmail baca sahaja. Aplikasi
    mengesahkan peti mel yang diluluskan dan mencari notifikasi Fiuu mengikut
    pengirim, tajuk dan julat tarikh. Aplikasi tidak menghantar, mengubah,
    memindah atau memadam e-mel.
   </p>
  </section>
  <section className="space-y-2">
   <h2 className="text-xl font-bold text-[#14120f]">Apakah yang diperiksa?</h2>
   <p>
    Aplikasi membaca mesej calon untuk menyemak rujukan, amaun, merchant dan
    masa bayaran. Bukti disimpan sebagai medan berstruktur untuk semakan
    pasukan yang diberi kuasa, tanpa menyimpan isi penuh e-mel atau lampiran.
   </p>
  </section>
  <section className="space-y-2">
   <h2 className="text-xl font-bold text-[#14120f]">Apa yang dibuat dalam mod imbasan sahaja?</h2>
   <p>
    Imbasan menyediakan bukti dan menandakan percanggahan untuk semakan
    Finance. Ia tidak mencaj pelanggan, mengeluarkan resit atau mengubah
    rekod jualan. Penyata bank masih disemak melalui proses kewangan RKJ.
   </p>
   <p>Integrasi ini belum diaktifkan untuk kegunaan production.</p>
  </section>
  <section className="space-y-2">
   <h2 className="text-xl font-bold text-[#14120f]">Privasi dan sokongan</h2>
   <p>
    Baca <Link href="/privacy" className="font-semibold text-[#6b5319] underline">Polisi Privasi RKJ One</Link>.
    Pengendali peti mel boleh menarik balik kelulusan di tetapan Akaun
    Google. Hubungi <Link href="/support" className="font-semibold text-[#6b5319] underline">Sokongan RKJ One</Link> untuk bantuan.
   </p>
  </section>
 </PublicInfoShell>
 );
}
