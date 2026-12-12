import { describe, expect, it } from "vitest";
import { broadGenre, otherGenreNotes } from "./outliers";

const p = (id: string, tags: string[]) => ({ track: { id }, tags });

describe("broadGenre", () => {
  it("maps subgenre tags to a broad genre, using the first tag that maps", () => {
    expect(broadGenre(["deep house", "seen live"])).toBe("electronic");
    expect(broadGenre(["melodic techno"])).toBe("electronic");
    expect(broadGenre(["indie rock", "pop"])).toBe("rock");
    expect(broadGenre(["dance-pop"])).toBe("pop");
    expect(broadGenre(["hip-hop"])).toBe("hip hop");
  });
  it("is null for tags without a genre", () => {
    expect(broadGenre(["seen live", "favorites"])).toBeNull();
    expect(broadGenre([])).toBeNull();
  });
});

describe("otherGenreNotes", () => {
  const house = Array.from({ length: 6 }, (_, i) => p(`h${i}`, ["house"]));

  it("notes tracks whose broad genre differs from the playlist's main one", () => {
    const notes = otherGenreNotes([...house, p("r", ["rock"]), p("x", [])]);
    expect(notes).toEqual({ main: "electronic", other: { r: "rock" } });
  });
  it("has no main genre when too few tracks are tagged", () => {
    expect(otherGenreNotes([p("a", ["house"]), p("b", ["rock"])])).toEqual({ main: null, other: {} });
  });
  it("has no main genre on an even split", () => {
    const even = [...house.slice(0, 5), ...Array.from({ length: 5 }, (_, i) => p(`r${i}`, ["rock"]))];
    expect(otherGenreNotes(even).main).toBeNull();
  });
  it("counts each track id once", () => {
    const dup = [...house, p("r", ["rock"]), p("r", ["rock"]), p("r", ["rock"]), p("r", ["rock"])];
    expect(otherGenreNotes(dup)).toEqual({ main: "electronic", other: { r: "rock" } });
  });
  it("has no main genre when no genre holds half of the tagged tracks", () => {
    const mixed = [...house.slice(0, 3), ...Array.from({ length: 4 }, (_, i) => p(`r${i}`, ["rock"]))].concat(
      Array.from({ length: 3 }, (_, i) => p(`j${i}`, ["jazz"])),
    );
    expect(otherGenreNotes(mixed).main).toBeNull();
  });
});
