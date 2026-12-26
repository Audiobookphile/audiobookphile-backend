// Unit tests for the GRAPHON storage tier — the free S3-compatible storage that
// sits alongside the Backblaze B2 tiers.
//
// Graphon differs from every B2 tier in three ways that are easy to break:
//   1. ONE secret: the S3 access key id is parsed out of the API key
//      (`gak_<accessKeyId>.<signature>`) and the WHOLE key is the SigV4 secret.
//   2. The endpoint is workspace-scoped: https://<workspaceId>.storage.graphon.sh
//   3. The signing region is the fixed us-east-1.
//
// b2-config.ts reads Deno.env at module load, so each case imports a fresh
// module instance through a query-string cache-buster.
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";

async function loadConfig(suffix: string) {
  return await import(`../_shared/b2-config.ts?graphon=${suffix}`);
}

Deno.test("GRAPHON tier parses its single API key into access key id + secret", async () => {
  Deno.env.set("GRAPHON_API_KEY", "gak_GAKaccess0001.sig.secret.part");
  Deno.env.set("GRAPHON_BUCKET_NAME", "audiobooks");
  Deno.env.set("GRAPHON_WORKSPACE_ID", "wspd1om298vvu7v");
  Deno.env.delete("GRAPHON_ENDPOINT");

  const mod = await loadConfig("key");
  const cfg = mod.BUCKET_CONFIGS.GRAPHON;

  assertEquals(
    cfg.keyId,
    "GAKaccess0001",
    "accessKeyId is the part after gak_ up to the first dot",
  );
  assertEquals(
    cfg.appKey,
    "gak_GAKaccess0001.sig.secret.part",
    "the whole key is the SigV4 secret",
  );
  assertEquals(cfg.endpoint, "https://wspd1om298vvu7v.storage.graphon.sh");
  assertEquals(cfg.region, "us-east-1");
  assertEquals(cfg.bucketName, "audiobooks");
  assertEquals(cfg.isConfigured, true);
  assertEquals(mod.isTierConfigured("GRAPHON"), true);
  assertEquals(mod.isBucketTier("GRAPHON"), true);
});

Deno.test("GRAPHON_ENDPOINT overrides the workspace-derived endpoint", async () => {
  Deno.env.set("GRAPHON_API_KEY", "gak_GAKaccess0002.secret");
  Deno.env.set("GRAPHON_BUCKET_NAME", "audiobooks");
  Deno.env.delete("GRAPHON_WORKSPACE_ID");
  Deno.env.set("GRAPHON_ENDPOINT", "https://custom.storage.graphon.sh/");

  const mod = await loadConfig("endpoint");
  const cfg = mod.BUCKET_CONFIGS.GRAPHON;

  assertEquals(
    cfg.endpoint,
    "https://custom.storage.graphon.sh",
    "trailing slash is trimmed",
  );
  assertEquals(cfg.isConfigured, true);
});

Deno.test("a malformed Graphon key leaves the tier unconfigured (never a broken presign)", async () => {
  Deno.env.set("GRAPHON_API_KEY", "not-a-graphon-key");
  Deno.env.set("GRAPHON_BUCKET_NAME", "audiobooks");
  Deno.env.set("GRAPHON_WORKSPACE_ID", "wspd1om298vvu7v");

  const mod = await loadConfig("malformed");
  assertEquals(mod.BUCKET_CONFIGS.GRAPHON.isConfigured, false);
  assertEquals(mod.isTierConfigured("GRAPHON"), false);
});

Deno.test("GRAPHON is in the tier list and formats its canonical storage prefix", async () => {
  const mod = await loadConfig("prefix");
  assert(mod.BUCKET_Tiers.includes("GRAPHON"));
  const router = await import("../_shared/storage-router.ts");
  assertEquals(router.tierToPrefix("GRAPHON"), "graphon://");
});

Deno.test("parsePath recognises the graphon:// scheme", async () => {
  const { StorageRouter } = await import("../_shared/storage-router.ts");
  const router = new StorageRouter(null);
  const parsed = router.parsePath("graphon://item-1/chapter-01.mp3");
  assertEquals(parsed?.tier, "GRAPHON");
  assertEquals(parsed?.key, "item-1/chapter-01.mp3");
});
