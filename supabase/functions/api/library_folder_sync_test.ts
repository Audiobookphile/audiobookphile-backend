// Library folder sync: PATCH /api/libraries/:id must update folders in place
// (never delete-and-reinsert, never fall back to the folder id as a path).
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { planLibraryFolderSync } from "./_shared/domain/libraries.ts";

Deno.test("folder sync: unchanged folders are left alone", () => {
  const plan = planLibraryFolderSync(
    [{ id: "a", path: "/books" }],
    [{ id: "a", fullPath: "/books" }],
  );
  assertEquals(plan, { insert: [], update: [], remove: [] });
});

Deno.test("folder sync: a renamed path updates in place", () => {
  const plan = planLibraryFolderSync(
    [{ id: "a", path: "/books" }],
    [{ id: "a", fullPath: "/audiobooks" }],
  );
  assertEquals(plan, {
    insert: [],
    update: [{ id: "a", path: "/audiobooks" }],
    remove: [],
  });
});

Deno.test("folder sync: new folders insert, missing folders are removed", () => {
  const plan = planLibraryFolderSync(
    [{ id: "a", path: "/books" }, { id: "b", path: "/old" }],
    [{ id: "a", fullPath: "/books" }, { fullPath: "/new" }],
  );
  assertEquals(plan, {
    insert: [{ path: "/new" }],
    update: [],
    remove: ["b"],
  });
});

Deno.test("folder sync: a folder with no path is never stored with an id as path", () => {
  const plan = planLibraryFolderSync([], [{ id: "generated" }]);
  assertEquals(plan, { insert: [], update: [], remove: [] });
});
