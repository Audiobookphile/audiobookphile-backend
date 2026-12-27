#!/usr/bin/env -S deno run --allow-all --env-file=.env --config=scripts/deno.json
/* ============================================================================
 * CLOUD -> B2 AUDIOBOOK SYNC
 *
 * Walks a source tree of audiobook folders (e.g. a mounted cloud drive) and
 * makes every book available from Backblaze B2:
 *
 *   - folders that match an existing library item get their audio uploaded
 *     to B2 and the item's audio_files paths rewritten to b2-*:// (resumable:
 *     objects already present with the same size are not re-uploaded)
 *   - folders with no library item are registered as new items in the Books
 *     library (title/author parsed from the folder name, cover uploaded to
 *     the covers bucket) and uploaded the same way
 *
 * Usage:
 *   deno run --allow-all --env-file=.env --config=scripts/deno.json \
 *     scripts/sync_cloud_to_b2.ts "<source root>" [--apply] [--no-create]
 *     [--tier B2_QUINTET] [--limit N]
 *
 * Dry-run by default — prints every upload it would perform. Pass --apply to
 * write objects and database rows.
 * ========================================================================== */

import { createClient } from "@supabase/supabase-js";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { parseFile } from "music-metadata";
import {
  BUCKET_Tiers,
  getConfig,
  isTierConfigured,
} from "../supabase/functions/_shared/b2-config.ts";
import { BucketTier } from "../supabase/functions/_shared/b2-types.ts";
import { tierToPrefix } from "../supabase/functions/_shared/storage-router.ts";
import { matchFolder } from "../supabase/functions/_shared/bookFolderMatcher.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ||
  Deno.env.get("NEXT_PUBLIC_SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  Deno.env.get("SUPABASE_SERVICE_KEY") || "";
if (!SUPABASE_URL || !SERVICE_KEY) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
}
const db = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false },
});

const args = Deno.args;
const APPLY = args.includes("--apply");
const NO_CREATE = args.includes("--no-create");
const tierIdx = args.indexOf("--tier");
const rawTier =
  (tierIdx !== -1
    ? args[tierIdx + 1]
    : (Deno.env.get("ACTIVE_B2_TIER") || "B2")).toUpperCase();
const B2_TIER: BucketTier =
  (BUCKET_Tiers as readonly string[]).includes(rawTier)
    ? (rawTier as BucketTier)
    : "B2";
const limitIdx = args.indexOf("--limit");
const LIMIT = limitIdx !== -1 ? Number(args[limitIdx + 1]) : Infinity;

const positional = args.filter((a, i) => {
  if (a.startsWith("-")) return false;
  const prev = args[i - 1];
  return !(prev && ["--tier", "--limit"].includes(prev));
});
const SOURCE_ROOT = positional[0];
if (!SOURCE_ROOT) {
  console.error(
    "Usage: sync_cloud_to_b2.ts <source root> [--apply] [--no-create]",
  );
  Deno.exit(1);
}

if (!isTierConfigured(B2_TIER)) {
  console.error(`B2 tier ${B2_TIER} is not configured in the environment`);
  Deno.exit(1);
}

// ── Tier pool ───────────────────────────────────────────────────────────────
// A B2 application key can carry a storage cap. When a bucket is full B2
// answers "storage cap exceeded" and the upload cannot succeed there — so
// the writer rotates to the next configured tier instead of failing the
// whole sync. Every tier's prefix (b2-quinta://, b2-sextet:// ...) is
// understood by the storage router, so tracks from one book may live on
// different tiers without the client noticing.

const tiersIdx = args.indexOf("--tiers");
const requestedTiers = tiersIdx !== -1
  ? args[tiersIdx + 1].split(",").map((t) => t.trim().toUpperCase())
  : [...new Set([B2_TIER, ...BUCKET_Tiers])];

interface TierRuntime {
  tier: BucketTier;
  bucket: string;
  prefix: string;
  client: S3Client;
  exhausted: boolean;
}

const allTiers: TierRuntime[] = [];
for (const tier of requestedTiers) {
  if (!(BUCKET_Tiers as readonly string[]).includes(tier)) continue;
  if (!isTierConfigured(tier as BucketTier)) continue;
  const cfg = getConfig(tier as BucketTier);
  allTiers.push({
    tier: tier as BucketTier,
    bucket: cfg.bucketName,
    prefix: tierToPrefix(tier as BucketTier),
    client: new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      credentials: { accessKeyId: cfg.keyId, secretAccessKey: cfg.appKey },
      forcePathStyle: true,
      // @ts-ignore runtime option not in pinned SDK types
      requestChecksumCalculation: "WHEN_REQUIRED",
      // @ts-ignore runtime option not in pinned SDK types
      responseChecksumValidation: "WHEN_REQUIRED",
    }),
    exhausted: false,
  });
}
if (allTiers.length === 0) {
  console.error("No configured B2 tiers available");
  Deno.exit(1);
}

let currentTierIdx = 0;
const tierOf = () => allTiers[currentTierIdx];

function isCapExceeded(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /cap exceeded|storage cap|file count cap|too many files/i.test(msg);
}

/** Advance past an exhausted tier; returns false when every tier is full. */
function rotateTier(): boolean {
  allTiers[currentTierIdx].exhausted = true;
  console.warn(`  ! tier ${tierOf().tier} is full — rotating`);
  for (let i = 0; i < allTiers.length; i++) {
    if (!allTiers[i].exhausted) {
      currentTierIdx = i;
      console.log(`  -> now writing to ${tierOf().tier} (${tierOf().bucket})`);
      return true;
    }
  }
  return false;
}

const AUDIO_EXT = [
  ".mp3",
  ".m4b",
  ".m4a",
  ".ogg",
  ".flac",
  ".wav",
  ".aac",
  ".opus",
];
const COVER_EXT = [".jpg", ".jpeg", ".png", ".webp"];
const CONCURRENCY = Math.max(
  1,
  Number(Deno.env.get("SYNC_CONCURRENCY") ?? "4"),
);

const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

async function b2HeadSize(
  key: string,
  preferred?: TierRuntime,
): Promise<{ size: number; tier: TierRuntime } | null> {
  // Fast path: the item's recorded storage path already names the tier this
  // object lives on. Probing that tier first costs ONE Class-B transaction
  // instead of fanning out to all 17 tiers (which is how a sync burned
  // through the daily Backblaze caps).
  if (preferred && !preferred.exhausted) {
    try {
      const out = await preferred.client.send(
        new HeadObjectCommand({ Bucket: preferred.bucket, Key: key }),
      );
      return { size: Number(out.ContentLength ?? 0), tier: preferred };
    } catch { /* fall through to the full probe */ }
  }
  // Probe every tier CONCURRENTLY and take the first hit. Sequentially this
  // cost one round-trip per tier (up to 17) on every resume check, which
  // dominated the sync wall-clock; parallel probing costs one round-trip.
  const active = allTiers.filter((t) => !t.exhausted);
  const probes = active.map(async (t) => {
    try {
      const out = await t.client.send(
        new HeadObjectCommand({ Bucket: t.bucket, Key: key }),
      );
      return { size: Number(out.ContentLength ?? 0), tier: t };
    } catch {
      return null;
    }
  });
  const results = await Promise.all(probes);
  return results.find(
    (r): r is { size: number; tier: TierRuntime } => r !== null,
  ) ?? null;
}

interface AudioFile {
  path: string;
  name: string;
  size: number;
}

async function hasDirectAudio(dir: string): Promise<boolean> {
  try {
    for await (const e of Deno.readDir(dir)) {
      if (
        e.isFile && !e.name.startsWith(".") &&
        AUDIO_EXT.some((x) => e.name.toLowerCase().endsWith(x))
      ) {
        return true;
      }
    }
  } catch { /* unreadable */ }
  return false;
}

async function hasAudioAnywhere(dir: string): Promise<boolean> {
  if (await hasDirectAudio(dir)) return true;
  try {
    for await (const e of Deno.readDir(dir)) {
      if (e.isDirectory && !e.name.startsWith(".")) {
        if (await hasAudioAnywhere(`${dir}/${e.name}`)) return true;
      }
    }
  } catch { /* unreadable */ }
  return false;
}

async function discoverBookDirs(
  root: string,
): Promise<Array<{ dir: string; name: string }>> {
  const out: Array<{ dir: string; name: string }> = [];
  async function scan(dir: string, name: string): Promise<void> {
    if (!(await hasAudioAnywhere(dir))) return;
    if (await hasDirectAudio(dir)) {
      out.push({ dir, name });
      return;
    }
    const audioChildren: string[] = [];
    try {
      for await (const e of Deno.readDir(dir)) {
        if (e.isDirectory && !e.name.startsWith(".")) {
          if (await hasAudioAnywhere(`${dir}/${e.name}`)) {
            audioChildren.push(e.name);
          }
        }
      }
    } catch {
      return;
    }
    if (audioChildren.length > 0) {
      // Wrapper folder whose children are disc/part subfolders: treat whole
      // folder as one book. Otherwise each child is its own book.
      const allDisc = audioChildren.every((n) =>
        /^(disc|disk|cd|part|vol|chapter|book)\s*\d+/i.test(n.trim())
      );
      if (allDisc) {
        out.push({ dir, name });
        return;
      }
    }
    for (const child of audioChildren) await scan(`${dir}/${child}`, child);
  }
  for await (const e of Deno.readDir(root)) {
    if (!e.isDirectory || e.name.startsWith(".")) continue;
    await scan(`${root}/${e.name}`, e.name);
  }
  return out;
}

function safeTrackName(name: string): string {
  return name.replace(/~/g, "-").replace(/[^A-Za-z0-9 ._\-]/g, "_");
}

/** True when an item already holds exactly the given set of track filenames. */
function hasExactTrackSet(
  item: { audio_files: unknown },
  names: Set<string>,
): boolean {
  const af = Array.isArray(item.audio_files)
    ? item.audio_files as AfEntry[]
    : [];
  const have = new Set(
    af.map((e) => String(e?.metadata?.filename ?? "")).filter(Boolean),
  );
  if (have.size !== names.size) return false;
  for (const n of names) if (!have.has(n)) return false;
  return true;
}

async function walkAudio(dir: string): Promise<AudioFile[]> {
  const out: AudioFile[] = [];
  const seen = new Set<string>();
  async function rec(d: string) {
    try {
      for await (const e of Deno.readDir(d)) {
        const p = `${d}/${e.name}`;
        if (e.isDirectory && !e.name.startsWith(".")) {
          await rec(p);
        } else if (e.isFile && !e.name.startsWith("._")) {
          if (!AUDIO_EXT.some((x) => e.name.toLowerCase().endsWith(x))) {
            continue;
          }
          const normalized = normName(e.name.replace(/\.[^.]+$/, ""));
          if (seen.has(normalized)) continue;
          seen.add(normalized);
          let size = 0;
          try {
            size = (await Deno.stat(p)).size;
          } catch {
            continue;
          }
          out.push({ path: p, name: e.name, size });
        }
      }
    } catch { /* unreadable */ }
  }
  await rec(dir);
  out.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, {
      numeric: true,
      sensitivity: "base",
    })
  );
  return out;
}

async function findCover(
  dir: string,
): Promise<{ path: string; name: string } | null> {
  const candidates: string[] = [];
  try {
    for await (const e of Deno.readDir(dir)) {
      if (!e.isFile || e.name.startsWith(".")) continue;
      if (!COVER_EXT.some((x) => e.name.toLowerCase().endsWith(x))) continue;
      candidates.push(e.name);
    }
  } catch { /* */ }
  if (candidates.length === 0) return null;
  const preferred = candidates.find((n) => /^(cover|folder|front)/i.test(n)) ??
    candidates[0];
  return { path: `${dir}/${preferred}`, name: preferred };
}

function cleanName(name: string): string {
  return name
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/^\d+\s*[-–.]\s*/, "")
    .replace(/^Culture\s*\d+\s*[-–]\s*/i, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Best-effort author/title split from a folder name. Never throws. */
function parseFolderName(name: string): { title: string; author: string } {
  const raw = name.replace(/\s+/g, " ").trim();
  // "Author - Title" / "Author – Title" / "Author — Title"
  const m = raw.match(/^(.{2,60}?)\s+[-–—]\s+(.{2,})$/);
  if (m) {
    const left = cleanName(m[1]);
    const right = cleanName(m[2]);
    const leftWords = left.split(" ").filter(Boolean);
    const looksLikeAuthor = leftWords.length >= 1 && leftWords.length <= 4 &&
      leftWords.every((w) => /^[A-ZА-ЯЁІЇЄҐ]/.test(w) || w.length <= 1);
    if (looksLikeAuthor && right.length > 2) {
      return { title: right, author: left };
    }
  }
  // "Title (Author)" — parenthesised trailing author
  const paren = raw.match(/^(.+?)\s*\(([^)]{2,60})\)\s*$/);
  if (paren && paren[1].trim().split(/\s+/).length >= 2) {
    return { title: cleanName(paren[1]), author: cleanName(paren[2]) };
  }
  return { title: cleanName(raw) || raw, author: "" };
}

function contentTypeFor(ext: string): string {
  switch (ext) {
    case "ogg":
      return "audio/ogg";
    case "m4b":
    case "m4a":
    case "mp4":
      return "audio/mp4";
    case "flac":
      return "audio/flac";
    case "wav":
      return "audio/wav";
    case "opus":
      return "audio/opus";
    case "aac":
      return "audio/aac";
    default:
      return "audio/mpeg";
  }
}

function codecFor(ct: string): string {
  if (ct.includes("mp4")) return "aac";
  if (ct.includes("ogg")) return "vorbis";
  if (ct.includes("flac")) return "flac";
  if (ct.includes("wav")) return "pcm";
  if (ct.includes("opus")) return "opus";
  return "mp3";
}

interface AfEntry {
  ino?: string;
  index?: number;
  codec?: string;
  duration?: number;
  mimeType?: string;
  addedAt?: number;
  updatedAt?: number;
  metadata: {
    filename?: string;
    relPath?: string;
    path?: string;
    size?: number;
    duration?: number;
    ext?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

// S3 gateways (Graphon in particular) reject a single PutObject above a few
// hundred MB with an HTML error page (which surfaces as an XML parse error).
// Anything above this threshold goes through a multipart upload in 8 MB parts,
// streamed from disk so a 2 GB m4b never has to fit in memory.
const MULTIPART_THRESHOLD = 90 * 1024 * 1024;
const MULTIPART_PART_SIZE = 8 * 1024 * 1024;

async function uploadMultipart(
  t: TierRuntime,
  localPath: string,
  key: string,
  contentType: string,
  size: number,
): Promise<void> {
  const created = await t.client.send(
    new CreateMultipartUploadCommand({
      Bucket: t.bucket,
      Key: key,
      ContentType: contentType,
    }),
  );
  const uploadId = created.UploadId;
  if (!uploadId) throw new Error("CreateMultipartUpload returned no UploadId");
  const parts: Array<{ ETag?: string; PartNumber: number }> = [];
  const file = await Deno.open(localPath, { read: true });
  try {
    let partNumber = 1;
    let remaining = size;
    while (remaining > 0) {
      const want = Math.min(MULTIPART_PART_SIZE, remaining);
      const buf = new Uint8Array(want);
      let filled = 0;
      while (filled < want) {
        const n = await file.read(buf.subarray(filled));
        if (n === null) break;
        filled += n;
      }
      const chunk = filled === want ? buf : buf.subarray(0, filled);
      const out = await t.client.send(
        new UploadPartCommand({
          Bucket: t.bucket,
          Key: key,
          UploadId: uploadId,
          PartNumber: partNumber,
          Body: chunk,
          ContentLength: chunk.byteLength,
        }),
      );
      parts.push({ ETag: out.ETag, PartNumber: partNumber });
      partNumber++;
      remaining -= filled;
      if (filled === 0) break;
    }
    await t.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: t.bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: { Parts: parts },
      }),
    );
  } catch (err) {
    try {
      await t.client.send(
        new AbortMultipartUploadCommand({
          Bucket: t.bucket,
          Key: key,
          UploadId: uploadId,
        }),
      );
    } catch { /* best effort */ }
    throw err;
  } finally {
    try {
      file.close();
    } catch { /* already closed */ }
  }
}

async function uploadFile(
  localPath: string,
  key: string,
  size: number,
  contentType: string,
  apply: boolean,
  preferred?: TierRuntime,
): Promise<{ uploaded: boolean; skipped: boolean; tier: TierRuntime }> {
  // Resume: if any tier already holds this object at the right size, reuse it.
  const existing = await b2HeadSize(key, preferred);
  if (existing && existing.size === size) {
    return { uploaded: false, skipped: true, tier: existing.tier };
  }
  if (!apply) return { uploaded: true, skipped: false, tier: tierOf() };

  let attempt = 1;
  let rotations = 0;
  while (attempt <= 4) {
    const t = tierOf();
    try {
      if (size > MULTIPART_THRESHOLD) {
        await uploadMultipart(t, localPath, key, contentType, size);
      } else {
        // The SDK's Deno path needs a concrete body (streams trip its
        // checksum/length handling and fail as non-retryable). Small audio
        // files are bounded in size, so a buffer is the reliable choice here.
        const body = await Deno.readFile(localPath);
        await t.client.send(
          new PutObjectCommand({
            Bucket: t.bucket,
            Key: key,
            Body: body,
            ContentLength: body.byteLength,
            ContentType: contentType,
          }),
        );
      }
      return { uploaded: true, skipped: false, tier: t };
    } catch (err) {
      if (isCapExceeded(err)) {
        rotations++;
        if (rotations > allTiers.length || !rotateTier()) {
          throw new Error(
            "All configured B2 tiers are full (storage cap exceeded)",
          );
        }
        continue; // retry immediately on the next tier
      }
      if (attempt === 4) throw err;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      attempt++;
    }
  }
  return { uploaded: false, skipped: false, tier: tierOf() };
}

async function readDuration(path: string, mime: string): Promise<number> {
  try {
    const parsed = await parseFile(path, { mimeType: mime });
    return Math.round(parsed.format.duration || 0);
  } catch {
    return 0;
  }
}

// ── Main ────────────────────────────────────────────────────────────────────

console.log(`\n=== Cloud -> B2 audiobook sync ===`);
console.log(`Source : ${SOURCE_ROOT}`);
console.log(
  `Tiers  : ${allTiers.map((t) => `${t.tier}(${t.bucket})`).join(", ")}`,
);
console.log(`Mode   : ${APPLY ? "APPLY" : "DRY RUN"}`);
console.log(
  `Create : ${
    NO_CREATE ? "no (existing items only)" : "yes (register new books)"
  }\n`,
);

const { data: libraries } = await db.from("libraries").select(
  "id,name,media_type",
);
const booksLibrary = (libraries ?? []).find((l) => l.media_type === "book");
if (!booksLibrary) {
  console.error("No book library found in the database");
  Deno.exit(1);
}
const LIBRARY_ID = booksLibrary.id;

const { data: allItemsRaw } = await db.from("library_items").select(
  "id, title, path, audio_files, cover_path",
);
const items = (allItemsRaw ?? []).map((it) => ({
  id: it.id as string,
  title: it.title as string,
  path: it.path as string,
  audio_files: Array.isArray(it.audio_files) ? it.audio_files : [],
  cover_path: it.cover_path as string | null,
}));
console.log(
  `Database: ${items.length} library item(s) in "${booksLibrary.name}"`,
);

const folders = await discoverBookDirs(SOURCE_ROOT);
console.log(`Source  : ${folders.length} book folder(s) discovered\n`);

let processed = 0;
let uploadedCount = 0;
let skippedCount = 0;
let createdCount = 0;
let patchedCount = 0;
let failedCount = 0;
let transferredBytes = 0;

for (const folder of folders) {
  if (processed >= LIMIT) break;
  processed++;

  const files = await walkAudio(folder.dir);
  if (files.length === 0) continue;

  const match = matchFolder(folder.name, items);
  let itemId: string | null = null;
  let itemTitle = "";
  let existingItem: typeof items[number] | null = null;

  let resolvedMatch = match.item;
  if (!resolvedMatch) {
    const names = new Set(files.map((f) => safeTrackName(f.name)));
    resolvedMatch = items.find((it) => hasExactTrackSet(it, names)) ?? null;
    if (resolvedMatch) {
      console.log(
        `~ ambiguous folder "${folder.name}" -> exact track set matches "${resolvedMatch.title}"`,
      );
    }
  }

  if (resolvedMatch) {
    existingItem = items.find((it) => it.id === resolvedMatch!.id) ?? null;
    itemId = resolvedMatch.id;
    itemTitle = resolvedMatch.title;
  } else if (!NO_CREATE) {
    const parsed = parseFolderName(folder.name);
    itemId = crypto.randomUUID();
    itemTitle = parsed.title;
  } else {
    console.log(`SKIP (no item, --no-create): "${folder.name}"`);
    continue;
  }

  if (!itemId) continue;

  const existingFiles: AfEntry[] = existingItem?.audio_files
    ? (existingItem.audio_files as AfEntry[])
    : [];
  const firstPath = String(existingFiles[0]?.metadata?.path ?? "");
  // Any scheme the storage router understands counts as a healthy pointer.
  // `b2://` (primary) and `graphon://` were missing from this list, so items
  // stored there looked "unhealthy" and were re-uploaded on every run.
  const isHealthy = /^(b2-|b2:|graphon:|supabase:)/.test(firstPath);

  // A folder that matches an item already holding MORE tracks is a single
  // disc/volume of a multi-disc collection (e.g. "Ulysses Disc 03" -> the
  // 193-track "Ulysses"). Rewriting the item with this folder's 18 tracks
  // would destroy the collection, so leave the item alone.
  if (existingItem && existingFiles.length > files.length) {
    console.log(
      `~ skip "${itemTitle}": item has ${existingFiles.length} tracks, folder "${folder.name}" has ${files.length} (multi-disc collection)`,
    );
    skippedCount++;
    continue;
  }

  if (
    existingItem && isHealthy && existingFiles.length === files.length
  ) {
    console.log(`✓ already synced: "${itemTitle}" (${files.length} tracks)`);
    skippedCount++;
    continue;
  }

  // Which tier each known track lives on (from its stored prefix) — lets the
  // resume check probe that one tier instead of every configured tier.
  const tierBySafeName = new Map<string, TierRuntime>();
  for (const ef of existingFiles) {
    const p = String(ef?.metadata?.path ?? "");
    const scheme = p.split("://")[0] + "://";
    const t = allTiers.find((cand) => cand.prefix === scheme);
    const nm = String(ef?.metadata?.filename ?? "");
    if (t && nm) tierBySafeName.set(nm, t);
  }

  const label = existingItem ? `UPDATE "${itemTitle}"` : `NEW "${itemTitle}"`;
  console.log(`\n${label} — ${files.length} file(s), folder "${folder.name}"`);

  // Upload tracks with bounded concurrency
  const fileResults: Array<{
    file: AudioFile;
    safeName: string;
    b2Key: string;
    duration: number;
    contentType: string;
    codec: string;
    uploaded: boolean;
    skipped: boolean;
    ok: boolean;
  }> = [];

  let cursor = 0;
  const worker = async () => {
    while (cursor < files.length) {
      const idx = cursor++;
      const file = files[idx];
      const safeName = safeTrackName(file.name);
      const b2Key = `${itemId}/${safeName}`;
      const ext = safeName.split(".").pop()!.toLowerCase();
      const ct = contentTypeFor(ext);
      const duration = APPLY ? await readDuration(file.path, ct) : 0;
      try {
        const res = await uploadFile(
          file.path,
          b2Key,
          file.size,
          ct,
          APPLY,
          tierBySafeName.get(safeName),
        );
        if (res.uploaded) {
          uploadedCount++;
          transferredBytes += file.size;
          console.log(
            `  ${APPLY ? "uploaded" : "[dry]"} ${safeName} (${
              (file.size / 1e6).toFixed(1)
            } MB, ${duration}s)`,
          );
        } else {
          skippedCount++;
        }
        fileResults[idx] = {
          file,
          safeName,
          b2Key,
          duration,
          contentType: ct,
          codec: codecFor(ct),
          uploaded: res.uploaded,
          skipped: res.skipped,
          ok: true,
          tier: res.tier,
        };
      } catch (err) {
        failedCount++;
        console.error(
          `  FAIL ${safeName}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        fileResults[idx] = {
          file,
          safeName,
          b2Key,
          duration,
          contentType: ct,
          codec: codecFor(ct),
          uploaded: false,
          skipped: false,
          ok: false,
          tier: tierOf(),
        };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, files.length) }, () => worker()),
  );

  if (!APPLY) continue;
  if (fileResults.some((r) => !r.ok)) {
    console.log(
      `  Skipping DB write for "${itemTitle}" — upload failures present (re-run to resume)`,
    );
    continue;
  }

  // Build audio_files entries, preserving existing metadata where present
  const byName = new Map<string, AfEntry>();
  for (const existing of existingFiles) {
    const name = String(
      existing?.metadata?.filename ?? existing?.metadata?.relPath ?? "",
    );
    if (name) byName.set(name, existing);
  }

  const now = Date.now();
  fileResults.forEach((r, i) => {
    const b2Path = `${r.tier.prefix}${r.b2Key}`;
    const prev = byName.get(r.safeName) ?? byName.get(r.file.name);
    const size = r.file.size;
    const duration = r.duration || Number(prev?.duration ?? 0);
    if (prev) {
      prev.metadata = {
        ...prev.metadata,
        filename: r.safeName,
        relPath: r.safeName,
        path: b2Path,
        size,
        duration,
        ext: "." + r.safeName.split(".").pop()!.toLowerCase(),
        mtimeMs: prev.metadata?.mtimeMs ?? now,
        ctimeMs: prev.metadata?.ctimeMs ?? now,
      };
      prev.duration = duration;
      prev.mimeType = prev.mimeType ?? r.contentType;
      prev.codec = prev.codec ?? r.codec;
      prev.updatedAt = now;
      byName.set(r.safeName, prev);
    } else {
      byName.set(r.safeName, {
        index: i + 1,
        ino: crypto.randomUUID(),
        duration,
        codec: r.codec,
        mimeType: r.contentType,
        addedAt: now,
        updatedAt: now,
        metadata: {
          filename: r.safeName,
          relPath: r.safeName,
          path: b2Path,
          size,
          duration,
          ext: "." + r.safeName.split(".").pop()!.toLowerCase(),
          mtimeMs: now,
          ctimeMs: now,
          birthtimeMs: now,
          mimeType: r.contentType,
        },
      });
    }
  });

  const merged = Array.from(byName.values());
  merged.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  merged.forEach((x, idx) => {
    x.index = idx + 1;
  });

  const totalSize = merged.reduce(
    (s, x) => s + Number(x?.metadata?.size ?? 0),
    0,
  );
  const totalDuration = merged.reduce(
    (d, x) => d + Number(x?.duration ?? x?.metadata?.duration ?? 0),
    0,
  );
  const libraryFiles = merged.map((x) => ({
    ino: x.ino,
    metadata: x.metadata,
    addedAt: x.addedAt,
    updatedAt: x.updatedAt,
  }));

  // Cover: reuse existing cover if the item had one, otherwise upload the
  // folder's art into the public covers bucket.
  let coverPath: string | null = existingItem?.cover_path ?? null;
  if (!coverPath) {
    const cover = await findCover(folder.dir);
    if (cover) {
      try {
        const bytes = await Deno.readFile(cover.path);
        const ext = cover.name.split(".").pop()!.toLowerCase();
        const target = `${itemId}/cover.${ext === "jpeg" ? "jpg" : ext}`;
        const { error } = await db.storage.from("covers").upload(
          target,
          bytes,
          {
            contentType: ext === "png" ? "image/png" : "image/jpeg",
            upsert: true,
          },
        );
        if (!error) coverPath = target;
        else console.warn(`  cover upload failed: ${error.message}`);
      } catch (e) {
        console.warn(
          `  cover read failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  }

  if (existingItem) {
    const { error } = await db.from("library_items").update({
      audio_files: merged,
      library_files: libraryFiles,
      size: totalSize,
      num_tracks: merged.length,
      duration: totalDuration > 0 ? totalDuration : null,
      cover_path: coverPath,
      is_missing: false,
      last_storage_check: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", itemId);
    if (error) {
      console.error(`  DB update FAILED: ${error.message}`);
      failedCount++;
    } else {
      patchedCount++;
      console.log(
        `  patched item ${itemId} (${merged.length} tracks, ${
          Math.round(totalDuration / 60)
        }m)`,
      );
    }
  } else {
    const parsed = parseFolderName(folder.name);
    const mediaId = crypto.randomUUID();
    const { error } = await db.from("library_items").insert({
      id: itemId,
      media_id: mediaId,
      library_id: LIBRARY_ID,
      media_type: "book",
      path: `${LIBRARY_ID}/${folder.name}`,
      rel_path: folder.name,
      title: parsed.title,
      title_ignore_prefix: parsed.title,
      author_names_first_last: parsed.author || null,
      author_names_last_first: parsed.author
        ? parsed.author.split(" ").reverse().join(", ")
        : null,
      audio_files: merged,
      library_files: libraryFiles,
      size: totalSize,
      num_tracks: merged.length,
      duration: totalDuration > 0 ? totalDuration : null,
      cover_path: coverPath,
      is_missing: false,
      is_invalid: false,
      is_file: true,
      last_storage_check: new Date().toISOString(),
    });
    if (error) {
      console.error(`  DB insert FAILED: ${error.message}`);
      failedCount++;
    } else {
      createdCount++;
      console.log(
        `  created item ${itemId} "${parsed.title}" (${merged.length} tracks)`,
      );
    }
  }
}

console.log(`\n========================================`);
console.log(`Folders processed : ${processed}`);
console.log(`Files uploaded    : ${uploadedCount}`);
console.log(`Files already had : ${skippedCount}`);
console.log(`New books created : ${createdCount}`);
console.log(`Existing patched  : ${patchedCount}`);
console.log(`Failures          : ${failedCount}`);
console.log(`Data              : ${(transferredBytes / 1e9).toFixed(2)} GB`);
console.log(`========================================\n`);
