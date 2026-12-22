import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  bulkUpsertMediaProgress,
  upsertMediaProgress,
} from "../_shared/progress.ts";

interface Captured {
  rows: Array<Record<string, unknown>>;
}

function fakeSupabase(durations: Record<string, number>): {
  client: any;
  captured: Captured;
} {
  const captured: Captured = { rows: [] };

  const itemQuery = {
    select(_cols?: string) {
      return {
        eq(_col: string, id: string) {
          return {
            maybeSingle: () =>
              Promise.resolve({
                data: durations[id] !== undefined
                  ? { duration: durations[id] }
                  : null,
                error: null,
              }),
          };
        },
        in(_col: string, ids: string[]) {
          return Promise.resolve({
            data: ids
              .filter((id) => durations[id] !== undefined)
              .map((id) => ({ id, duration: durations[id] })),
            error: null,
          });
        },
      };
    },
  };

  const progressUpsert = (rows: unknown) => {
    const list = (Array.isArray(rows) ? rows : [rows]) as Array<
      Record<string, unknown>
    >;
    captured.rows.push(...list);
    return {
      select() {
        return {
          single: () => Promise.resolve({ data: list[0], error: null }),
          then: (resolve: (value: unknown) => void) =>
            resolve({ data: list, error: null }),
        };
      },
    };
  };

  const client = {
    from(table: string) {
      if (table === "library_items") return itemQuery;
      if (table === "media_progress") {
        return { upsert: progressUpsert };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };

  return { client, captured };
}

const SAPIENS_ID = "f8902179-2335-402d-8c71-77b5ad22c176";
const SAPIENS_RUNTIME = 55090.131882;

Deno.test("progress guard: corrupt local duration cannot overwrite the item runtime", async () => {
  const { client, captured } = fakeSupabase({
    [SAPIENS_ID]: SAPIENS_RUNTIME,
  });
  await upsertMediaProgress(client, "user-1", SAPIENS_ID, null, {
    currentTime: 300,
    duration: 786.5,
    progress: 300 / 786.5,
  });
  assertEquals(captured.rows.length, 1);
  const row = captured.rows[0];
  assertEquals(row.duration, SAPIENS_RUNTIME);
  assertEquals(row.current_time_pos, 300);
  assertEquals(
    Math.abs(Number(row.progress) - 300 / SAPIENS_RUNTIME) < 1e-9,
    true,
  );
});

Deno.test("progress guard: bulk sync applies the same authoritative runtime", async () => {
  const { client, captured } = fakeSupabase({
    [SAPIENS_ID]: SAPIENS_RUNTIME,
  });
  await bulkUpsertMediaProgress(client, "user-1", [
    {
      libraryItemId: SAPIENS_ID,
      episodeId: null,
      currentTime: 40,
      duration: 786.5,
      progress: 40 / 786.5,
    },
  ]);
  assertEquals(captured.rows.length, 1);
  const row = captured.rows[0];
  assertEquals(row.duration, SAPIENS_RUNTIME);
  assertEquals(row.current_time_pos, 40);
  assertEquals(
    Math.abs(Number(row.progress) - 40 / SAPIENS_RUNTIME) < 1e-9,
    true,
  );
});

Deno.test("progress guard: episode progress is not constrained by the parent item runtime", async () => {
  const { client, captured } = fakeSupabase({
    [SAPIENS_ID]: SAPIENS_RUNTIME,
  });
  await upsertMediaProgress(client, "user-1", SAPIENS_ID, "episode-1", {
    currentTime: 120,
    duration: 600,
    progress: 0.2,
  });
  assertEquals(captured.rows[0].duration, 600);
  assertEquals(captured.rows[0].current_time_pos, 120);
});
