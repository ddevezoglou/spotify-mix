// "Possibly another genre" notes. The playlist is the genre, so genre never excludes a track; a track
// whose Last.fm tags point to another broad genre than most of the playlist only gets a note.
// Tags are sparse (~20% of a playlist), so a missing note means "unknown", not "same genre".

const PHRASES: [string, string][] = [
  ["house", "electronic"], ["techno", "electronic"], ["trance", "electronic"], ["electronic", "electronic"],
  ["electronica", "electronic"], ["edm", "electronic"], ["dance", "electronic"], ["dubstep", "electronic"],
  ["drum and bass", "electronic"], ["dnb", "electronic"], ["electro", "electronic"], ["idm", "electronic"],
  ["minimal", "electronic"], ["garage", "electronic"], ["breakbeat", "electronic"], ["downtempo", "electronic"],
  ["pop", "pop"], ["electropop", "pop"], ["synthpop", "pop"], ["kpop", "pop"],
  ["rock", "rock"], ["punk", "rock"], ["grunge", "rock"], ["metal", "metal"],
  ["hip hop", "hip hop"], ["rap", "hip hop"],
  ["jazz", "jazz"], ["classical", "classical"], ["soul", "r&b"], ["rnb", "r&b"], ["r&b", "r&b"],
  ["reggae", "reggae"], ["reggaeton", "latin"], ["latin", "latin"], ["salsa", "latin"],
  ["country", "country"], ["folk", "folk"], ["blues", "blues"],
];
const MIN_TAGGED = 5; // tagged tracks needed before a playlist has a "main" genre
const MIN_SHARE = 0.5; // the main genre must hold more than half of the tagged tracks

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MATCHERS = PHRASES.map(([phrase, genre]) => ({ re: new RegExp(`(?:^|\\s)${escape(phrase)}(?=\\s|$)`, "g"), genre }));

/** Broad genre of one tag: the phrase that ends last wins ("dance pop" → pop, "deep house" → electronic). */
function tagGenre(tag: string): string | null {
  const t = tag.toLowerCase().replace(/-/g, " ").trim();
  let best: { end: number; genre: string } | null = null;
  for (const { re, genre } of MATCHERS) {
    re.lastIndex = 0;
    for (let m = re.exec(t); m; m = re.exec(t)) {
      const end = m.index + m[0].length;
      if (!best || end > best.end) best = { end, genre };
    }
  }
  return best?.genre ?? null;
}

/** Broad genre of a track: from its first tag that names a genre (Last.fm orders tags by votes). */
export function broadGenre(tags: string[]): string | null {
  for (const tag of tags) {
    const g = tagGenre(tag);
    if (g) return g;
  }
  return null;
}

export interface GenreNotes {
  main: string | null; // the playlist's main broad genre, if clear
  other: Record<string, string>; // track id → broad genre, for tracks that differ from `main`
}

/** Finds the playlist's main broad genre and the tracks that are tagged as another one. */
export function otherGenreNotes(profiles: { track: { id: string }; tags: string[] }[]): GenreNotes {
  const byId = new Map<string, string>(); // one entry per track id
  for (const p of profiles) {
    const g = broadGenre(p.tags);
    if (g && !byId.has(p.track.id)) byId.set(p.track.id, g);
  }
  const counts = new Map<string, number>();
  for (const g of byId.values()) counts.set(g, (counts.get(g) ?? 0) + 1);
  const [top, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  if (top === null || byId.size < MIN_TAGGED || n / byId.size <= MIN_SHARE) return { main: null, other: {} };
  const other: Record<string, string> = {};
  for (const [id, g] of byId) if (g !== top) other[id] = g;
  return { main: top, other };
}
