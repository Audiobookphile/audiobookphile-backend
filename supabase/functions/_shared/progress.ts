import { SupabaseClient } from "npm:@supabase/supabase-js@2.44.0";
import { Database } from "../../../src/types/supabase.ts";
import { sanitizeProgressInput } from "./invariants.ts";

export async function upsertMediaProgress(
  supabase: any,
  userId: string,
  libraryItemId: string,
  episodeId: string | null,
  rawProgressData: {
    progress?: number;
    duration?: number;
    currentTime?: number;
    isFinished?: boolean;
    hideFromContinueListening?: boolean;
  },
) {
  // The library item's runtime is authoritative for books. A corrupt local
  // download (Sapiens playing a 786.5s Dark Psychology chapter) used to sync
  // its own duration over the real 15.3h runtime on every progress tick.
  let itemDuration: number | null = null;
  if (!episodeId) {
    try {
      const { data: itemRow } = await supabase
        .from("library_items")
        .select("duration")
        .eq("id", libraryItemId)
        .maybeSingle();
      const parsed = Number(itemRow?.duration);
      if (Number.isFinite(parsed) && parsed > 0) itemDuration = parsed;
    } catch (lookupErr) {
      console.warn(
        `[progress] Could not load item duration for ${libraryItemId}:`,
        lookupErr,
      );
    }
  }

  // Server-side sanity: client claims must be physically possible before
  // they poison cross-device resume state (Sapiens incident: a 19.8h bogus
  // duration and an end-of-book position were synced from corrupted files).
  const { corrections, ...progressData } = sanitizeProgressInput(
    rawProgressData,
    { authoritativeDuration: itemDuration },
  );
  if (corrections.length > 0) {
    console.warn(
      `[progress] sanitized input for item ${libraryItemId}: ${
        corrections.join("; ")
      }`,
    );
  }
  const { currentTime, duration, progress } = progressData;
  const {
    isFinished: rawIsFinished,
    hideFromContinueListening,
  } = rawProgressData;
  const isFinished = typeof rawIsFinished === "boolean"
    ? rawIsFinished
    : undefined;

  const finalDuration = duration || 0;
  const finalCurrentTime = currentTime ??
    (progress && finalDuration ? progress * finalDuration : 0);
  const finalProgress = Math.min(
    1,
    Math.max(
      0,
      progress ?? (finalDuration > 0 ? finalCurrentTime / finalDuration : 0),
    ),
  );
  const finalIsFinished = isFinished ??
    (finalDuration > 0 && finalCurrentTime >= finalDuration - 5);

  const dataToUpsert = {
    user_id: userId,
    library_item_id: libraryItemId,
    episode_id: episodeId || null,
    progress: finalProgress,
    duration: finalDuration,
    current_time_pos: finalCurrentTime,
    is_finished: finalIsFinished,
    hide_from_continue_listening: hideFromContinueListening ?? false,
    finished_at: finalIsFinished ? new Date().toISOString() : null,
    last_update: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from("media_progress")
    .upsert(dataToUpsert, {
      onConflict: "user_id,library_item_id,episode_id",
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function bulkUpsertMediaProgress(
  supabase: SupabaseClient<Database>,
  userId: string,
  progressItems: {
    libraryItemId: string;
    episodeId: string | null;
    progress?: number;
    duration?: number;
    currentTime?: number;
    isFinished?: boolean;
    hideFromContinueListening?: boolean;
  }[],
) {
  // One lookup for every book in the batch: authoritative runtime per item.
  const bookIds = Array.from(
    new Set(
      progressItems.filter((item) => !item.episodeId).map((item) =>
        item.libraryItemId
      ),
    ),
  );
  const durationByItem = new Map<string, number>();
  if (bookIds.length > 0) {
    try {
      const { data: rows } = await supabase
        .from("library_items")
        .select("id, duration")
        .in("id", bookIds);
      for (const row of (rows || []) as Array<Record<string, unknown>>) {
        const parsed = Number(row.duration);
        if (
          typeof row.id === "string" && Number.isFinite(parsed) && parsed > 0
        ) {
          durationByItem.set(row.id, parsed);
        }
      }
    } catch (lookupErr) {
      console.warn(
        "[progress] Could not load item durations for bulk sync:",
        lookupErr,
      );
    }
  }

  const dataToUpsert = progressItems.map((item) => {
    const authoritativeDuration = item.episodeId
      ? null
      : durationByItem.get(item.libraryItemId) ?? null;
    const { corrections, currentTime, duration, progress } =
      sanitizeProgressInput(
        {
          currentTime: item.currentTime,
          duration: item.duration,
          progress: item.progress,
        },
        { authoritativeDuration },
      );
    if (corrections.length > 0) {
      console.warn(
        `[progress] sanitized bulk input for item ${item.libraryItemId}: ${
          corrections.join("; ")
        }`,
      );
    }

    const finalDuration = duration || 0;
    const finalCurrentTime = currentTime || 0;
    const finalProgress = progress;
    const finalIsFinished = item.isFinished ??
      (finalDuration > 0 && finalCurrentTime >= finalDuration - 5);

    return {
      user_id: userId,
      library_item_id: item.libraryItemId,
      episode_id: item.episodeId || null,
      progress: finalProgress,
      duration: finalDuration,
      current_time_pos: finalCurrentTime,
      is_finished: finalIsFinished,
      hide_from_continue_listening: item.hideFromContinueListening ?? false,
      finished_at: finalIsFinished ? new Date().toISOString() : null,
      last_update: new Date().toISOString(),
    };
  });

  const { data, error } = await supabase
    .from("media_progress")
    .upsert(dataToUpsert, {
      onConflict: "user_id,library_item_id,episode_id",
    })
    .select();

  if (error) throw error;
  return data;
}
