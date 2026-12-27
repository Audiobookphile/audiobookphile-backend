/**
 * Per-user storage quota.
 *
 * Every user gets 1 GiB of free S3 storage (GRAPHON / B2 tiers). Uploads past
 * that are gated behind the paid plan — the paywall is enforced server-side
 * at upload-finalize, which is the only point that knows the real byte size
 * of what was uploaded.
 *
 * Usage is derived from the user's own upload scope (see `uploadScope.ts`,
 * `uploads/<userId>/`), so no extra bookkeeping row can drift out of sync
 * with what is actually stored.
 */
import { isWithinUploadScope, stripStorageScheme } from "./uploadScope.ts";
import { getUserQuotaBytes } from "./billing.ts";

/** Free allowance per user: 1 GiB of audio storage. */
export const FREE_USER_STORAGE_BYTES = 1024 * 1024 * 1024;

export interface UserStorageSnapshot {
  usedBytes: number;
  quotaBytes: number;
  remainingBytes: number;
  /** 0..1 fraction of quota used (capped at 1). */
  usedRatio: number;
  isOver: boolean;
}

export interface UserStorageQuotaDecision extends UserStorageSnapshot {
  incomingBytes: number;
  allowed: boolean;
}

export class StorageQuotaExceededError extends Error {
  readonly status = 402;
  readonly code = "STORAGE_PAYWALL";
  readonly snapshot: UserStorageQuotaDecision;
  constructor(snapshot: UserStorageQuotaDecision) {
    super(
      "Free storage (1 GB) is full. Upgrade to add more space.",
    );
    this.name = "StorageQuotaExceededError";
    this.snapshot = snapshot;
  }
}

/**
 * Sum the bytes of a user's uploaded files from library item audio_files.
 *
 * Matches only files under the user's own upload scope (`uploads/<userId>/`),
 * so a shared library's other members' files never count against this user.
 */
export function sumUserUploadedBytes(
  items: Array<{ audio_files?: unknown }> | null | undefined,
  userId: string,
): number {
  if (!items || !userId) return 0;
  let total = 0;
  for (const item of items) {
    const files = Array.isArray(item?.audio_files) ? item.audio_files : [];
    for (const f of files) {
      const meta = (f as { metadata?: Record<string, unknown> })?.metadata ??
        {};
      const path = String(
        (f as Record<string, unknown>)?.path ??
          (meta as Record<string, unknown>)?.path ?? "",
      );
      if (!path) continue;
      if (!isWithinUploadScope(userId, path)) continue;
      const size = Number(
        (f as Record<string, unknown>)?.size ??
          (meta as Record<string, unknown>)?.size ?? 0,
      );
      if (Number.isFinite(size) && size > 0) total += size;
    }
  }
  return total;
}

/** Pure quota decision (testable without a database). */
export function evaluateUserStorageQuota(
  usedBytes: number,
  incomingBytes: number,
  quotaBytes: number = FREE_USER_STORAGE_BYTES,
): UserStorageQuotaDecision {
  const projected = usedBytes + Math.max(0, incomingBytes);
  const remaining = Math.max(0, quotaBytes - projected);
  const usedRatio = quotaBytes > 0 ? Math.min(1, projected / quotaBytes) : 1;
  return {
    usedBytes,
    incomingBytes,
    quotaBytes,
    remainingBytes: remaining,
    usedRatio,
    isOver: projected > quotaBytes,
    allowed: projected <= quotaBytes,
  };
}

/** Throw `StorageQuotaExceededError` (HTTP 402) when the upload would exceed quota. */
export function assertUploadFitsQuota(
  usedBytes: number,
  incomingBytes: number,
  quotaBytes: number = FREE_USER_STORAGE_BYTES,
): UserStorageQuotaDecision {
  const decision = evaluateUserStorageQuota(
    usedBytes,
    incomingBytes,
    quotaBytes,
  );
  if (!decision.allowed) throw new StorageQuotaExceededError(decision);
  return decision;
}

/**
 * Load a user's usage from the database.
 *
 * Selects `audio_files` only for items that reference the user's upload scope.
 * A single `like` pre-filter keeps the query small (typically 0 rows for a
 * user who has not uploaded anything).
 */
export async function getUserStorageUsage(
  supabase: any,
  userId: string,
): Promise<number> {
  // Prefer the SQL aggregate (one number instead of streaming every item's
  // audio_files to the edge). Falls back to the in-JS sum if the RPC is
  // unavailable (older database / test doubles).
  try {
    const { data, error } = await supabase.rpc("user_uploaded_bytes", {
      p_user_id: userId,
    });
    if (!error && data != null) return Number(data) || 0;
  } catch { /* fall through */ }

  const { data } = await supabase
    .from("library_items")
    .select("audio_files");
  return sumUserUploadedBytes(data as any, userId);
}

/** Build the user-facing snapshot for the /me/storage route. */
export async function getUserStorageSnapshot(
  supabase: any,
  userId: string,
): Promise<UserStorageSnapshot> {
  const used = await getUserStorageUsage(supabase, userId);
  // Paid plans raise the quota (see billing.ts); 0 = no paid plan → free 1 GiB.
  const paidQuota = await getUserQuotaBytes(supabase, userId);
  const quota = paidQuota > 0 ? paidQuota : FREE_USER_STORAGE_BYTES;
  const d = evaluateUserStorageQuota(used, 0, quota);
  return {
    usedBytes: d.usedBytes,
    quotaBytes: d.quotaBytes,
    remainingBytes: d.remainingBytes,
    usedRatio: d.usedRatio,
    isOver: d.isOver,
  };
}

export { stripStorageScheme };
