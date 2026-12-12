import { describe, expect, it } from "vitest";
import { cutCountdownSec, cutText, enterText } from "./display";

describe("display", () => {
  it("counts down to the cut and never goes negative", () => {
    expect(cutCountdownSec(320, 262)).toBe(58);
    expect(cutCountdownSec(320, 330)).toBe(0);
    expect(cutCountdownSec(320, null)).toBeNull();
  });
  it("formats texts", () => {
    expect(cutText(320, 262)).toBe("κόψιμο σε 0:58");
    expect(cutText(320, null)).toBe("κόψιμο: —");
    expect(enterText(112)).toBe("μπαίνει στο 1:52");
  });
});
