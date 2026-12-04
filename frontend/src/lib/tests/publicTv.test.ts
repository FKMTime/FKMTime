import { describe, expect, it } from "vitest";

import {
    fitGrid,
    getFollowedH2hRoundId,
    getLivePageCount,
    getLiveSlides,
    getStationPage,
    getTvH2hRounds,
    getTvSlides,
    getTvZoom,
    stepSlide,
} from "@/lib/publicTv";
import { buildView, withMatch } from "@/lib/tests/h2hPublicFixtures";

describe("public TV view", () => {
    it("starts with live solving, then each round in progress", () => {
        expect(getTvSlides(["333-r1", "pyram-r1"])).toEqual([
            { type: "live", page: 0 },
            { type: "results", roundId: "333-r1" },
            { type: "results", roundId: "pyram-r1" },
        ]);
        expect(getTvSlides([])).toEqual([{ type: "live", page: 0 }]);
    });

    it("leads with a head-to-head round's bracket between its matches", () => {
        expect(
            getTvSlides(
                ["333-r1", "333oh-r2"],
                [{ roundId: "333oh-r2", playingMatchNumbers: [] }]
            )
        ).toEqual([
            { type: "h2hBracket", roundId: "333oh-r2" },
            { type: "live", page: 0 },
            { type: "results", roundId: "333-r1" },
        ]);
    });

    it("replaces the rotation with the scoreboard while a match is played", () => {
        expect(
            getTvSlides(
                ["333-r1", "333oh-r2"],
                [{ roundId: "333oh-r2", playingMatchNumbers: [5] }]
            )
        ).toEqual([{ type: "h2hMatch", roundId: "333oh-r2", matchNumber: 5 }]);
        // Two matches at once take turns
        expect(
            getTvSlides(
                ["333oh-r2"],
                [{ roundId: "333oh-r2", playingMatchNumbers: [1, 2] }]
            )
        ).toEqual([
            { type: "h2hMatch", roundId: "333oh-r2", matchNumber: 1 },
            { type: "h2hMatch", roundId: "333oh-r2", matchNumber: 2 },
        ]);
    });

    it("never shows a head-to-head round as results, even before its bracket loads", () => {
        // Not loaded, failed or not created yet: the bracket slide waits
        const rounds = getTvH2hRounds("333oh-r2", undefined);
        expect(rounds).toEqual([
            { roundId: "333oh-r2", playingMatchNumbers: [] },
        ]);
        expect(getTvSlides(["333-r1", "333oh-r2"], rounds)).toEqual([
            { type: "h2hBracket", roundId: "333oh-r2" },
            { type: "live", page: 0 },
            { type: "results", roundId: "333-r1" },
        ]);
        expect(getTvH2hRounds(null, undefined)).toEqual([]);
    });

    it("leaves out a second head-to-head round rather than rank it as results", () => {
        expect(
            getTvSlides(
                ["333oh-r2", "222-r3", "333-r1"],
                getTvH2hRounds("333oh-r2", undefined),
                ["333oh-r2", "222-r3"]
            )
        ).toEqual([
            { type: "h2hBracket", roundId: "333oh-r2" },
            { type: "live", page: 0 },
            { type: "results", roundId: "333-r1" },
        ]);
    });

    it("follows the first head-to-head round in competition order, whatever the rooms' order", () => {
        const h2h = ["333oh-r2", "222-r3"];
        expect(getFollowedH2hRoundId(["222-r3", "333oh-r2"], h2h)).toBe(
            "333oh-r2"
        );
        expect(getFollowedH2hRoundId(["333oh-r2", "222-r3"], h2h)).toBe(
            "333oh-r2"
        );
        expect(getFollowedH2hRoundId(["333-r1"], h2h)).toBeNull();
    });

    it("takes the playing matches from the round's own bracket", () => {
        const view = withMatch(buildView(4), 2, { status: "IN_PROGRESS" });
        expect(getTvH2hRounds(view.roundId, view)).toEqual([
            { roundId: view.roundId, playingMatchNumbers: [2] },
        ]);
        // Another round's bracket, still in the cache: nothing is playing
        expect(getTvH2hRounds("444-r2", view)).toEqual([
            { roundId: "444-r2", playingMatchNumbers: [] },
        ]);
    });

    it("steps through slides and wraps around both ways", () => {
        expect(stepSlide(0, 3)).toBe(1);
        expect(stepSlide(2, 3)).toBe(0);
        expect(stepSlide(0, 3, -1)).toBe(2);
        // A round finished and the list shrank under the current index
        expect(stepSlide(4, 2)).toBe(1);
        expect(stepSlide(0, 0)).toBe(0);
    });

    it("scales the stage up with the screen, never down", () => {
        expect(getTvZoom(1920, 1080)).toBe(1.5);
        expect(getTvZoom(3840, 2160)).toBe(3);
        // A smaller screen scales the stage down rather than scrolling
        expect(getTvZoom(1024, 768)).toBe(0.8);
        // Limited by the shorter side on unusual aspect ratios
        expect(getTvZoom(2560, 720)).toBe(1);
    });

    describe("paging the stations past 16 (SPEC-017)", () => {
        it("keeps up to 16 stations on one page", () => {
            expect(getLivePageCount(0)).toBe(1);
            expect(getLivePageCount(16)).toBe(1);
            expect(getLivePageCount(17)).toBe(2);
            expect(getLivePageCount(33)).toBe(3);
        });

        it("splits the stations evenly, so cards keep their size", () => {
            const stations = Array.from({ length: 17 }, (_, i) => i + 1);
            expect(getStationPage(stations, 0, 2)).toHaveLength(9);
            expect(getStationPage(stations, 1, 2)).toEqual([
                10, 11, 12, 13, 14, 15, 16, 17,
            ]);
            expect(getStationPage(stations, 0, 1)).toHaveLength(17);
        });

        it("gives live solving a slide per page, ahead of the results", () => {
            expect(getTvSlides(["333-r1"], [], [], 2)).toEqual([
                { type: "live", page: 0 },
                { type: "live", page: 1 },
                { type: "results", roundId: "333-r1" },
            ]);
            expect(getLiveSlides(2)).toEqual([
                { type: "live", page: 0 },
                { type: "live", page: 1 },
            ]);
        });
    });

    describe("the live solving grid (SPEC-017)", () => {
        const card = { width: 380, height: 210 };
        const area = { width: 1240, height: 680, gap: 12 };

        it("puts 16 stations in 4 columns and 4 rows", () => {
            expect(fitGrid(16, card, area)).toMatchObject({
                cols: 4,
                rows: 4,
            });
        });

        it("puts 8 stations in a 3 by 3 grid with larger cards", () => {
            const eight = fitGrid(8, card, area);
            expect(eight).toMatchObject({ cols: 3, rows: 3 });
            expect(eight.cardWidth).toBeGreaterThan(
                fitGrid(16, card, area).cardWidth
            );
        });

        it("keeps the cards' shape and fits them in the area", () => {
            for (const count of [1, 4, 8, 16, 24]) {
                const grid = fitGrid(count, card, area);
                expect(grid.cardWidth / grid.cardHeight).toBeCloseTo(380 / 210);
                expect(
                    grid.cols * grid.cardWidth + (grid.cols - 1) * area.gap
                ).toBeLessThanOrEqual(area.width + 0.001);
                expect(
                    grid.rows * grid.cardHeight + (grid.rows - 1) * area.gap
                ).toBeLessThanOrEqual(area.height + 0.001);
                expect(grid.cols * grid.rows).toBeGreaterThanOrEqual(count);
            }
        });

        it("stops a lone station's card from filling the screen", () => {
            expect(fitGrid(1, card, area).cardWidth).toBe(380 * 1.6);
        });
    });
});
