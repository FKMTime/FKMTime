import { describe, expect, it } from "vitest";

import { drawScramble } from "./scrambleImage";

const SCRAMBLES = {
    "333": "R U2 F' D L2",
    "444": "R2 Uw' F2 Rw D",
    "777": "3Rw2 Uw F' 3Dw' L",
    minx: "R++ D-- R-- D++ U'\nR-- D++ R++ D-- U",
    pyram: "L' B' R L' u b'",
    clock: "UR1+ DR4- DL0+ UL3- U2+ R1- D5+ L6+ ALL2- y2 U3+ R1- D2+ L4- ALL1+",
    skewb: "R U' L B' R'",
    sq1: "(1,0)/ (-1,2)/ (3,-3)/",
    "333mbf": "R U F",
    fto: "R BL U' D L'",
    mirror: "R U F",
};

describe("drawScramble", () => {
    it.each(Object.entries(SCRAMBLES))(
        "draws a scramble for %s",
        async (eventId, scramble) => {
            const image = await drawScramble(scramble, eventId);

            expect(image?.getAttribute("aria-label")).toBe("Scrambled puzzle");
        }
    );

    it("draws nothing for an event without a known puzzle", async () => {
        expect(await drawScramble("R U F", "unknown")).toBeNull();
    });

    it("draws nothing for several Multi-Blind cubes at once", async () => {
        expect(await drawScramble("R U F\nL D B", "333mbf")).toBeNull();
    });

    it("refuses a scramble it can't read", async () => {
        await expect(drawScramble("R U (", "333")).rejects.toThrow();
    });
});
