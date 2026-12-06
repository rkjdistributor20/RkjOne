import { describe, expect, it, vi } from "vitest";
import {
  buildLaunchControl,
  buildSystemHealthSnapshot,
  getVtConfigurationHealth,
  hasCompleteFiuuApplicationsConfig,
  hasFiuuDatabaseSchema,
} from "./health";

const VALID_MAPPING = {
  BR001: {
    organizationId: "11111111-1111-4111-8111-111111111111",
    branchId: "22222222-2222-4222-8222-222222222222",
    applicationCode: "application-code",
    secretKey: "server-only-secret",
    storeId: "STORE001",
    terminalId: "TERM001",
    credentialVersion: "v1.2026-11-03",
  },
};

describe("Fiuu OPA configuration health", () => {
  it("accepts a complete tenant-bound mapping with credential version", () => {
    expect(hasCompleteFiuuApplicationsConfig(JSON.stringify(VALID_MAPPING))).toBe(true);
  });

  it.each([
    "organizationId",
    "branchId",
    "applicationCode",
    "secretKey",
    "storeId",
    "terminalId",
    "credentialVersion",
  ])("rejects a mapping missing %s", (field) => {
    const entry = { ...VALID_MAPPING.BR001 } as Record<string, string>;
    delete entry[field];

    expect(hasCompleteFiuuApplicationsConfig(JSON.stringify({ BR001: entry }))).toBe(false);
  });

  it.each([
    "",
    " leading-space",
    "trailing-space ",
    "contains/slash",
    "version-that-is-longer-than-thirty-two-characters",
  ])("rejects invalid credentialVersion %j", (credentialVersion) => {
    expect(hasCompleteFiuuApplicationsConfig(JSON.stringify({
      BR001: { ...VALID_MAPPING.BR001, credentialVersion },
    }))).toBe(false);
  });

  it("rejects empty, malformed, non-canonical and duplicate-normalized mappings", () => {
    expect(hasCompleteFiuuApplicationsConfig(undefined)).toBe(false);
    expect(hasCompleteFiuuApplicationsConfig("not-json")).toBe(false);
    expect(hasCompleteFiuuApplicationsConfig("{}")).toBe(false);
    expect(hasCompleteFiuuApplicationsConfig(JSON.stringify({ BR037: VALID_MAPPING.BR001 }))).toBe(false);
    expect(hasCompleteFiuuApplicationsConfig(JSON.stringify({
      BR001: VALID_MAPPING.BR001,
      br001: VALID_MAPPING.BR001,
    }))).toBe(false);
  });
});

type SchemaProbeClient = Parameters<typeof hasFiuuDatabaseSchema>[0];

function createSchemaProbe(input?: {
  failingTable?: string;
  readiness?: boolean;
  rpcError?: boolean;
  rpcThrows?: boolean;
}) {
  const from = vi.fn((table: string) => ({
    select: vi.fn(async () => ({
      error: table === input?.failingTable ? new Error("missing") : null,
    })),
  }));
  const rpc = vi.fn(async () => {
    if (input?.rpcThrows) throw new Error("function missing");
    return {
      data: input?.readiness ?? true,
      error: input?.rpcError ? new Error("rpc unavailable") : null,
    };
  });

  return {
    client: { from, rpc } as unknown as SchemaProbeClient,
    from,
    rpc,
  };
}

describe("Fiuu database rollout-control health", () => {
  it("passes only when rollout table and readiness RPC are available", async () => {
    const { client, from, rpc } = createSchemaProbe();

    await expect(hasFiuuDatabaseSchema(client)).resolves.toBe(true);
    expect(from).toHaveBeenCalledWith("pos_fiuu_opa_branch_rollouts");
    expect(from).toHaveBeenCalledWith("pos_fiuu_vt_attempts");
    expect(rpc).toHaveBeenCalledWith(
      "is_pos_fiuu_opa_rollout_control_ready",
    );
  });

  it("fails closed when the rollout table is missing", async () => {
    const { client, rpc } = createSchemaProbe({
      failingTable: "pos_fiuu_opa_branch_rollouts",
    });

    await expect(hasFiuuDatabaseSchema(client)).resolves.toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("fails closed when the VT attempt/recovery schema is missing", async () => {
    const { client, rpc } = createSchemaProbe({
      failingTable: "pos_fiuu_vt_attempts",
    });

    await expect(hasFiuuDatabaseSchema(client)).resolves.toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not make live VT depend on OPA rollout or invoke its RPC", async () => {
    const { client, from, rpc } = createSchemaProbe({ failingTable: "pos_fiuu_opa_branch_rollouts" });
    await expect(hasFiuuDatabaseSchema(client, "fiuu_vt")).resolves.toBe(true);
    expect(from).not.toHaveBeenCalledWith("pos_fiuu_opa_branch_rollouts");
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    { readiness: false },
    { rpcError: true },
    { rpcThrows: true },
  ])("fails closed when rollout readiness is unavailable: %j", async (input) => {
    const { client } = createSchemaProbe(input);

    await expect(hasFiuuDatabaseSchema(client)).resolves.toBe(false);
  });
});

describe("system health readings", () => {
  function fixture(core: Readonly<Record<string, number | null>>) {
    const profiles = [
      { id: "owner", role: "SUPER_ADMIN", legal_entity_id: null },
      { id: "staff", role: "STAFF", legal_entity_id: null },
    ];
    const from = (table: string) => ({
      select: (_columns: string, options?: unknown) => {
        const result = { count: core[table] ?? null, error: null };
        if (options) return { ...result, eq: async () => result };
        return {
          eq: () => ({ order: () => ({ range: async () => ({ data: profiles, error: null }) }) }),
        };
      },
    });
    const rpc = vi.fn(async () => ({ data: true, error: null }));
    const client = { from, rpc, auth: { admin: { listUsers: async () => ({
      data: { users: [{ id: "owner", last_sign_in_at: "2026-12-06" }, { id: "staff" }] },
      error: null,
    }) } } } as unknown as Parameters<typeof buildSystemHealthSnapshot>[0];
    const profile = { id: "owner", full_name: "Owner", role: "SUPER_ADMIN" } as Parameters<typeof buildSystemHealthSnapshot>[1];
    return { client, profile, rpc };
  }

  it("keeps 15 checks, reports unknown migration separately, and uses the real VT paths", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "dummy-admin-key-not-for-output");
    vi.stubEnv("POS_QR_PAYMENT_MODE", "fiuu_vt");
    vi.stubEnv("POS_FIUU_VT_BRANCHES", "BR001,BR002");
    vi.stubEnv("POS_FIUU_VT_CASHIER_RELEASE_BRANCHES", "BR001");
    vi.stubEnv("FIUU_VT_RECOVERY_ENABLED", "true");
    vi.stubEnv("CRON_SECRET", "dummy".repeat(9));
    try {
      const { client, profile, rpc } = fixture({ branches: 36, legal_entities: 3, profiles: 2 });
      const result = await buildSystemHealthSnapshot(client, profile);
      const checks = result.sections.flatMap((section) => section.checks);
      expect(checks).toHaveLength(15);
      expect(checks.find((item) => item.key === "supabase-env")?.status).toBe("PASS");
      expect(checks.find((item) => item.key === "payment-env")).toMatchObject({
        status: "WARN", review: "EVIDENCE", detail: expect.stringContaining("heartbeat: segar"),
      });
      expect(result.counters).toMatchObject({ migrations: null, active_admins: 0, active_super_admins: 1 });
      expect(rpc).toHaveBeenCalledExactlyOnceWith("has_recent_pos_fiuu_vt_recovery_success", { p_max_age_seconds: 180 });
      expect(JSON.stringify(result)).not.toContain("dummy");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([
    [{ branches: null, legal_entities: null, profiles: null }, "FAIL"],
    [{ branches: 36, legal_entities: null, profiles: 2 }, "WARN"],
  ] as const)("does not equate environment variables to a successful DB read", async (core, status) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "dummy");
    vi.stubEnv("POS_QR_PAYMENT_MODE", "manual");
    try {
      const { client, profile, rpc } = fixture(core);
      const result = await buildSystemHealthSnapshot(client, profile);
      expect(result.sections[0].checks.find((item) => item.key === "supabase-env")?.status).toBe(status);
      expect(result.counters.legal_entities).toBeNull();
      expect(rpc).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["BR002", "BR001,BR001", "raw-config-value-must-not-leak"])(
    "rejects an invalid or out-of-scope VT release list",
    (releaseBranches) => {
      vi.stubEnv("POS_FIUU_VT_BRANCHES", "BR001");
      vi.stubEnv("POS_FIUU_VT_CASHIER_RELEASE_BRANCHES", releaseBranches);
      try {
        expect(getVtConfigurationHealth()).toBeNull();
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );
});

const BASE_LAUNCH_INPUT: Parameters<typeof buildLaunchControl>[0] = {
  hasSupabaseEnv: true,
  hasFiuuCredentials: true,
  hasFiuuRecoveryWorkerConfig: true,
  hasFiuuRecoveryOperationalGate: false,
  hasFiuuVtPilot: false,
  hasFiuuVtCashierReleasePilot: false,
  hasFiuuVtRecoveryWorkerConfig: false,
  hasFiuuVtRecoveryHeartbeat: false,
  hasFiuuCloudEcrPilot: false,
  hasFiuuSchema: true,
  posQrPaymentMode: "fiuu",
  branches: 36,
  legalEntities: 3,
  activeProfiles: 1,
  activeAdmins: 1,
  activeProfilesMissingLegalEntity: 0,
  activeProfilesWithoutAuthUser: 0,
  activeProfilesNeverSignedIn: 0,
  migrationRows: 1,
};

describe("Fiuu recovery launch gate", () => {
  it("keeps payment launch waiting when only worker config is present", () => {
    const payment = buildLaunchControl(BASE_LAUNCH_INPUT).items.find(
      (item) => item.key === "payment-live",
    );

    expect(payment?.status).toBe("WAITING");
    expect(payment?.summary).toContain("tiada bukti scheduler");
  });

  it("allows payment launch action only after the operational gate is proven", () => {
    const payment = buildLaunchControl({
      ...BASE_LAUNCH_INPUT,
      hasFiuuRecoveryOperationalGate: true,
    }).items.find((item) => item.key === "payment-live");

    expect(payment?.status).toBe("ACTION");
  });

  it("keeps VT cashier release waiting until its worker heartbeat is recent", () => {
    const configuredOnly = buildLaunchControl({
      ...BASE_LAUNCH_INPUT,
      posQrPaymentMode: "fiuu_vt",
      hasFiuuVtPilot: true,
      hasFiuuVtCashierReleasePilot: true,
      hasFiuuVtRecoveryWorkerConfig: true,
    }).items.find((item) => item.key === "payment-live");
    expect(configuredOnly?.status).toBe("WAITING");

    const operational = buildLaunchControl({
      ...BASE_LAUNCH_INPUT,
      posQrPaymentMode: "fiuu_vt",
      hasFiuuVtPilot: true,
      hasFiuuVtCashierReleasePilot: true,
      hasFiuuVtRecoveryWorkerConfig: true,
      hasFiuuVtRecoveryHeartbeat: true,
    }).items.find((item) => item.key === "payment-live");
    expect(operational?.status).toBe("ACTION");
  });
});
