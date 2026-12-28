import { describe, expect, it } from "vitest";

import { TvSlide } from "../publicTv";
import {
    changeSlide,
    defaultProgram,
    describeProgram,
    offlineFor,
    pinSlide,
    previewProgram,
    Program,
    programChoice,
    programSlides,
    ScreenView,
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

    it.each([
        { kind: "blank" },
        { kind: "message", text: "Lunch", subtitle: null },
    ] as const)("has no slides for $kind", (program) => {
        expect(
            programSlides(program, { all, h2hRounds: [], livePages: 1 })
        ).toEqual([]);
    });
});

describe("slideDuration", () => {
    it("uses the rotation's seconds for the slide's type", () => {
        const program: Program = {
            kind: "rotation",
            slides: [
                { type: "live", enabled: true, seconds: 10 },
                { type: "results", enabled: true, seconds: 40 },
            ],
        };
        expect(slideDuration(program, { type: "live", page: 0 })).toBe(10_000);
        expect(
            slideDuration(program, { type: "results", roundId: "222-r1" })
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

describe("previewProgram", () => {
    const screen = (
        program: Program,
        showing: NonNullable<ScreenView["status"]>["showing"]
    ): ScreenView => ({
        id: "screen-1",
        name: "TV by the stage",
        roomId: null,
        roomName: null,
        program,
        theme: "light",
        soundEnabled: false,
        volume: 70,
        announcements: true,
        sceneOverride: false,
        online: true,
        lastSeenAt: null,
        status: { showing, soundAllowed: true, size: null },
    });

    it("holds the slide a rotating screen shows now", () => {
        expect(
            previewProgram(
                screen(defaultProgram(), { kind: "results", roundId: "333-r1" })
            )
        ).toEqual({
            kind: "pinned",
            slide: { type: "results", roundId: "333-r1", topOnly: false },
        });
        expect(
            previewProgram(screen(defaultProgram(), { kind: "nowNext" }))
        ).toEqual({ kind: "pinned", slide: { type: "nowNext" } });
    });

    it("shows the clock and messages as the screen does", () => {
        expect(
            previewProgram(screen(defaultProgram(), { kind: "blank" }))
        ).toEqual({ kind: "blank" });
        const message: Program = {
            kind: "message",
            text: "Lunch",
            subtitle: "Back at 13:00",
        };
        expect(
            previewProgram(screen(message, { kind: "message", text: "Lunch" }))
        ).toBe(message);
    });

    it("falls back to the program before the screen reports anything", () => {
        const program = defaultProgram();
        expect(previewProgram(screen(program, null))).toBe(program);
        expect(previewProgram(screen(program, { kind: "announcement" }))).toBe(
            program
        );
    });
});

describe("pinSlide", () => {
    it("holds a venue slide", () => {
        expect(pinSlide(defaultProgram(), "schedule")).toEqual({
            kind: "pinned",
            slide: { type: "schedule" },
        });
    });

    it("follows the round picked", () => {
        expect(pinSlide({ kind: "blank" }, "h2h", "333-r3")).toEqual({
            kind: "pinned",
            slide: { type: "h2h", roundId: "333-r3" },
        });
    });

    it("keeps results to their first page when they already were", () => {
        const topOnly: Program = {
            kind: "pinned",
            slide: { type: "results", roundId: "222-r1", topOnly: true },
        };
        expect(pinSlide(topOnly, "results", "333-r1")).toEqual({
            kind: "pinned",
            slide: { type: "results", roundId: "333-r1", topOnly: true },
        });
        expect(pinSlide({ kind: "blank" }, "results", "333-r1")).toEqual({
            kind: "pinned",
            slide: { type: "results", roundId: "333-r1" },
        });
    });
});

describe("programChoice", () => {
    it("tells rounds of the same slide apart", () => {
        expect(
            programChoice(pinSlide(defaultProgram(), "results", "333-r1"))
        ).toBe("results:333-r1");
        expect(programChoice(pinSlide(defaultProgram(), "live"))).toBe("live");
        expect(programChoice(rotation(["live"]))).toBe("rotation");
        expect(programChoice({ kind: "blank" })).toBe("blank");
    });
});

describe("changeSlide", () => {
    it("adds a slide the rotation doesn't list yet, in turn order", () => {
        const slides = changeSlide(
            [{ type: "schedule", enabled: true, seconds: 20 }],
            "live",
            { enabled: true }
        );
        expect(slides.map((slide) => slide.type)).toEqual([...SLIDE_TYPES]);
        expect(slides.find((slide) => slide.type === "live")).toEqual({
            type: "live",
            enabled: true,
            seconds: 15,
        });
        expect(slides.find((slide) => slide.type === "schedule")?.seconds).toBe(
            20
        );
    });
});
