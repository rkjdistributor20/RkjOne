import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, ProfileWithBranch } from "@/types/database";
import { getPosQrPaymentMode } from "../pos/fiuu";
import {
  getFiuuVtBranches,
  getFiuuVtCashierReleaseBranches,
  isFiuuVtCashierReleaseRuntimeReady,
} from "../pos/fiuu-vt-server";
import { hasRecentFiuuVtRecoverySuccess } from "../pos/fiuu-vt-recovery-heartbeat";
import {
  buildProductionReadiness,
  type ProductionReadinessSnapshot,
} from "./production-readiness";

export type SystemHealthStatus = "PASS" | "WARN" | "FAIL";

export type SystemHealthCheck = {
  key: string;
  label: string;
  status: SystemHealthStatus;
  detail: string;
  action?: string;
  review?: "ACTION" | "EVIDENCE" | "EXTERNAL";
  owner?: string;
};

export type SystemHealthSection = {
  key: string;
  title: string;
  description: string;
  checks: SystemHealthCheck[];
};

export type LaunchControlStatus = "DONE" | "ACTION" | "WAITING";

export type LaunchControlItem = {
  key: string;
  title: string;
  owner: string;
  priority: "P0" | "P1" | "P2";
  status: LaunchControlStatus;
  summary: string;
  next_step: string;
  proof: string[];
};

export type LaunchControlSnapshot = {
  done: number;
  action: number;
  waiting: number;
  items: LaunchControlItem[];
};

export type SystemHealthSnapshot = {
  generated_at: string;
  overall: SystemHealthStatus;
  production_readiness: ProductionReadinessSnapshot;
  launch_control: LaunchControlSnapshot;
  profile: {
    id: string;
    name: string;
    role: string;
    legal_entity_id: string | null;
  };
  counters: {
    branches: number | null;
    legal_entities: number | null;
    active_profiles: number | null;
    active_admins: number | null;
    active_super_admins: number | null;
    active_profiles_missing_legal_entity: number | null;
    active_profiles_without_auth_user: number | null;
    active_profiles_never_signed_in: number | null;
    migrations: number | null;
  };
  sections: SystemHealthSection[];
};

type DbClient = SupabaseClient<Database>;

function statusWeight(status: SystemHealthStatus) {
  if (status === "FAIL") return 3;
  if (status === "WARN") return 2;
  return 1;
}

function worstStatus(statuses: SystemHealthStatus[]): SystemHealthStatus {
  return statuses.reduce<SystemHealthStatus>(
    (worst, status) =>
      statusWeight(status) > statusWeight(worst) ? status : worst,
    "PASS",
  );
}

async function countTable(
  supabase: DbClient,
  table: string,
  eq?: { column: string; value: string },
) {
  try {
    let query = supabase
      .from(table as keyof Database["public"]["Tables"])
      .select("id", { count: "exact", head: true });
    if (eq) query = query.eq(eq.column, eq.value);
    const { count, error } = await query;
    if (error) return null;
    return count;
  } catch {
    return null;
  }
}

function check(
  key: string,
  label: string,
  status: SystemHealthStatus,
  detail: string,
  action?: string,
  review?: SystemHealthCheck["review"],
  owner?: string,
): SystemHealthCheck {
  return { key, label, status, detail, action, review, owner };
}

function envReady(names: string[]) {
  return names.some((name) => Boolean(process.env[name]));
}

const FIUU_BRANCH_CODE_PATTERN = /^BR(?:00[1-9]|0[12]\d|03[0-6])$/;
const FIUU_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FIUU_IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]{4,20}$/;
const FIUU_CREDENTIAL_VERSION_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasCompleteFiuuApplicationsConfig(raw: string | undefined): boolean {
  if (!raw?.trim()) return false;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isObjectRecord(parsed)) return false;
    const entries = Object.entries(parsed);
    if (entries.length === 0) return false;
    const normalizedBranches = new Set<string>();

    return entries.every(([rawBranchCode, value]) => {
      const branchCode = rawBranchCode.trim().toUpperCase();
      if (rawBranchCode !== rawBranchCode.trim()
        || !FIUU_BRANCH_CODE_PATTERN.test(branchCode)
        || normalizedBranches.has(branchCode)
        || !isObjectRecord(value)) return false;
      normalizedBranches.add(branchCode);

      const organizationId = typeof value.organizationId === "string"
        ? value.organizationId.trim()
        : "";
      const branchId = typeof value.branchId === "string"
        ? value.branchId.trim()
        : "";
      const applicationCode = typeof value.applicationCode === "string"
        ? value.applicationCode.trim()
        : "";
      const secretKey = typeof value.secretKey === "string"
        ? value.secretKey.trim()
        : "";
      const storeId = typeof value.storeId === "string"
        ? value.storeId.trim()
        : "";
      const terminalId = typeof value.terminalId === "string"
        ? value.terminalId.trim()
        : "";
      const credentialVersion = typeof value.credentialVersion === "string"
        ? value.credentialVersion
        : "";

      return FIUU_UUID_PATTERN.test(organizationId)
        && FIUU_UUID_PATTERN.test(branchId)
        && applicationCode.length > 0
        && applicationCode.length <= 32
        && secretKey.length > 0
        && FIUU_IDENTIFIER_PATTERN.test(storeId)
        && FIUU_IDENTIFIER_PATTERN.test(terminalId)
        && FIUU_CREDENTIAL_VERSION_PATTERN.test(credentialVersion);
    });
  } catch {
    return false;
  }
}

async function loadAccessReadiness(supabase: DbClient) {
  const unavailable = {
    activeAdmins: null,
    activeSuperAdmins: null,
    activeProfilesMissingLegalEntity: null,
    activeProfilesWithoutAuthUser: null,
    activeProfilesNeverSignedIn: null,
  };
  const pageSize = 1000;
  const profiles: Array<{
    id: string;
    role: Database["public"]["Enums"]["user_role"];
    legal_entity_id: string | null;
  }> = [];
  for (let page = 0; ; page += 1) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, role, legal_entity_id")
      .eq("status", "ACTIVE")
      .order("id")
      .range(page * pageSize, (page + 1) * pageSize - 1);
    if (error || !data) return unavailable;
    profiles.push(...data);
    if (data.length < pageSize) break;
  }

  const activeAdmins = profiles.filter((item) => item.role === "ADMIN").length;
  const activeSuperAdmins = profiles.filter((item) => item.role === "SUPER_ADMIN").length;
  const activeProfilesMissingLegalEntity = profiles.filter(
    (item) =>
      item.role !== "SUPER_ADMIN" &&
      item.role !== "ADMIN" &&
      item.legal_entity_id === null,
  ).length;

  const authUsers = new Map<string, string | undefined>();
  for (let page = 1; ; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage: pageSize,
    });
    if (error || !data) {
      return {
        ...unavailable,
        activeAdmins,
        activeSuperAdmins,
        activeProfilesMissingLegalEntity,
      };
    }
    data.users.forEach((user) => authUsers.set(user.id, user.last_sign_in_at));
    if (data.users.length < pageSize) break;
  }
  return {
    activeAdmins,
    activeSuperAdmins,
    activeProfilesMissingLegalEntity,
    activeProfilesWithoutAuthUser: profiles.filter(
      (item) => !authUsers.has(item.id),
    ).length,
    activeProfilesNeverSignedIn: profiles.filter(
      (item) => authUsers.has(item.id) && !authUsers.get(item.id),
    ).length,
  };
}

async function probeFiuuDatabaseSchema(supabase: DbClient, mode: "fiuu" | "fiuu_vt" | "fiuu_cloudecr") {
  const probe = supabase as unknown as {
    from: (table: string) => {
      select: (
        columns: string,
        options: { count: "exact"; head: true },
      ) => PromiseLike<{ error: unknown }>;
    };
    rpc: (
      functionName: "is_pos_fiuu_opa_rollout_control_ready",
    ) => PromiseLike<{ data: unknown; error: unknown }>;
  };

  try {
    const paymentColumns = "expires_at, provider_order_id, provider_result, provider_status_checked_at, provider_transaction_id";
    const vtColumns = "fiuu_vt_cancel_requested_at, fiuu_vt_cancel_attempt_id, fiuu_vt_cashier_released_at";
    const opaColumns = "provider_reconcile_reference_id, provider_reconcile_claimed_at, provider_sale_reported_at, fiuu_opa_reconcile_state, fiuu_opa_reconcile_attempt_count, fiuu_opa_reconcile_next_at, fiuu_opa_reconcile_claim_token, fiuu_opa_reconcile_lease_expires_at";
    const checks = await Promise.all([
      probe
        .from("pos_online_payments")
        .select(
          mode === "fiuu" ? `${paymentColumns}, ${opaColumns}` : mode === "fiuu_vt" ? `${paymentColumns}, ${vtColumns}` : paymentColumns,
          { count: "exact", head: true },
        ),
      ...mode === "fiuu_vt" ? [probe
        .from("pos_fiuu_vt_attempts")
        .select(
          "state, result_fingerprint, result_json, processing_lease_token, processing_lease_expires_at, quarantined_at",
          { count: "exact", head: true },
        )] : [],
      ...mode === "fiuu" ? [probe
        .from("pos_fiuu_opa_reconciliation_attempts")
        .select("id", { count: "exact", head: true }),
      probe
        .from("pos_fiuu_opa_signed_evidence")
        .select("id", { count: "exact", head: true }),
      probe
        .from("pos_fiuu_opa_branch_rollouts")
        .select("organization_id", { count: "exact", head: true })] : [],
    ]);
    if (!checks.every(({ error }) => !error)) return false;
    if (mode !== "fiuu") return true;

    const { data, error } = await probe.rpc(
      "is_pos_fiuu_opa_rollout_control_ready",
    );
    return !error && data === true;
  } catch {
    return false;
  }
}

export async function hasFiuuDatabaseSchema(supabase: DbClient, mode?: "fiuu" | "fiuu_vt" | "fiuu_cloudecr") {
  if (mode) return probeFiuuDatabaseSchema(supabase, mode);
  // Preserve the combined schema audit for callers testing all prepared paths.
  const vt = await probeFiuuDatabaseSchema(supabase, "fiuu_vt");
  return vt && probeFiuuDatabaseSchema(supabase, "fiuu");
}

export function getVtConfigurationHealth() {
  try {
    const recoveryBranches = getFiuuVtBranches();
    const releaseBranches = getFiuuVtCashierReleaseBranches();
    const releaseCount = [...releaseBranches].filter((branch) => recoveryBranches.has(branch)).length;
    return releaseBranches.size === releaseCount
      ? { recoveryCount: recoveryBranches.size, releaseCount }
      : null;
  } catch {
    // The runtime parsers may include invalid env fragments in their errors.
    return null;
  }
}

function launchItem(
  key: string,
  title: string,
  owner: string,
  priority: LaunchControlItem["priority"],
  status: LaunchControlStatus,
  summary: string,
  nextStep: string,
  proof: string[],
): LaunchControlItem {
  return {
    key,
    title,
    owner,
    priority,
    status,
    summary,
    next_step: nextStep,
    proof,
  };
}

export function buildLaunchControl(input: {
  hasSupabaseEnv: boolean;
  hasFiuuCredentials: boolean;
  hasFiuuRecoveryWorkerConfig: boolean;
  hasFiuuRecoveryOperationalGate: boolean;
  hasFiuuVtPilot: boolean;
  hasFiuuVtCashierReleasePilot: boolean;
  hasFiuuVtRecoveryWorkerConfig: boolean;
  hasFiuuVtRecoveryHeartbeat: boolean;
  hasFiuuCloudEcrPilot: boolean;
  hasFiuuSchema: boolean;
  posQrPaymentMode: "manual" | "fiuu" | "fiuu_vt" | "fiuu_cloudecr";
  branches: number | null;
  legalEntities: number | null;
  activeProfiles: number | null;
  activeAdmins: number | null;
  activeProfilesMissingLegalEntity: number | null;
  activeProfilesWithoutAuthUser: number | null;
  activeProfilesNeverSignedIn: number | null;
  migrationRows: number | null;
}): LaunchControlSnapshot {
  const hasCoreData =
    (input.branches ?? 0) >= 36 &&
    (input.legalEntities ?? 0) >= 3 &&
    (input.activeProfiles ?? 0) > 0;
  const hasMigrations = (input.migrationRows ?? 0) > 0;
  const hasCompleteAccess = (input.activeAdmins ?? 0) > 0 &&
    input.activeProfilesMissingLegalEntity === 0 &&
    input.activeProfilesWithoutAuthUser === 0;
  const hasCompletedFirstLogin = input.activeProfilesNeverSignedIn === 0;
  const hasFiuuRuntime = ((input.posQrPaymentMode === "fiuu"
    && input.hasFiuuCredentials
    && input.hasFiuuRecoveryWorkerConfig
    && input.hasFiuuRecoveryOperationalGate) ||
    (input.posQrPaymentMode === "fiuu_vt"
      && input.hasFiuuVtPilot
      && (!input.hasFiuuVtCashierReleasePilot
        || (input.hasFiuuVtRecoveryWorkerConfig
          && input.hasFiuuVtRecoveryHeartbeat))) ||
    (input.posQrPaymentMode === "fiuu_cloudecr" && input.hasFiuuCloudEcrPilot)) &&
    input.hasFiuuSchema;
  const items: LaunchControlItem[] = [
    launchItem(
      "browser-uat",
      "UAT browser semua dashboard",
      "Owner / Pentadbir Utama",
      "P0",
      "ACTION",
      "Semak dashboard Owner, HQ Distributor, Kilang, OM, AM, Driver, Staf Jualan, HR, Finance dan Ejen supaya tiada teks pelik atau flow tersangkut.",
      "Login ikut role satu demi satu, buat rekod isu kecil, kemudian refresh production selepas fix.",
      ["Role dashboard", "POS flow", "Branch profile"],
    ),
    launchItem(
      "pos-pilot",
      "Pilot POS BR011 RNR Sg Nyiur Arah Utara",
      "AM / OM / Staf Testing",
      "P0",
      input.branches !== null && input.branches >= 36 ? "ACTION" : "WAITING",
      "Sahkan SOP stok, penyegerakan dan penutupan syif tanpa mengganggu kaunter aktif.",
      "Gunakan data sintetik staging atau bukti operasi sebenar yang sudah direkodkan.",
      ["BR011", "Shift SOP"],
    ),
    launchItem(
      "payment-live",
      "Payment gateway live",
      "Finance / Owner",
      "P0",
      hasFiuuRuntime ? "ACTION" : "WAITING",
      hasFiuuRuntime
        ? "Pemeriksaan runtime bagi mod aktif tersedia. Bukti resit, pemulihan dan settlement perlu disahkan berasingan."
        : input.posQrPaymentMode === "fiuu"
          && input.hasFiuuRecoveryWorkerConfig
          && !input.hasFiuuRecoveryOperationalGate
          ? "Konfigurasi worker pemulihan OPA ditemui, tetapi tiada bukti scheduler atau operational gate sedang berjalan."
          : "Bukti kesiapan untuk mod QR yang dipilih belum mencukupi.",
      hasFiuuRuntime
        ? "Padankan rekod jualan sedia ada dengan resit dan settlement. Jangan buat bayaran ujian."
        : "Semak diagnosis bagi mod aktif di bawah. Jangan tukar kaedah pembayaran untuk meluluskan audit.",
      [`Mod QR POS: ${input.posQrPaymentMode}`, "Resit", "Settlement"],
    ),
    launchItem(
      "store-release",
      "Play Store & App Store release",
      "Owner / Admin Teknikal",
      "P1",
      "WAITING",
      "Status penerbitan Android dan iOS tidak disahkan oleh runtime aplikasi.",
      "Semak status platform secara berasingan dalam konsol rasmi.",
      ["Play Console", "App Store Connect"],
    ),
    launchItem(
      "supabase-lockdown",
      "Kunci akses production",
      "Admin Teknikal",
      "P0",
      input.hasSupabaseEnv && hasCompleteAccess ? "ACTION" : "WAITING",
      "Sistem testing owner tidak disekat, tetapi sebelum go-live perlu pastikan signup awam OFF, RLS aktif dan role sensitif diuji.",
      "Semak Supabase Auth, RLS policy, service role usage dan audit log sebelum buka kepada staf real.",
      ["Supabase Auth", "RLS", "Audit log"],
    ),
    launchItem(
      "go-live-36",
      "Go-live 36 cawangan",
      "Owner / OM / AM",
      "P1",
      hasCoreData && hasCompleteAccess && hasCompletedFirstLogin
        ? "ACTION"
        : "WAITING",
      "Data cawangan, staf, role dan profile syarikat perlu disahkan sebelum sistem digunakan di semua kiosk.",
      "Mulakan dari pilot 1 cawangan, kemudian tambah batch kawasan selepas SOP POS dan stock count stabil.",
      ["36 cawangan", "AM area", "Training"],
    ),
    launchItem(
      "checkpoint",
      "Checkpoint & backup kerja",
      "Codex / Admin Teknikal",
      "P2",
      hasMigrations ? "WAITING" : "ACTION",
      "Rekod kerja, migration dan resume perlu sentiasa dikemaskini supaya kerja boleh disambung tanpa kehilangan konteks.",
      "Update CHECKPOINT.json dan RESUME.md selepas perubahan besar atau deploy.",
      ["CHECKPOINT.json", "RESUME.md", "schema_migrations"],
    ),
  ];

  return {
    done: items.filter((item) => item.status === "DONE").length,
    action: items.filter((item) => item.status === "ACTION").length,
    waiting: items.filter((item) => item.status === "WAITING").length,
    items,
  };
}

export async function buildSystemHealthSnapshot(
  supabase: DbClient,
  profile: ProfileWithBranch,
): Promise<SystemHealthSnapshot> {
  const now = new Date().toISOString();
  const posQrPaymentMode = getPosQrPaymentMode();
  const vtConfiguration = posQrPaymentMode === "fiuu_vt" ? getVtConfigurationHealth() : null;
  const [
    branches,
    legalEntities,
    activeProfiles,
    accessReadiness,
    hasFiuuSchema,
    hasFiuuVtRecoveryHeartbeat,
  ] =
    await Promise.all([
      countTable(supabase, "branches"),
      countTable(supabase, "legal_entities"),
      countTable(supabase, "profiles", {
        column: "status",
        value: "ACTIVE",
      }),
      loadAccessReadiness(supabase),
      posQrPaymentMode === "manual" ? false : hasFiuuDatabaseSchema(supabase, posQrPaymentMode),
      vtConfiguration?.releaseCount ? hasRecentFiuuVtRecoverySuccess(supabase) : false,
    ]);
  // Migration history is not exposed through the public Data API.
  // Keep it unknown here and verify it through the CLI or dashboard.
  const migrationRows = null;
  const hasSupabaseEnv =
    envReady(["NEXT_PUBLIC_SUPABASE_URL"]) &&
    envReady(["SUPABASE_SERVICE_ROLE_KEY"]);
  const hasFiuuCredentials = hasCompleteFiuuApplicationsConfig(
    process.env.POS_FIUU_APPLICATIONS_JSON,
  );
  const fiuuRecoverySecret = (process.env.FIUU_RECONCILIATION_SECRET ?? "").trim();
  const hasFiuuRecoveryWorkerConfig =
    process.env.FIUU_RECONCILIATION_ENABLED?.trim().toLowerCase() === "true"
    && fiuuRecoverySecret.length >= 32;
  const hasFiuuVtRecoveryWorkerConfig = isFiuuVtCashierReleaseRuntimeReady();
  // Enable flag + secret only proves that the worker endpoint is configured.
  // Keep launch readiness fail-closed until a scheduler heartbeat or equivalent
  // operational gate can be verified independently.
  const hasFiuuRecoveryOperationalGate = false;
  const hasFiuuVtPilot = Boolean(vtConfiguration?.recoveryCount);
  const hasFiuuVtCashierReleasePilot = Boolean(vtConfiguration?.releaseCount);
  const fiuuCloudEcrBaseUrl = process.env.POS_FIUU_CLOUDECR_BASE_URL?.trim()
    .replace(/\/$/, "");
  const hasFiuuCloudEcrPilot = Boolean(process.env.POS_FIUU_CLOUDECR_BRANCHES?.trim())
    && fiuuCloudEcrBaseUrl === "https://cloudecr.fiuu.com"
    && Boolean(process.env.POS_FIUU_CLOUDECR_POS_ID?.trim())
    && Boolean(process.env.POS_FIUU_CLOUDECR_PASSWORD?.trim())
    && Boolean(process.env.POS_FIUU_CLOUDECR_MERCHANT_ID?.trim())
    && Boolean(process.env.POS_FIUU_CLOUDECR_DEVICE_ID?.trim())
    && Boolean(process.env.POS_FIUU_CLOUDECR_TERMINAL_SN?.trim())
    && Boolean(process.env.POS_FIUU_CLOUDECR_SECRET_KEY?.trim());
  const dbConnected = [branches, legalEntities, activeProfiles].some((count) => count !== null);
  const dbComplete = [branches, legalEntities, activeProfiles].every((count) => count !== null);
  const vtHealthy = hasFiuuVtPilot && hasFiuuSchema &&
    (!hasFiuuVtCashierReleasePilot || (hasFiuuVtRecoveryWorkerConfig && hasFiuuVtRecoveryHeartbeat));
  const productionReadiness = buildProductionReadiness({
    hasSupabaseEnv,
    // These operational gates require fresh external evidence. Never infer
    // completion merely from environment variables or database row counts.
    roleUatPassed: false,
    auditTrailVerified: false,
    backupRestoreConfirmed: false,
    posPilotPassed: false,
    monitoringVerified: false,
    hasFiuuCredentials,
    hasFiuuRecoveryWorker: hasFiuuRecoveryOperationalGate,
    hasFiuuVtPilot,
    hasFiuuVtCashierReleasePilot,
    hasFiuuVtRecoveryWorkerConfig,
    hasFiuuVtRecoveryHeartbeat,
    hasFiuuCloudEcrPilot,
    hasFiuuSchema,
    fiuuLiveUatPassed: false,
    posQrPaymentMode,
    branches,
    legalEntities,
    activeProfiles,
    activeAdmins: accessReadiness.activeAdmins,
    activeProfilesMissingLegalEntity:
      accessReadiness.activeProfilesMissingLegalEntity,
    activeProfilesWithoutAuthUser:
      accessReadiness.activeProfilesWithoutAuthUser,
    activeProfilesNeverSignedIn:
      accessReadiness.activeProfilesNeverSignedIn,
    migrationRows,
  });
  const launchControl = buildLaunchControl({
    hasSupabaseEnv,
    hasFiuuCredentials,
    hasFiuuRecoveryWorkerConfig,
    hasFiuuRecoveryOperationalGate,
    hasFiuuVtPilot,
    hasFiuuVtCashierReleasePilot,
    hasFiuuVtRecoveryWorkerConfig,
    hasFiuuVtRecoveryHeartbeat,
    hasFiuuCloudEcrPilot,
    hasFiuuSchema,
    posQrPaymentMode,
    branches,
    legalEntities: legalEntities,
    activeProfiles,
    activeAdmins: accessReadiness.activeAdmins,
    activeProfilesMissingLegalEntity:
      accessReadiness.activeProfilesMissingLegalEntity,
    activeProfilesWithoutAuthUser:
      accessReadiness.activeProfilesWithoutAuthUser,
    activeProfilesNeverSignedIn:
      accessReadiness.activeProfilesNeverSignedIn,
    migrationRows,
  });

  const sections: SystemHealthSection[] = [
    {
      key: "security",
      title: "Keselamatan Aplikasi",
      description: "Kawalan asas production tanpa memaparkan rahsia sistem.",
      checks: [
        check(
          "runtime-secrets",
          "Rahsia tidak dipaparkan",
          "PASS",
          "Dashboard ini hanya tunjuk status readiness, bukan nilai API key, token, password atau service role key.",
        ),
        check(
          "supabase-env",
          "Sambungan Supabase admin",
          !hasSupabaseEnv || !dbConnected ? "FAIL" : dbComplete ? "PASS" : "WARN",
          !hasSupabaseEnv
            ? "Konfigurasi Supabase server tidak lengkap."
            : !dbConnected
              ? "Tiada bacaan data teras Supabase berjaya."
              : dbComplete
                ? "Bacaan cawangan, entiti dan profil aktif berjaya."
                : "Supabase boleh dicapai, tetapi bacaan data teras tidak lengkap.",
          dbComplete && hasSupabaseEnv ? undefined : "Semak sambungan, log pelayan dan konfigurasi Supabase.",
          "ACTION", "Admin Teknikal",
        ),
        check(
          "build-security-audit",
          "Audit fail melalui CLI",
          "WARN",
          "Keputusan audit kod bagi binaan ini tidak diterbitkan ke dashboard.",
          "Jalankan npm run system:audit dan semak header pada binaan yang hendak dilancar.",
          "EVIDENCE", "Admin Teknikal",
        ),
      ],
    },
    {
      key: "access",
      title: "Akses Pengguna & Data Syarikat",
      description:
        "Pastikan staf hanya nampak syarikat, cawangan dan modul yang berkaitan.",
      checks: [
        check(
          "active-profiles",
          "Profil aktif dipantau",
          activeProfiles !== null ? "PASS" : "WARN",
          activeProfiles !== null
            ? `${activeProfiles} profil aktif direkod dalam sistem.`
            : "Tidak dapat kira profil aktif.",
          "Semak role staf baharu selepas daftar HR.",
        ),
        check(
          "legal-entities",
          "Profil syarikat berasingan",
          legalEntities !== null && legalEntities >= 3 ? "PASS" : "WARN",
          legalEntities !== null
            ? `${legalEntities} syarikat legal direkod.`
            : "Tidak dapat kira syarikat legal.",
          "Pastikan RKJ Manufacturing, RKJ Distributor dan Roti Kaya Junus tidak bercampur akses.",
        ),
        check(
          "branch-scope",
          "Cawangan boleh diaudit",
          branches !== null && branches >= 36 ? "PASS" : "WARN",
          branches !== null
            ? `${branches} cawangan boleh dipantau.`
            : "Tidak dapat kira cawangan.",
          "Owner boleh semak profile cawangan, dokumen, POS, staf dan stok dari dashboard cawangan.",
        ),
        check(
          "active-admin",
          "Pentadbir operasi aktif",
          (accessReadiness.activeAdmins ?? 0) > 0 ? "PASS" : "WARN",
          accessReadiness.activeAdmins !== null
            ? `${accessReadiness.activeAdmins} akaun ADMIN aktif; ${accessReadiness.activeSuperAdmins ?? "belum disahkan"} SUPER_ADMIN aktif.`
            : "Tidak dapat mengesahkan akaun ADMIN aktif.",
          "Pemilik perlu sahkan liputan pentadbiran. Jangan tambah akses untuk memenuhi angka ini.",
          accessReadiness.activeAdmins === null ? "EVIDENCE" : "ACTION", "Pemilik",
        ),
        check(
          "profile-legal-entity-scope",
          "Skop syarikat profil aktif",
          accessReadiness.activeProfilesMissingLegalEntity === 0
            ? "PASS"
            : "WARN",
          accessReadiness.activeProfilesMissingLegalEntity !== null
            ? `${accessReadiness.activeProfilesMissingLegalEntity} profil aktif bukan pentadbir belum mempunyai legal entity.`
            : "Tidak dapat mengesahkan skop legal entity profil aktif.",
          "Selaraskan legal entity daripada rekod staf yang sah; jangan meneka cawangan atau wilayah.",
          accessReadiness.activeProfilesMissingLegalEntity === null ? "EVIDENCE" : "ACTION", "HR / Admin",
        ),
        check(
          "first-login-readiness",
          "Kesiapan log masuk pertama",
          accessReadiness.activeProfilesNeverSignedIn === 0 &&
          accessReadiness.activeProfilesWithoutAuthUser === 0
            ? "PASS"
            : "WARN",
          accessReadiness.activeProfilesNeverSignedIn !== null &&
          accessReadiness.activeProfilesWithoutAuthUser !== null
            ? `${accessReadiness.activeProfilesNeverSignedIn} profil aktif belum pernah log masuk; ${accessReadiness.activeProfilesWithoutAuthUser} tiada auth user.`
            : "Tidak dapat mengesahkan sejarah log masuk semua profil aktif.",
          "Jalankan onboarding dan UAT role sebenar secara batch sebelum rollout semua cawangan.",
          accessReadiness.activeProfilesNeverSignedIn === null ? "EVIDENCE" : "ACTION", "HR / AM",
        ),
      ],
    },
    {
      key: "backup",
      title: "Backup & Pemulihan",
      description:
        "Database dan worklog perlu ada rujukan pemulihan sebelum kerja besar.",
      checks: [
        check(
          "schema-migrations",
          "Migrasi database boleh dikesan",
          migrationRows !== null && migrationRows > 0 ? "PASS" : "WARN",
          migrationRows !== null
            ? `${migrationRows} rekod migration dikesan dalam database.`
            : "API ini tidak menyemak sejarah migrasi; status padanan dengan repo belum disahkan di dashboard.",
          "Bandingkan versi melalui Supabase Dashboard atau CLI dalam mod baca sahaja. Jangan push migrasi untuk menghilangkan amaran.",
          "EVIDENCE", "Admin Teknikal",
        ),
        check(
          "checkpoint-process",
          "Sandaran, pemulihan dan checkpoint",
          "WARN",
          "Checkpoint kod, sandaran pangkalan data dan ujian pemulihan ialah bukti berasingan; dashboard belum menyemaknya.",
          "Semak sandaran DB dan Storage, dan rekod ujian pemulihan dalam persekitaran terasing.",
          "EVIDENCE", "Admin Teknikal",
        ),
      ],
    },
    {
      key: "mobile",
      title: "PWA & Mobile App",
      description:
        "Semak kesiapan PWA dan status sebenar setiap platform secara berasingan.",
      checks: [
        check(
          "pwa-policy",
          "PWA dikawal melalui build audit",
          "WARN",
          "Manifest, service worker, AAB dan readiness audit disemak melalui npm run system:audit.",
          "Run npm run mobile:readiness sebelum submit Play Store/App Store.",
          "EVIDENCE", "Admin Teknikal",
        ),
        check(
          "duns-status",
          "Status penerbitan kedai aplikasi",
          "WARN",
          "Dashboard tidak membaca Play Console atau App Store Connect; ia tidak boleh mengesahkan status penerbitan atau D-U-N-S.",
          "Sahkan Android dan iOS secara berasingan dalam konsol rasmi masing-masing.",
          "EXTERNAL", "Pemilik / Admin Teknikal",
        ),
      ],
    },
    {
      key: "operations",
      title: "Operasi & Monitoring",
      description:
        "Kawalan UAT, health endpoint dan payment status sebelum sistem digunakan real.",
      checks: [
        check(
          "uat-mode",
          "Sesi pentadbir dikenali",
          "PASS",
          "Sesi ini melepasi semakan akses pentadbir untuk dashboard. Ini bukan keputusan UAT peranan lain.",
        ),
        check(
          "payment-env",
          "Kesiapan Fiuu live",
          "WARN",
          posQrPaymentMode === "fiuu_vt"
            ? vtConfiguration
              ? `Mod QR POS: fiuu_vt. Skema VT: ${hasFiuuSchema ? "lulus probe" : "belum disahkan"}. Konfigurasi: ${vtConfiguration.recoveryCount} cawangan semakan VT, ${vtConfiguration.releaseCount} cawangan dalam senarai pelepasan. ${hasFiuuVtCashierReleasePilot ? `Worker VT: ${hasFiuuVtRecoveryWorkerConfig ? "dikonfigurasi" : "belum lengkap"}; heartbeat: ${hasFiuuVtRecoveryHeartbeat ? "segar" : "tiada atau lapuk"}.` : "Pelepasan kaunter tidak dikonfigurasi."} Senarai ini tidak membuktikan kesiapan tablet atau settlement.`
              : "Mod QR POS: fiuu_vt. Senarai cawangan VT tidak sah atau tidak sepadan."
            : posQrPaymentMode === "fiuu"
              ? `Mod QR POS: fiuu (OPA). Pemetaan: ${hasFiuuCredentials ? "lengkap" : "belum lengkap"}; skema: ${hasFiuuSchema ? "lulus probe" : "belum disahkan"}; worker: ${hasFiuuRecoveryWorkerConfig ? "dikonfigurasi" : "belum lengkap"}. Operasi scheduler belum dibuktikan.`
              : posQrPaymentMode === "fiuu_cloudecr"
                ? `Mod QR POS: fiuu_cloudecr. Konfigurasi: ${hasFiuuCloudEcrPilot ? "ditemui" : "belum lengkap"}; skema asas: ${hasFiuuSchema ? "lulus probe" : "belum disahkan"}.`
                : "Mod QR POS: manual. Tiada semakan gateway aktif dalam mod ini.",
          posQrPaymentMode === "fiuu_vt" && !vtHealthy
            ? "Semak skop VT, skema atau worker yang belum disahkan. Jangan lepaskan kaunter secara paksa."
            : "Padankan jualan sebenar sedia ada dengan resit dan settlement jika berkenaan. Jangan jana bayaran ujian.",
          posQrPaymentMode === "fiuu_vt" && !vtHealthy ? "ACTION" : "EVIDENCE", "Finance / Admin Teknikal",
        ),
      ],
    },
  ];

  const allStatuses = sections.flatMap((section) =>
    section.checks.map((item) => item.status),
  );

  return {
    generated_at: now,
    overall: worstStatus(allStatuses),
    production_readiness: productionReadiness,
    launch_control: launchControl,
    profile: {
      id: profile.id,
      name: profile.full_name,
      role: profile.role,
      legal_entity_id: profile.legal_entity_id ?? null,
    },
    counters: {
      branches,
      legal_entities: legalEntities,
      active_profiles: activeProfiles,
      active_admins: accessReadiness.activeAdmins,
      active_super_admins: accessReadiness.activeSuperAdmins,
      active_profiles_missing_legal_entity:
        accessReadiness.activeProfilesMissingLegalEntity,
      active_profiles_without_auth_user:
        accessReadiness.activeProfilesWithoutAuthUser,
      active_profiles_never_signed_in:
        accessReadiness.activeProfilesNeverSignedIn,
      migrations: migrationRows,
    },
    sections,
  };
}
