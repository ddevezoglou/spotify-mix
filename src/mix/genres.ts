// Structure profile used for cuts and transitions (phrase length, minimum segment, BPM tolerance).
// Genre itself is not chosen in the app: the playlist is the genre (design 2026-12-12).
export interface GenreProfile {
  id: "house-techno";
  phraseBars: 16;
  minSegmentBars: 64;
  bpmTolerance: 0.06;
}

export const HOUSE_TECHNO: GenreProfile = {
  id: "house-techno",
  phraseBars: 16,
  minSegmentBars: 64,
  bpmTolerance: 0.06,
};
