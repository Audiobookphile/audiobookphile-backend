// Per-user storage quota (1 GiB free, paid beyond that). The pure helpers are
// tested here; finalize enforcement returns 402 STORAGE_PAYWALL when over.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  evaluateUserStorageQuota,
  FREE_USER_STORAGE_BYTES,
  sumUserUploadedBytes,
} from "../_shared/userStorageQuota.ts";

const GB = 1024 * 1024 * 1024;

Deno.test("quota: free allowance is 1 GiB", () => {
  assertEquals(FREE_USER_STORAGE_BYTES, GB);
});

Deno.test("quota: an upload that fits is allowed with correct remaining", () => {
  const d = evaluateUserStorageQuota(0, 500 * 1024 * 1024);
  assertEquals(d.allowed, true);
  assertEquals(d.isOver, false);
  assertEquals(d.remainingBytes, GB - 500 * 1024 * 1024);
});

Deno.test("quota: an upload that goes past 1 GB is rejected", () => {
  const d = evaluateUserStorageQuota(900 * 1024 * 1024, 200 * 1024 * 1024);
  assertEquals(d.allowed, false);
  assertEquals(d.isOver, true);
  assertEquals(d.remainingBytes, 0);
  assertEquals(d.usedRatio, 1);
});

Deno.test("quota: exactly at the limit is allowed", () => {
  const d = evaluateUserStorageQuota(GB, 0);
  assertEquals(d.allowed, true);
  assertEquals(d.remainingBytes, 0);
});

Deno.test("sumUserUploadedBytes only counts the user's own upload scope", () => {
  const items = [
    {
      audio_files: [
        { metadata: { path: "graphon://uploads/user-1/a.mp3", size: 100 } },
        { metadata: { path: "graphon://uploads/user-2/b.mp3", size: 999 } },
        { metadata: { path: "b2://uploads/user-1/c.mp3", size: 50 } },
      ],
    },
    {
      audio_files: [
        { metadata: { path: "graphon://library/shared.mp3", size: 777 } },
      ],
    },
  ];
  assertEquals(sumUserUploadedBytes(items, "user-1"), 150);
  assertEquals(sumUserUploadedBytes(items, "user-2"), 999);
  assertEquals(sumUserUploadedBytes(items, "user-3"), 0);
});
