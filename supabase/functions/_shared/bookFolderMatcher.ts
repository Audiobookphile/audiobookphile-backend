import { normalizeTitleForMatch } from "./titleMatch.ts";

/**
 * Match a local book folder name to a library item.
 *
 * The bulk importer's previous auto-match was substring matching on an
 * ASCII-only key: Cyrillic names normalised to "", every folder matched the
 * first item, and one folder tree could be uploaded into another book's
 * prefix. That is the worst failure this tool can have, so the rule lives in
 * a pure module with a truth table in api/book_folder_matcher_test.ts.
 */
export interface MatchableItem {
  id: string;
  title: string;
  path?: string | null;
}

export interface FolderMatchCandidate {
  item: MatchableItem;
  score: number;
}

export interface FolderMatch {
  item: MatchableItem | null;
  score: number;
  ambiguous: boolean;
  candidates: FolderMatchCandidate[];
}

const MIN_CONFIDENT_SCORE = 0.75;
const MIN_MARGIN = 0.15;

const STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "of",
  "and",
  "or",
  "for",
  "to",
  "in",
  "on",
  "by",
  "is",
  "it",
  "its",
  "de",
  "la",
  "le",
  "les",
  "du",
  "der",
  "die",
  "das",
  "и",
  "в",
  "на",
  "с",
  "по",
  "к",
  "из",
  "от",
  "о",
  "об",
  "не",
  "что",
  "как",
  "или",
]);

function wordsOf(text: string): string[] {
  return normalizeTitleForMatch(text).split(" ").filter((t) =>
    t.length > 0 && !STOPWORDS.has(t)
  );
}

function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4) {
    return b.startsWith(a) || a.startsWith(b);
  }
  return false;
}

/** 0..1 share of the title's significant tokens present in the folder name. */
export function scoreTitleAgainstFolder(
  title: string,
  folderName: string,
): number {
  const want = wordsOf(title);
  const have = wordsOf(folderName);
  if (want.length === 0 || have.length === 0) return 0;

  let covered = 0;
  for (const word of want) {
    if (have.some((f) => tokensMatch(word, f))) covered++;
  }
  if (want.length === 1) return covered === 1 ? 0.8 : 0;
  return covered / want.length;
}

export function matchFolder(
  folderName: string,
  items: MatchableItem[],
): FolderMatch {
  const scored: FolderMatchCandidate[] = [];
  for (const item of items) {
    const score = scoreTitleAgainstFolder(item.title ?? "", folderName);
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score < MIN_CONFIDENT_SCORE) {
    return {
      item: null,
      score: best?.score ?? 0,
      ambiguous: false,
      candidates: scored.slice(0, 5),
    };
  }
  const second = scored[1];
  const ambiguous = !!second && best.score - second.score < MIN_MARGIN;
  return {
    item: ambiguous ? null : best.item,
    score: best.score,
    ambiguous,
    candidates: scored.slice(0, 5),
  };
}

/** Folder names that are disc/part subfolders of one book, not books themselves. */
export function isDiscLikeFolderName(name: string): boolean {
  const n = name.trim().toLowerCase();
  if (/^\d{1,2}$/.test(n)) return true;
  return /^(?:cd|disc|disk|dvd|part|pt|vol|volume|book|chapter|section|side)[\s._-]*\d+$/i
    .test(n);
}

/** Duplicate folder suffix like "Book (1)" from a file-manager copy. */
export function isCopyLikeFolderName(name: string): boolean {
  return /\(\d+\)\s*$/.test(name.trim());
}
