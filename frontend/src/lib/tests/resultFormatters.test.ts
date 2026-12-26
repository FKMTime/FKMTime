import { describe, expect, it } from "vitest";

import { personalBestToString } from "../resultFormatters";

describe("personalBestToString", () => {
    it("writes a time, and solved cubes in Multi-Blind", () => {
        expect(personalBestToString("333", 3821)).toBe("38.21");
        // 11 of 13 in 58:20: 99 minus 9 points, 3500 seconds, 2 missed
        expect(personalBestToString("333mbf", 900350002)).toBe("11/13 58:20");
    });
});
