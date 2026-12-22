import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  isCopyLikeFolderName,
  isDiscLikeFolderName,
  matchFolder,
  scoreTitleAgainstFolder,
} from "../_shared/bookFolderMatcher.ts";

const items = [
  { id: "1", title: "The 48 Laws Of Power CD 1" },
  { id: "2", title: "Project Hail Mary" },
  { id: "3", title: "Улисс" },
  { id: "4", title: "Сумерки богов" },
  { id: "5", title: "The God Delusion" },
  { id: "6", title: "A Short History of Nearly Everythin" },
  { id: "7", title: "Visions" },
  { id: "8", title: "The Selfish Gene" },
  { id: "9", title: "God is Not Great: How Religion Poisons Everything" },
];

Deno.test("matches a folder with author and narrator decorations", () => {
  const r = matchFolder(
    "Andy Weir - Project Hail Mary [Ray Porter] (Unabridged)",
    items,
  );
  assertEquals(r.item?.id, "2");
});

Deno.test("matches Cyrillic folder names instead of normalising them to nothing", () => {
  const r = matchFolder("Джойс Джеймс – Улисс [Лебедева Валерия]", items);
  assertEquals(r.item?.id, "3");

  const r2 = matchFolder("Nicshe Fridrich - Сумерки богов", items);
  assertEquals(r2.item?.id, "4");
});

Deno.test("truncated DB titles still match full folder titles", () => {
  const r = matchFolder(
    "Bill Bryson - A Short History of Nearly Everything",
    items,
  );
  assertEquals(r.item?.id, "6");
});

Deno.test("a one-word title does not soak up unrelated folders", () => {
  const r = matchFolder("Mark Manson - Atomic Habits", items);
  assertEquals(r.item, null);
  assert(r.score < 0.75);
  const r2 = matchFolder("Anna Karenina", items);
  assertEquals(r2.item, null);
});

Deno.test("two titles sharing tokens are reported ambiguous, not guessed", () => {
  const r = matchFolder(
    "The God Delusion God is Not Great Religion Poisons Everything",
    items,
  );
  assert(r.ambiguous);
  assertEquals(r.item, null);
  assert(r.candidates.length >= 2);
});

Deno.test("score reflects title-token coverage", () => {
  assertEquals(
    scoreTitleAgainstFolder(
      "Project Hail Mary",
      "Andy Weir - Project Hail Mary",
    ),
    1,
  );
  assertEquals(
    scoreTitleAgainstFolder(
      "Project Hail Mary",
      "Project Hail Mary of the Sea",
    ),
    1,
  );
  assertEquals(
    scoreTitleAgainstFolder("Project Hail Mary", "Completely unrelated"),
    0,
  );
});

Deno.test("disc subfolders are recognised and books are not", () => {
  assert(isDiscLikeFolderName("Disc 1"));
  assert(isDiscLikeFolderName("CD2"));
  assert(isDiscLikeFolderName("Part 01"));
  assert(isDiscLikeFolderName("01"));
  assert(!isDiscLikeFolderName("Isaac Asimov"));
  assert(!isDiscLikeFolderName("Book 1 - Foundation"));
});

Deno.test("duplicate copy suffixes are recognised", () => {
  assert(isCopyLikeFolderName("Джойс Джеймс – Улисс [Лебедева Валерия] (1)"));
  assert(isCopyLikeFolderName("Book (2)"));
  assert(!isCopyLikeFolderName("1984"));
  assert(!isCopyLikeFolderName("Ulysses Disc 01"));
});
