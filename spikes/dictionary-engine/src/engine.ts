export type Source = "simple" | "english" | "wordnet";

export const SOURCES = {
  simple: { name: "Simple English Wiktionary", base: "https://simple.wiktionary.org/wiki/",
    revision: "2026-10-02", license: "CC BY-SA 4.0" },
  english: { name: "English Wiktionary", base: "https://en.wiktionary.org/wiki/",
    revision: "2026-10-01", license: "CC BY-SA 4.0" },
  wordnet: { name: "Open English WordNet", base: "https://en-word.net/",
    revision: "2025-edition", license: "CC BY 4.0 + Princeton WordNet License" },
} as const;

export interface Sense {
  n: number;
  glosses: string[];
  examples?: string[];
  labels?: string[];
  domains?: string[];
  sourceIds?: string[];
}

export interface Entry {
  source: Source;
  word: string;
  pos: string;
  senses: Sense[];
  forms?: [string, string[]][];
  targets?: string[];
  ipa?: string[];
  homograph?: number;
}

export interface Candidate extends Sense {
  lemma: string;
  pos: string;
  source: Source;
  sourceUrl: string;
  license: string;
  sourceRevision: string;
  match: "exact" | "form" | "link";
  ipa?: string[];
  homograph?: number;
}

export type LookupResult = { status: "found"; key: string; candidates: Candidate[] }
  | { status: "not-found"; key: string; reason: "invalid" | "no-entry" };

export const normalize = (text: string) =>
  text.normalize("NFC").replaceAll("’", "'").trim().replace(/\s+/gu, " ").toLowerCase();

export function keysForEntry(entry: Entry) {
  return [...new Set([entry.word, ...entry.forms?.map(([form]) => form) ?? []].map(normalize))];
}

type ReadEntries = (key: string) => Promise<Entry[]>;

export class DictionaryEngine {
  constructor(private readonly read: ReadEntries, private readonly sources: readonly Source[]) {}

  async lookup(query: unknown): Promise<LookupResult> {
    const key = typeof query === "string" && query.length <= 256 ? normalize(query) : "";
    if (!/\p{L}/u.test(key) || /[\u0000-\u001f\u007f]/u.test(key)) {
      return { status: "not-found", key, reason: "invalid" };
    }
    const first = (await this.read(key)).filter(row => this.sources.includes(row.source));
    const entries: { row: Entry; match: Candidate["match"] }[] = first.map(row => ({
      row, match: normalize(row.word) === key ? "exact" : "form",
    }));

    // Resolve explicit links in their own edition. Two hops bound variants of inflections.
    const visited = new Set(first.map(row => `${row.source}\0${key}`));
    let frontier = first.filter(row => normalize(row.word) === key);
    for (let depth = 0; depth < 2 && frontier.length; depth++) {
      const next = new Map<string, Set<Source>>();
      for (const row of frontier) {
        for (const target of row.targets ?? []) {
          const targetKey = normalize(target);
          const route = `${row.source}\0${targetKey}`;
          if (visited.has(route)) continue;
          visited.add(route);
          if (!next.has(targetKey)) next.set(targetKey, new Set());
          next.get(targetKey)!.add(row.source);
        }
      }
      const linked = await Promise.all([...next].map(async ([target, editions]) =>
        (await this.read(target)).filter(row => editions.has(row.source) && normalize(row.word) === target)
      ));
      frontier = linked.flat();
      entries.push(...frontier.map(row => ({ row, match: "link" as const })));
    }

    entries.sort((a, b) => this.sources.indexOf(a.row.source) - this.sources.indexOf(b.row.source)
      || Number(b.match === "exact") - Number(a.match === "exact"));
    const candidates: Candidate[] = [];
    const seen = new Set<string>();
    for (const { row, match } of entries) {
      const meta = SOURCES[row.source];
      const sourceUrl = row.source === "wordnet" ? meta.base
        : meta.base + encodeURIComponent(row.word.replaceAll(" ", "_"))
          + (row.source === "english" ? "#English" : "");
      for (const sense of row.senses) {
        // Suppress duplicate routes for one sense. Preserve distinct senses and editions.
        const identity = JSON.stringify([row.source, row.word, row.pos, row.homograph, row.ipa, sense]);
        if (seen.has(identity)) continue;
        seen.add(identity);
        candidates.push({ ...sense, lemma: row.word, pos: row.pos, source: row.source,
          sourceUrl, sourceRevision: meta.revision, license: meta.license, match,
          ipa: row.ipa, homograph: row.homograph });
      }
    }
    return candidates.length ? { status: "found", key, candidates }
      : { status: "not-found", key, reason: "no-entry" };
  }
}
