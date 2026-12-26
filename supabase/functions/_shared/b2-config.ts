/* ============================================================================
 * B2 BUCKET CONFIGURATION — SINGLE SOURCE OF TRUTH
 *
 * PURPOSE: Centralized bucket tier configuration eliminated the 5+ scattered
 * config sources that previously existed across the codebase. All modules now
 * import from this single file, guaranteeing config consistency and enabling
 * compile-time validation of bucket tier readiness.
 *
 * TIER NAMING CONVENTION (CRITICAL):
 *   - Code tier names: B2, B2_SECONDARY, B2_TERTIARY, B2_QUARTET, B2_QUINTET, B2_SEXTET, B2_SEPTET, B2_OCTET, B2_NONET, B2_DECTET, B2_UNDECET, B2_DUODECET, B2_TREDECET, B2_QUATTUORDECET, B2_QUINDECET, B2_SEXDECET, GRAPHON
 *   - Env var prefixes: B2_, B2_SECONDARY_, B2_TERTIARY_, B2_QUARTET_, B2_QUINTA_, B2_SEXTET_, B2_SEPTET_, B2_OCTET_, B2_NONET_, B2_DECTET_, B2_UNDECET_, B2_DUODECET_, B2_TREDECET_, B2_QUATTUORDECET_, B2_QUINDECET_, B2_SEXDECET_, GRAPHON_
 *   - GRAPHON is the odd one out: it is an S3-compatible tier on Graphon
 *     Storage (free storage alongside Backblaze). One API key
 *     (`GRAPHON_API_KEY`, format `gak_<accessKeyId>.<secret>`) is BOTH the
 *     SigV4 access key ID (the part between `gak_` and `.`) and the secret
 *     (the whole key). The S3 endpoint is workspace-scoped:
 *     `https://<GRAPHON_WORKSPACE_ID>.storage.graphon.sh` (or set
 *     `GRAPHON_ENDPOINT` directly). Region is the fixed signing region
 *     `us-east-1`; path-style addressing.
 *   - DISTINCTION: B2_QUINTET (code name) vs B2_QUINTA (env var prefix)
 *   - This is the most common gotcha — never confuse the code name with the
 *     environment variable prefix. The code uses the tier name; callers use
 *     the env var prefix when looking up secrets.
 * ========================================================================== */

import { BucketConfig, BucketTier } from "./b2-types.ts";

/* -------------------------------------------------------------------------
 * Helper: ensure B2 endpoints use the S3-compatible API endpoint format.
 * https://api.backblazeb2.com is Native B2 JSON, while AWS SDK requires
 * https://s3.<region>.backblazeb2.com.
 * ------------------------------------------------------------------------- */
function resolveS3Endpoint(
  endpoint?: string,
  region: string = "us-west-004",
): string {
  if (!endpoint || endpoint.includes("api.backblazeb2.com")) {
    return `https://s3.${region}.backblazeb2.com`;
  }
  return endpoint;
}

/* -------------------------------------------------------------------------
 * Graphon helpers.
 *
 * Graphon Storage speaks S3 with one credential: `GRAPHON_API_KEY` in the
 * form `gak_<accessKeyId>.<signature>`. The SigV4 access key ID is the
 * segment between `gak_` and the first `.`; the whole key is the secret.
 * The S3 endpoint is workspace-scoped.
 * ------------------------------------------------------------------------- */

function resolveGraphonKeyId(apiKey?: string): string {
  if (!apiKey) return "";
  const match = /^gak_([A-Za-z0-9]+)\./.exec(apiKey.trim());
  return match ? match[1] : "";
}

function resolveGraphonEndpoint(
  endpoint?: string,
  workspaceId?: string,
): string {
  if (endpoint) {
    return endpoint.replace(/\/+$/, "");
  }
  if (workspaceId) {
    return `https://${workspaceId}.storage.graphon.sh`;
  }
  return "";
}

const bucketConfigs: Record<BucketTier, BucketConfig> = {
  B2: {
    tier: "B2" as const,
    keyId: Deno.env.get("B2_KEY_ID")!,
    appKey: Deno.env.get("B2_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_ENDPOINT"),
      Deno.env.get("B2_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_BUCKET_NAME")!,
    // Require all three: a tier with keyId+bucket but no appKey presigns
    // SignatureDoesNotMatch at fetch time. Marking it unconfigured forces
    // the pool/router to skip it instead of serving broken URLs.
    isConfigured: !!Deno.env.get("B2_KEY_ID") &&
      !!Deno.env.get("B2_APP_KEY") &&
      !!Deno.env.get("B2_BUCKET_NAME"),
  },
  B2_SECONDARY: {
    tier: "B2_SECONDARY" as const,
    keyId: Deno.env.get("B2_SECONDARY_KEY_ID")!,
    appKey: Deno.env.get("B2_SECONDARY_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_SECONDARY_ENDPOINT"),
      Deno.env.get("B2_SECONDARY_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_SECONDARY_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_SECONDARY_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_SECONDARY_KEY_ID") &&
      !!Deno.env.get("B2_SECONDARY_APP_KEY") &&
      !!Deno.env.get("B2_SECONDARY_BUCKET_NAME"),
  },
  B2_TERTIARY: {
    tier: "B2_TERTIARY" as const,
    keyId: Deno.env.get("B2_TERTIARY_KEY_ID")!,
    appKey: Deno.env.get("B2_TERTIARY_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_TERTIARY_ENDPOINT"),
      Deno.env.get("B2_TERTIARY_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_TERTIARY_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_TERTIARY_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_TERTIARY_KEY_ID") &&
      !!Deno.env.get("B2_TERTIARY_APP_KEY") &&
      !!Deno.env.get("B2_TERTIARY_BUCKET_NAME"),
  },
  B2_QUARTET: {
    tier: "B2_QUARTET" as const,
    keyId: Deno.env.get("B2_QUARTET_KEY_ID")!,
    appKey: Deno.env.get("B2_QUARTET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_QUARTET_ENDPOINT"),
      Deno.env.get("B2_QUARTET_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_QUARTET_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_QUARTET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_QUARTET_KEY_ID") &&
      !!Deno.env.get("B2_QUARTET_APP_KEY") &&
      !!Deno.env.get("B2_QUARTET_BUCKET_NAME"),
  },
  B2_QUINTET: {
    tier: "B2_QUINTET" as const,
    keyId: Deno.env.get("B2_QUINTA_KEY_ID")!,
    appKey: Deno.env.get("B2_QUINTA_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_QUINTA_ENDPOINT"),
      Deno.env.get("B2_QUINTA_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_QUINTA_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_QUINTA_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_QUINTA_KEY_ID") &&
      !!Deno.env.get("B2_QUINTA_APP_KEY") &&
      !!Deno.env.get("B2_QUINTA_BUCKET_NAME"),
  },
  B2_SEXTET: {
    tier: "B2_SEXTET" as const,
    keyId: Deno.env.get("B2_SEXTET_KEY_ID")!,
    appKey: Deno.env.get("B2_SEXTET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_SEXTET_ENDPOINT"),
      Deno.env.get("B2_SEXTET_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_SEXTET_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_SEXTET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_SEXTET_KEY_ID") &&
      !!Deno.env.get("B2_SEXTET_APP_KEY") &&
      !!Deno.env.get("B2_SEXTET_BUCKET_NAME"),
  },
  B2_SEPTET: {
    tier: "B2_SEPTET" as const,
    keyId: Deno.env.get("B2_SEPTET_KEY_ID")!,
    appKey: Deno.env.get("B2_SEPTET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_SEPTET_ENDPOINT"),
      Deno.env.get("B2_SEPTET_REGION") || "us-east-005",
    ),
    region: Deno.env.get("B2_SEPTET_REGION") || "us-east-005",
    bucketName: Deno.env.get("B2_SEPTET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_SEPTET_KEY_ID") &&
      !!Deno.env.get("B2_SEPTET_APP_KEY") &&
      !!Deno.env.get("B2_SEPTET_BUCKET_NAME"),
  },
  B2_OCTET: {
    tier: "B2_OCTET" as const,
    keyId: Deno.env.get("B2_OCTET_KEY_ID")!,
    appKey: Deno.env.get("B2_OCTET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_OCTET_ENDPOINT"),
      Deno.env.get("B2_OCTET_REGION") || "us-east-005",
    ),
    region: Deno.env.get("B2_OCTET_REGION") || "us-east-005",
    bucketName: Deno.env.get("B2_OCTET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_OCTET_KEY_ID") &&
      !!Deno.env.get("B2_OCTET_APP_KEY") &&
      !!Deno.env.get("B2_OCTET_BUCKET_NAME"),
  },
  B2_NONET: {
    tier: "B2_NONET" as const,
    keyId: Deno.env.get("B2_NONET_KEY_ID")!,
    appKey: Deno.env.get("B2_NONET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_NONET_ENDPOINT"),
      Deno.env.get("B2_NONET_REGION") || "us-east-005",
    ),
    region: Deno.env.get("B2_NONET_REGION") || "us-east-005",
    bucketName: Deno.env.get("B2_NONET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_NONET_KEY_ID") &&
      !!Deno.env.get("B2_NONET_APP_KEY") &&
      !!Deno.env.get("B2_NONET_BUCKET_NAME"),
  },
  B2_DECTET: {
    tier: "B2_DECTET" as const,
    keyId: Deno.env.get("B2_DECTET_KEY_ID")!,
    appKey: Deno.env.get("B2_DECTET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_DECTET_ENDPOINT"),
      Deno.env.get("B2_DECTET_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_DECTET_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_DECTET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_DECTET_KEY_ID") &&
      !!Deno.env.get("B2_DECTET_APP_KEY") &&
      !!Deno.env.get("B2_DECTET_BUCKET_NAME"),
  },
  B2_UNDECET: {
    tier: "B2_UNDECET" as const,
    keyId: Deno.env.get("B2_UNDECET_KEY_ID")!,
    appKey: Deno.env.get("B2_UNDECET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_UNDECET_ENDPOINT"),
      Deno.env.get("B2_UNDECET_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_UNDECET_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_UNDECET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_UNDECET_KEY_ID") &&
      !!Deno.env.get("B2_UNDECET_APP_KEY") &&
      !!Deno.env.get("B2_UNDECET_BUCKET_NAME"),
  },
  B2_DUODECET: {
    tier: "B2_DUODECET" as const,
    keyId: Deno.env.get("B2_DUODECET_KEY_ID")!,
    appKey: Deno.env.get("B2_DUODECET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_DUODECET_ENDPOINT"),
      Deno.env.get("B2_DUODECET_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_DUODECET_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_DUODECET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_DUODECET_KEY_ID") &&
      !!Deno.env.get("B2_DUODECET_APP_KEY") &&
      !!Deno.env.get("B2_DUODECET_BUCKET_NAME"),
  },
  B2_TREDECET: {
    tier: "B2_TREDECET" as const,
    keyId: Deno.env.get("B2_TREDECET_KEY_ID")!,
    appKey: Deno.env.get("B2_TREDECET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_TREDECET_ENDPOINT"),
      Deno.env.get("B2_TREDECET_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_TREDECET_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_TREDECET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_TREDECET_KEY_ID") &&
      !!Deno.env.get("B2_TREDECET_APP_KEY") &&
      !!Deno.env.get("B2_TREDECET_BUCKET_NAME"),
  },
  B2_QUATTUORDECET: {
    tier: "B2_QUATTUORDECET" as const,
    keyId: Deno.env.get("B2_QUATTUORDECET_KEY_ID")!,
    appKey: Deno.env.get("B2_QUATTUORDECET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_QUATTUORDECET_ENDPOINT"),
      Deno.env.get("B2_QUATTUORDECET_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_QUATTUORDECET_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_QUATTUORDECET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_QUATTUORDECET_KEY_ID") &&
      !!Deno.env.get("B2_QUATTUORDECET_APP_KEY") &&
      !!Deno.env.get("B2_QUATTUORDECET_BUCKET_NAME"),
  },
  B2_QUINDECET: {
    tier: "B2_QUINDECET" as const,
    keyId: Deno.env.get("B2_QUINDECET_KEY_ID")!,
    appKey: Deno.env.get("B2_QUINDECET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_QUINDECET_ENDPOINT"),
      Deno.env.get("B2_QUINDECET_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_QUINDECET_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_QUINDECET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_QUINDECET_KEY_ID") &&
      !!Deno.env.get("B2_QUINDECET_APP_KEY") &&
      !!Deno.env.get("B2_QUINDECET_BUCKET_NAME"),
  },
  B2_SEXDECET: {
    tier: "B2_SEXDECET" as const,
    keyId: Deno.env.get("B2_SEXDECET_KEY_ID")!,
    appKey: Deno.env.get("B2_SEXDECET_APP_KEY")!,
    endpoint: resolveS3Endpoint(
      Deno.env.get("B2_SEXDECET_ENDPOINT"),
      Deno.env.get("B2_SEXDECET_REGION") || "us-west-004",
    ),
    region: Deno.env.get("B2_SEXDECET_REGION") || "us-west-004",
    bucketName: Deno.env.get("B2_SEXDECET_BUCKET_NAME")!,
    isConfigured: !!Deno.env.get("B2_SEXDECET_KEY_ID") &&
      !!Deno.env.get("B2_SEXDECET_APP_KEY") &&
      !!Deno.env.get("B2_SEXDECET_BUCKET_NAME"),
  },
  GRAPHON: {
    tier: "GRAPHON" as const,
    keyId: resolveGraphonKeyId(Deno.env.get("GRAPHON_API_KEY")),
    appKey: Deno.env.get("GRAPHON_API_KEY") || "",
    endpoint: resolveGraphonEndpoint(
      Deno.env.get("GRAPHON_ENDPOINT"),
      Deno.env.get("GRAPHON_WORKSPACE_ID"),
    ),
    region: Deno.env.get("GRAPHON_REGION") || "us-east-1",
    bucketName: Deno.env.get("GRAPHON_BUCKET_NAME")!,
    // A Graphon key is one string: `gak_<accessKeyId>.<secret>`. Require the
    // parsed access key id (a malformed key yields "") so an invalid key
    // marks the tier unconfigured instead of presigning broken URLs.
    isConfigured: !!resolveGraphonKeyId(Deno.env.get("GRAPHON_API_KEY")) &&
      !!Deno.env.get("GRAPHON_BUCKET_NAME") &&
      !!resolveGraphonEndpoint(
        Deno.env.get("GRAPHON_ENDPOINT"),
        Deno.env.get("GRAPHON_WORKSPACE_ID"),
      ),
  },
};

/* -------------------------------------------------------------------------
 * Frozen config object — no mutations allowed after module load.
 * Using Object.freeze prevents runtime config drift, the #1 cause of
 * production bugs when env vars are accidentally deleted or changed.
 * ------------------------------------------------------------------------- */

export const BUCKET_CONFIGS = Object.freeze(bucketConfigs);

/* -------------------------------------------------------------------------
 * Human-readable tier labels for logging and error messages.
 * Kept in sync with BUCKET_Tiers above.
 * ------------------------------------------------------------------------- */

export const BUCKET_Tiers = [
  "B2",
  "B2_SECONDARY",
  "B2_TERTIARY",
  "B2_QUARTET",
  "B2_QUINTET",
  "B2_SEXTET",
  "B2_SEPTET",
  "B2_OCTET",
  "B2_NONET",
  "B2_DECTET",
  "B2_UNDECET",
  "B2_DUODECET",
  "B2_TREDECET",
  "B2_QUATTUORDECET",
  "B2_QUINDECET",
  "B2_SEXDECET",
  "GRAPHON",
] as const;

/* -------------------------------------------------------------------------
 * Type-safe tier check — ensures only valid tier names are used.
 * Usage: if (!isBucketTier(tier)) throw new Error("Invalid tier");
 * ------------------------------------------------------------------------- */

export const isBucketTier = (
  value: string,
): value is BucketTier => BUCKET_Tiers.includes(value as BucketTier);

/* -------------------------------------------------------------------------
 * Config readiness check — fast boolean check for CI/CD and runtime guards.
 * Usage: if (!isTierConfigured("B2_QUINTET")) skipQuintaOperations();
 * ------------------------------------------------------------------------- */

export const isTierConfigured = (
  tier: BucketTier,
): boolean => BUCKET_CONFIGS[tier]?.isConfigured ?? false;

/* -------------------------------------------------------------------------
 * List configured tiers in pool-priority order. Used for diagnostics and
 * for the selectBucket() no-tier-configured error below so operators see
 * exactly which B2_* secrets are missing instead of a bare "B2 not
 * configured" message.
 * ------------------------------------------------------------------------- */

export const getConfiguredTiers = (): BucketTier[] =>
  BUCKET_Tiers.filter((tier) => BUCKET_CONFIGS[tier]?.isConfigured);

/* -------------------------------------------------------------------------
 * Safe config retrieval — throws descriptive error if tier not configured.
 * Prefer over direct BUCKET_CONFIGS[tier] access which would give obscure
 * undefined errors at 3am production debugging time.
 * ------------------------------------------------------------------------- */

export const getConfig = (
  tier: BucketTier,
): BucketConfig => {
  const config = BUCKET_CONFIGS[tier];
  if (!config) {
    const validTiers = BUCKET_Tiers.join(", ");
    throw new Error(
      `Invalid bucket tier: "${tier}". Valid tiers: ${validTiers}`,
    );
  }
  if (!config.isConfigured) {
    if (tier === "GRAPHON") {
      throw new Error(
        `Bucket tier "GRAPHON" is not configured — set GRAPHON_API_KEY ` +
          `(gak_<accessKeyId>.<secret>), GRAPHON_BUCKET_NAME, and either ` +
          `GRAPHON_WORKSPACE_ID or GRAPHON_ENDPOINT.`,
      );
    }
    throw new Error(
      `Bucket tier "${tier}" is not configured — missing B2_* environment variables. ` +
        `Set the following in Supabase secrets or .env.local:\n` +
        `  keyId: ${
          tier === "B2_QUINTET" ? "B2_QUINTA_KEY_ID" : `${tier}_KEY_ID`
        }\n` +
        `  appKey: ${
          tier === "B2_QUINTET" ? "B2_QUINTA_APP_KEY" : `${tier}_APP_KEY`
        }\n` +
        `  endpoint: ${
          tier === "B2_QUINTET" ? "B2_QUINTA_ENDPOINT" : `${tier}_ENDPOINT`
        }\n` +
        `  bucketName: ${
          tier === "B2_QUINTET"
            ? "B2_QUINTA_BUCKET_NAME"
            : `${tier}_BUCKET_NAME`
        }\n`,
    );
  }
  return config;
};
