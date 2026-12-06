export type ProductionReadinessStatus = 'READY' | 'NEEDS_ACTION' | 'BLOCKED';
export type ProductionReadinessPriority = 'P0' | 'P1' | 'P2';

export type ProductionReadinessArea = {
 key: string;
 title: string;
 owner: string;
 priority: ProductionReadinessPriority;
 status: ProductionReadinessStatus;
 summary: string;
 next_step: string;
 proof: string[];
};

export type ProductionReadinessSnapshot = {
 score: number;
 ready: number;
 needs_action: number;
 blocked: number;
 areas: ProductionReadinessArea[];
};

type ReadinessInput = {
 hasSupabaseEnv: boolean;
 roleUatPassed: boolean;
 auditTrailVerified: boolean;
 backupRestoreConfirmed: boolean;
 posPilotPassed: boolean;
 monitoringVerified: boolean;
 hasFiuuCredentials: boolean;
 hasFiuuRecoveryWorker: boolean;
 hasFiuuVtPilot: boolean;
 hasFiuuVtCashierReleasePilot: boolean;
 hasFiuuVtRecoveryWorkerConfig: boolean;
 hasFiuuVtRecoveryHeartbeat: boolean;
 hasFiuuCloudEcrPilot: boolean;
 hasFiuuSchema: boolean;
 fiuuLiveUatPassed: boolean;
 posQrPaymentMode: 'manual' | 'fiuu' | 'fiuu_vt' | 'fiuu_cloudecr';
 branches: number | null;
 legalEntities: number | null;
 activeProfiles: number | null;
 activeAdmins: number | null;
 activeProfilesMissingLegalEntity: number | null;
 activeProfilesWithoutAuthUser: number | null;
 activeProfilesNeverSignedIn: number | null;
 migrationRows: number | null;
};

function area(
 key: string,
 title: string,
 owner: string,
 priority: ProductionReadinessPriority,
 status: ProductionReadinessStatus,
 summary: string,
 next_step: string,
 proof: string[]): ProductionReadinessArea {
 return { key, title, owner, priority, status, summary, next_step, proof };
}

function scoreStatus(status: ProductionReadinessStatus) {
 if (status === 'READY') return 1;
 if (status === 'NEEDS_ACTION') return 0.5;
 return 0;
}

export function buildProductionReadiness(input: ReadinessInput): ProductionReadinessSnapshot {
 const hasThreeEntities = (input.legalEntities ?? 0) >= 3;
 const hasBranches = (input.branches ?? 0) >= 36;
 const hasProfiles = (input.activeProfiles ?? 0) > 0;
 const hasMigrations = (input.migrationRows ?? 0) > 0;
 const hasActiveAdmin = (input.activeAdmins ?? 0) > 0;
 const hasCompleteScope = input.activeProfilesMissingLegalEntity === 0;
 const hasCompleteAuth = input.activeProfilesWithoutAuthUser === 0;
 const hasCompletedFirstLogin = input.activeProfilesNeverSignedIn === 0;
 const fiuuRuntimeConfigured = (input.posQrPaymentMode === 'fiuu'
  && input.hasFiuuCredentials
  && input.hasFiuuRecoveryWorker)
  || (input.posQrPaymentMode === 'fiuu_vt'
   && input.hasFiuuVtPilot
   && (!input.hasFiuuVtCashierReleasePilot
    || (input.hasFiuuVtRecoveryWorkerConfig
     && input.hasFiuuVtRecoveryHeartbeat)))
  || (input.posQrPaymentMode === 'fiuu_cloudecr' && input.hasFiuuCloudEcrPilot);
 const fiuuReady = fiuuRuntimeConfigured
  && input.hasFiuuSchema
  && input.fiuuLiveUatPassed;

 const areas: ProductionReadinessArea[] = [
 area(
 'uat-roles',
 'UAT role sebenar',
 'Pentadbir Utama',
 'P0',
 !input.hasSupabaseEnv || !hasProfiles
  ? 'BLOCKED'
 : hasCompleteAuth && hasCompletedFirstLogin && input.roleUatPassed
   ? 'READY'
   : 'NEEDS_ACTION',
 'Login dan dashboard perlu diuji untuk owner, AM, OM, HR, Finance, staf POS, driver, kilang dan ejen.',
 'Jalankan UAT ikut peranan sebelum buka real operation.',
 [
  'npm run verify:login',
  `${input.activeProfilesNeverSignedIn ?? 'Semak CLI'} profil aktif belum pernah log masuk`,
  `${input.activeProfilesWithoutAuthUser ?? 'Semak CLI'} profil aktif tanpa auth user`,
 ]),
 area(
 'access-scope',
 'Akses ikut syarikat',
 'Admin / HR',
 'P0',
 !hasThreeEntities || !hasProfiles
  ? 'BLOCKED'
  : hasActiveAdmin && hasCompleteScope
   ? 'READY'
   : 'NEEDS_ACTION',
 'Data perlu kekal berasingan antara RKJ Manufacturing, RKJ Distributor dan Roti Kaya Junus.',
 'Semak role, legal entity dan branch scope selepas daftar staf baharu.',
 [
  `${input.legalEntities ?? 0} legal entity`,
  `${input.activeAdmins ?? 'Semak CLI'} ADMIN aktif`,
  `${input.activeProfilesMissingLegalEntity ?? 'Semak CLI'} profil aktif tanpa legal entity`,
 ]),
 area(
 'audit-trail',
 'Audit perubahan sensitif',
 'Admin / Owner',
 'P0',
 hasMigrations && input.auditTrailVerified ? 'READY' : 'NEEDS_ACTION',
 'Perubahan stok, staf, akses, gaji, dokumen dan delete/archive perlu ada rekod audit.',
 'Pastikan setiap dialog sensitif meminta sebab dan simpan actor/time.',
 [input.migrationRows === null ? 'Sejarah migrasi: belum disahkan' : `${input.migrationRows} rekod migrasi`]),
 area(
 'backup-restore',
 'Backup dan pemulihan',
 'Admin Teknikal',
 'P0',
 input.backupRestoreConfirmed ? 'READY' : 'NEEDS_ACTION',
 'Kewujudan sandaran dan keupayaan memulihkannya perlu disahkan berasingan.',
 'Semak sandaran pangkalan data dan Storage; rekod latihan restore dalam projek terasing.',
 ['Supabase Backups', 'Storage', 'Bukti ujian pemulihan']),
 area(
 'pos-offline',
 'POS, offline dan manual payment',
 'OM / AM',
 'P0',
 hasBranches && input.posPilotPassed ? 'READY' : 'NEEDS_ACTION',
 'Sahkan penyegerakan, stok dan syif bagi kaedah pembayaran yang diluluskan untuk cawangan.',
 'Uji dengan data sintetik di staging atau semak bukti operasi sebenar tanpa bayaran tambahan.',
 [`${input.branches ?? 0} cawangan`]),
 area(
 'payment-gateway',
 'Payment gateway live',
 'Finance / Owner',
 'P1',
 fiuuReady ? 'READY' : 'NEEDS_ACTION',
 'Kesiapan gateway dinilai mengikut mod QR POS yang benar-benar dikonfigurasi.',
 'Gunakan bukti resit, pemulihan dan settlement daripada transaksi sedia ada; jangan buat bayaran ujian.',
 [
  `Mod QR POS: ${input.posQrPaymentMode}`,
  ...(input.posQrPaymentMode === 'fiuu' ? [
   `Pemetaan OPA: ${input.hasFiuuCredentials ? 'dikesan' : 'belum lengkap'}`,
   `Operasi worker OPA: ${input.hasFiuuRecoveryWorker ? 'disahkan' : 'belum disahkan'}`,
  ] : []),
  ...(input.posQrPaymentMode === 'fiuu_vt' ? [
   `Skop VT: ${input.hasFiuuVtPilot ? 'dikonfigurasi' : 'belum disahkan'}`,
   `Pelepasan kaunter VT: ${input.hasFiuuVtCashierReleasePilot ? 'dikonfigurasi' : 'tidak aktif'}`,
   ...(input.hasFiuuVtCashierReleasePilot ? [
    `Worker VT + cron: ${input.hasFiuuVtRecoveryWorkerConfig ? 'lengkap' : 'belum lengkap'}`,
    `Heartbeat worker VT: ${input.hasFiuuVtRecoveryHeartbeat ? 'segar' : 'tiada atau lapuk'}`,
   ] : []),
  ] : []),
  ...(input.posQrPaymentMode === 'fiuu_cloudecr' ? [
   `Skop cloudECR: ${input.hasFiuuCloudEcrPilot ? 'dikonfigurasi' : 'belum disahkan'}`,
  ] : []),
  ...(input.posQrPaymentMode === 'manual' ? [] : [`Skema mod aktif: ${input.hasFiuuSchema ? 'lulus probe' : 'belum disahkan'}`]),
 ]),
 area(
 'payroll-governance',
 'Payroll tiga syarikat',
 'HR / Finance',
 'P1',
 hasThreeEntities ? 'READY' : 'NEEDS_ACTION',
 'Payroll perlu jelas ikut legal entity, staff type, elaun, potongan, cuti dan payslip.',
 'Uji generate draft payroll untuk setiap syarikat dan preview payslip sebelum finalize.',
 ['npm run verify:payroll', 'HR & Gaji']),
 area(
 'mobile-store',
 'PWA, Android dan iOS',
 'Owner / Admin Teknikal',
 'P1',
 'NEEDS_ACTION',
 'Status Android, iOS dan kesiapan PWA memerlukan bukti yang berasingan.',
 'Semak Play Console, App Store Connect dan jalankan npm run mobile:readiness untuk binaan yang tepat.',
 ['PWA manifest', 'Android shell', 'App Store documents']),
 area(
 'monitoring-alerts',
 'Monitoring dan alert',
 'Admin / Owner',
 'P1',
 input.hasSupabaseEnv && input.monitoringVerified ? 'READY' : 'NEEDS_ACTION',
 'Owner perlu nampak status health, stok kritikal, payment tertunggak dan isu cawangan tanpa buka semua modul.',
 'Semak Tetapan > Kesihatan Sistem dan Dashboard Owner setiap hari semasa pilot.',
 ['/api/health', '/api/system/health']),
 area(
 'training-rollout',
 'Training mode dan rollout staf',
 'HR / AM',
 'P2',
 'NEEDS_ACTION',
 'Staf perlu dilatih guna SOP sebenar tanpa dedah rahsia syarikat atau mengganggu operasi real.',
 'Buat pilot 1 cawangan, kemudian tambah 3 AM, kemudian buka ikut kawasan.',
 ['Reviewer account', 'Pilot BR011', 'Manual SOP POS']),
 ];

 const ready = areas.filter((item) => item.status === 'READY').length;
 const needsAction = areas.filter((item) => item.status === 'NEEDS_ACTION').length;
 const blocked = areas.filter((item) => item.status === 'BLOCKED').length;
 const score = Math.round(
 (areas.reduce((sum, item) => sum + scoreStatus(item.status), 0) / areas.length) * 100);

 return {
 score,
 ready,
 needs_action: needsAction,
 blocked,
 areas,
 };
}
