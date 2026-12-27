// Unit tests for the multi-part book grouping used by the shelf when
// collapseseries=1: discs / volumes / parts of one logical book fold into a
// single representative card that carries the parts list.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { collapseMultiPartItems, parsePartTitle } from "./multiPartGrouping.ts";

interface Item {
  id: string;
  title: string;
  media?: {
    metadata?: { title?: string; seriesName?: string | null };
    numTracks?: number;
  };
  [key: string]: unknown;
}

const item = (
  id: string,
  title: string,
  numTracks = 1,
  seriesName?: string,
): Item => ({
  id,
  title,
  media: { metadata: { title, seriesName: seriesName ?? null }, numTracks },
});

Deno.test("parsePartTitle strips disc / volume / part markers", () => {
  assertEquals(parsePartTitle("Last Words Disc 2")?.base, "Last Words");
  assertEquals(parsePartTitle("Last Words Disc 2")?.sequence, "2");
  assertEquals(
    parsePartTitle("Napalm and Silly Putty (Disc 1)")?.base,
    "Napalm and Silly Putty",
  );
  assertEquals(
    parsePartTitle("The Feynman Lectures on Physics, Vol. 2")?.base,
    "The Feynman Lectures on Physics",
  );
  assertEquals(parsePartTitle("Воспоминания. Часть 2")?.base, "Воспоминания");
  assertEquals(
    parsePartTitle("Storm and Steel (Книга Чёрной Земли 2, часть 2)")?.sequence,
    "2",
  );
  assertEquals(parsePartTitle("Ulysses"), null);
});

Deno.test("discs of one book collapse into one card carrying the parts", () => {
  const items = [
    item("a", "Last Words Disc 1", 13),
    item("b", "Last Words Disc 2", 14),
    item("c", "Untouched Book", 5),
    item("d", "Last Words Disc 3", 13),
  ];
  const out = collapseMultiPartItems(items);
  assertEquals(out.length, 2);
  assertEquals(out[0].id, "a");
  const group = out[0] as unknown as {
    collapsedSeries: { numBooks: number };
    groupedItems: Array<{ id: string; sequence: string | null }>;
  };
  assertEquals(group.collapsedSeries.numBooks, 3);
  assertEquals(group.groupedItems.map((p) => p.id), ["a", "b", "d"]);
  assertEquals(group.groupedItems.map((p) => p.sequence), ["1", "2", "3"]);
  // An unrelated item passes through unchanged (no collapsed marker).
  assertEquals(
    (out[1] as unknown as { collapsedSeries?: unknown }).collapsedSeries,
    undefined,
  );
});

Deno.test("a lone volume does not collapse", () => {
  const out = collapseMultiPartItems([
    item("x", "Some Book Vol. 2"),
    item("y", "Another Book"),
  ]);
  assertEquals(out.length, 2);
  assertEquals(
    (out[0] as unknown as { collapsedSeries?: unknown }).collapsedSeries,
    undefined,
  );
});

Deno.test("explicit seriesName groups siblings with different titles", () => {
  const out = collapseMultiPartItems([
    item("a", "The State of the Art", 1, "Culture"),
    item("b", "Consider Phlebas", 18, "Culture"),
    item("c", "Use of Weapons", 2, "Culture"),
  ]);
  assertEquals(out.length, 1);
  const g = out[0] as unknown as {
    collapsedSeries: { name: string; numBooks: number };
  };
  assertEquals(g.collapsedSeries.numBooks, 3);
  assertEquals(g.collapsedSeries.name, "Culture");
});

Deno.test("the representative keeps the first member's position", () => {
  const out = collapseMultiPartItems([
    item("solo1", "Solo One"),
    item("p1", "Трудно быть богом часть 1"),
    item("p2", "Трудно быть богом часть 2"),
    item("solo2", "Solo Two"),
  ]);
  assertEquals(out.map((i) => i.id), ["solo1", "p1", "solo2"]);
});
