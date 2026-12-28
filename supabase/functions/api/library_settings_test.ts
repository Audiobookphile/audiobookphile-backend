// Library settings contract: every setting the web UI saves must survive the
// round trip through libraries.settings (snake_case) and the mobile mapper
// (camelCase).
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  LIBRARY_SETTING_KEY_ALIASES,
  mapLibraryForMobile,
  mapLibrarySettingsForMobile,
} from "./mappers.ts";

Deno.test("library settings: legacy defaults are preserved", () => {
  const s = mapLibrarySettingsForMobile(null);
  assertEquals(s.coverAspectRatio, 1);
  assertEquals(s.disableWatcher, false);
  assertEquals(s.skipMatchingMediaWithAsin, false);
  assertEquals(s.skipMatchingMediaWithIsbn, false);
  assertEquals(s.autoScanCronExpression, null);
});

Deno.test("library settings: reads snake_case stored values into camelCase", () => {
  const s = mapLibrarySettingsForMobile({
    cover_aspect_ratio: 0,
    disable_watcher: true,
    skip_matching_media_with_asin: true,
    skip_matching_media_with_isbn: true,
    auto_scan_cron_expression: "0 3 * * *",
    audiobooks_only: true,
    mark_as_finished_percent_complete: 90,
    podcast_search_region: "GB",
  });
  assertEquals(s.coverAspectRatio, 0);
  assertEquals(s.disableWatcher, true);
  assertEquals(s.skipMatchingMediaWithAsin, true);
  assertEquals(s.skipMatchingMediaWithIsbn, true);
  assertEquals(s.autoScanCronExpression, "0 3 * * *");
  assertEquals(s.audiobooksOnly, true);
  assertEquals(s.markAsFinishedPercentComplete, 90);
  assertEquals(s.podcastSearchRegion, "GB");
});

Deno.test("library settings: unknown settings are passed through, not dropped", () => {
  const s = mapLibrarySettingsForMobile({ future_setting: "x" });
  assertEquals(s.future_setting, "x");
});

Deno.test("library settings: alias map covers the web LibrarySettings keys", () => {
  const expected = [
    "coverAspectRatio",
    "disableWatcher",
    "skipMatchingMediaWithAsin",
    "skipMatchingMediaWithIsbn",
    "autoScanCronExpression",
    "audiobooksOnly",
    "hideSingleBookSeries",
    "onlyShowLaterBooksInContinueSeries",
    "metadataPrecedence",
    "markAsFinishedTimeRemaining",
    "markAsFinishedPercentComplete",
    "podcastSearchRegion",
    "epubsAllowScriptedContent",
  ];
  for (const key of expected) {
    assertEquals(
      typeof LIBRARY_SETTING_KEY_ALIASES[key],
      "string",
      `missing alias for ${key}`,
    );
  }
});

Deno.test("library settings: mapper exposes settings on the library payload", () => {
  const lib = mapLibraryForMobile({
    id: "lib-1",
    name: "Books",
    display_order: 1,
    icon: "bookshelf",
    media_type: "book",
    provider: "local",
    settings: { audiobooks_only: true, podcast_search_region: "US" },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    library_folders: [],
  } as never);
  const settings = lib.settings as Record<string, unknown>;
  assertEquals(settings.audiobooksOnly, true);
  assertEquals(settings.podcastSearchRegion, "US");
});
