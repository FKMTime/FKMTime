import { describe, expect, it } from "vitest";

import { TvSlide } from "../publicTv";
import {
    defaultProgram,
    describeProgram,
    offlineFor,
    Program,
    programSlides,
    SLIDE_TYPES,
    slideDuration,
    usesSlide,
} from "../screens";

const all: TvSlide[] = [
    { type: "h2hBracket", roundId: "333-r3" },
    { type: "live", page: 0 },
    { type: "results", roundId: "222-r1" },
];

const rotation = (enabled: string[], seconds = 15): Program => ({
    kind: "rotation",
    slides: SLIDE_TYPES.map((type) => ({
        type,
        enabled: enabled.includes(type),
        seconds,
    })),
});

describe("programSlides", () => {
    it("adds the venue slides switched on that have something to show", () => {
        expect(
            programSlides(rotation(["results", "schedule", "volunteers"]), {
                all,
                h2hRounds: [],
                livePages: 1,
                venue: ["schedule", "nowNext"],
            })
        ).toEqual([
            { type: "results", roundId: "222-r1" },
            { type: "schedule" },
        ]);
    });

    it("keeps a pinned venue slide up with nothing to show", () => {
        expect(
            programSlides(
                { kind: "pinned", slide: { type: "volunteers" } },
                { all, h2hRounds: [], livePages: 1, venue: [] }
            )
        ).toEqual([{ type: "volunteers" }]);
        expect(
            usesSlide(
                { kind: "pinned", slide: { type: "volunteers" } },
                "volunteers"
            )
        ).toBe(true);
    });

    it("keeps the slides a rotation has switched on", () => {
        expect(
            programSlides(rotation(["results"]), {
                all,
                h2hRounds: [],
                livePages: 1,
            })
        ).toEqual([{ type: "results", roundId: "222-r1" }]);
        expect(
            programSlides(defaultProgram(), {
                all,
                h2hRounds: [],
                livePages: 1,
            })
        ).toEqual(all);
    });

    it("falls back to live solving when nothing switched on has a slide", () => {
        expect(
            programSlides(rotation(["h2h"]), {
                all: [{ type: "live", page: 0 }],
                h2hRounds: [],
                livePages: 2,
            })
        ).toEqual([
            { type: "live", page: 0 },
            { type: "live", page: 1 },
        ]);
    });

    it("pins a round's results, even one not in progress", () => {
        expect(
            programSlides(
                {
                    kind: "pinned",
                    slide: { type: "results", roundId: "444-r1" },
                },
                { all, h2hRounds: [], livePages: 1 }
            )
        ).toEqual([{ type: "results", roundId: "444-r1" }]);
    });

    it("pins head-to-head: the matches being played, else the bracket", () => {
        const pinned: Program = {
            kind: "pinned",
            slide: { type: "h2h", roundId: "333-r3" },
        };
        expect(
            programSlides(pinned, { all, h2hRounds: [], livePages: 1 })
        ).toEqual([{ type: "h2hBracket", roundId: "333-r3" }]);
        expect(
            programSlides(pinned, {
                all,
                h2hRounds: [{ roundId: "333-r3", playingMatchNumbers: [4] }],
                livePages: 1,
            })
        ).toEqual([{ type: "h2hMatch", roundId: "333-r3", matchNumber: 4 }]);
    });

    it("has no slides for a message or the clock", () => {
        expect(
            programSlides(
                { kind: "blank" },
                { all, h2hRounds: [], livePages: 1 }
            )
        ).toEqual([]);
    });
});

describe("slideDuration", () => {
    it("uses the rotation's seconds for the slide's type", () => {
        expect(
            slideDuration(rotation(["live"], 40), { type: "live", page: 0 })
        ).toBe(40_000);
    });
});

describe("describeProgram", () => {
    it("names rounds, never codes", () => {
        expect(
            describeProgram({
                kind: "pinned",
                slide: { type: "results", roundId: "333-r1" },
            })
        ).toBe("Results: 3x3x3 Cube, Round 1");
        expect(describeProgram(rotation(["live", "results"]))).toBe(
            "Live solving, Results"
        );
        expect(describeProgram(defaultProgram())).toBe(
            "Live solving, Results, Head-to-head"
        );
        expect(describeProgram(rotation([...SLIDE_TYPES]))).toBe(
            "All slides in turn"
        );
        expect(
            describeProgram({ kind: "pinned", slide: { type: "schedule" } })
        ).toBe("Schedule only");
    });
});

describe("offlineFor", () => {
    const now = new Date("2026-12-13T12:00:00Z").getTime();
    it("counts minutes and hours", () => {
        expect(offlineFor("2026-12-13T11:55:00Z", now)).toBe(
            "Offline for 5 min"
        );
        expect(offlineFor("2026-12-13T10:30:00Z", now)).toBe(
            "Offline for 1 h 30 min"
        );
        expect(offlineFor(null, now)).toBe("Never connected");
    });
});
