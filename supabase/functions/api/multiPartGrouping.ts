/* ============================================================================
 * MULTI-PART BOOK GROUPING
 *
 * A library often holds one logical audiobook as several items: one per disc
 * ("Last Words Disc 1" … "Disc 5"), volume ("The Feynman Lectures … Vol. 2"),
 * or Part ("Воспоминания. Часть 1/2"). On the shelf they appear as N separate
 * cards. This module folds such sibling items into ONE card, carrying the
 * list of parts so the client can show them when the card is clicked.
 *
 * Pure and order-preserving: the representative card stays at the position of
 * the group's first member, and items that are not part of a group pass
 * through untouched.
 * ========================================================================== */

export interface MultiPartItem {
  id: string;
  title?: string | null;
  media?: {
    metadata?: {
      title?: string | null;
      seriesName?: string | null;
    } | null;
    numTracks?: number | null;
    duration?: number | null;
  } | null;
  [key: string]: unknown;
}

export interface CollapsedGroupPart {
  id: string;
  title: string;
  numTracks: number;
  duration: number;
  /** Sequence extracted from the title ("2" from "Disc 2"), when present. */
  sequence: string | null;
}

export interface CollapsedSeriesInfo {
  id: string;
  name: string;
  numBooks: number;
  seriesSequenceList: string;
}

/** Marker boxed onto the representative item. */
export interface CollapsedGroup {
  collapsedSeries: CollapsedSeriesInfo;
  groupedItems: CollapsedGroupPart[];
}

// Disc / disk / CD / volume / part / книга / часть markers with an ordinal.
const PART_MARKER =
  /(?:^|[\s\-–—(•,.])\s*(?:disc|disk|cd|volume|vol|part|pt|часть|книга|кн|book|том)\s*\.?\s*(\d+|[ivxlcdm]+)\s*(?:of\s+\d+)?(?:[)\].]|$)/i;

// "(2 of 6)" / "[3/6]" style markers without a word before them.
const OF_TOTAL = /(?:^|[\s\-–—(])(\d+)\s*(?:of|\/)\s*\d+(?:[)\]]|$)/i;

export interface PartMarker {
  /** Group key: lowercased base title without the part marker. */
  key: string;
  /** Human base name (original casing). */
  base: string;
  /** Ordinal text as it appeared ("2", "IV"). */
  sequence: string | null;
}

/** Strip the part marker from a title, or null when the title has none. */
export function parsePartTitle(
  title: string | null | undefined,
): PartMarker | null {
  if (!title) return null;
  const m = PART_MARKER.exec(title);
  const of = m ? null : OF_TOTAL.exec(title);
  if (!m && !of) return null;
  const seq = m ? m[1] : of ? of[1] : null;
  const matched = (m ?? of)![0];
  const base = (title.slice(0, (m ?? of)!.index) +
    title.slice((m ?? of)!.index + matched.length))
    .replace(/\s+/g, " ")
    .replace(/[\s\-–—(•,.]+$/g, "")
    .trim();
  if (base.length < 2) return null;
  return { key: base.toLowerCase(), base, sequence: seq };
}

/**
 * Collapse groups of sibling multi-part items into one representative item.
 *
 * Only groups with 2+ members collapse: a lone "Vol. 2" keeps its plain card.
 * Items whose `seriesName` matches another item's seriesName also group (that
 * is the explicit series link from book_series).
 */
export function collapseMultiPartItems<T extends MultiPartItem>(
  items: T[],
): (T & Partial<CollapsedGroup>)[] {
  interface Bound {
    item: T;
    key: string;
    base: string;
    sequence: string | null;
    index: number;
  }
  const bound: Bound[] = [];
  const byKey = new Map<string, Bound[]>();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const meta = item.media?.metadata;
    let key: string | null = null;
    let base: string | null = null;
    let sequence: string | null = null;

    const parsed = parsePartTitle(meta?.title ?? item.title);
    if (parsed) {
      key = `part:${parsed.key}`;
      base = parsed.base;
      sequence = parsed.sequence;
    } else if (meta?.seriesName && meta.seriesName.trim().length > 1) {
      key = `series:${meta.seriesName.trim().toLowerCase()}`;
      base = meta.seriesName.trim();
    } else {
      bound.push({
        item,
        key: `solo:${i}`,
        base: "",
        sequence: null,
        index: i,
      });
      continue;
    }

    const b: Bound = { item, key, base: base!, sequence, index: i };
    bound.push(b);
    const list = byKey.get(key) ?? [];
    list.push(b);
    byKey.set(key, list);
  }

  // Indices of items that belong to a 2+ group, mapped to their group.
  const groupedIndexes = new Set<number>();
  const representative = new Map<number, Bound[]>();
  for (const list of byKey.values()) {
    if (list.length < 2) continue;
    // The first member (by shelf order) represents the group.
    const head = list.reduce((a, b) => (a.index <= b.index ? a : b));
    representative.set(head.index, list);
    for (const member of list) groupedIndexes.add(member.index);
  }

  const out: (T & Partial<CollapsedGroup>)[] = [];
  for (const b of bound) {
    if (groupedIndexes.has(b.index) && !representative.has(b.index)) continue;
    const group = representative.get(b.index);
    if (!group) {
      out.push(b.item);
      continue;
    }
    const parts: CollapsedGroupPart[] = group
      .slice()
      .sort((a, c) => a.index - c.index)
      .map((g) => ({
        id: g.item.id,
        title: (g.item.media?.metadata?.title ?? g.item.title ?? "") as string,
        numTracks: Number(g.item.media?.numTracks ?? 0) || 0,
        duration: Number(g.item.media?.duration ?? 0) || 0,
        sequence: g.sequence,
      }));
    const sequenceList = parts
      .map((p) => p.sequence)
      .filter((s): s is string => !!s)
      .join(",");
    out.push({
      ...b.item,
      collapsedSeries: {
        // Deterministic across requests: derived from the group key.
        id: b.key,
        name: group[0].base ||
          (b.item.media?.metadata?.title ?? b.item.title ?? ""),
        numBooks: parts.length,
        seriesSequenceList: sequenceList,
      },
      groupedItems: parts,
    });
  }
  return out;
}
