import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { activityCodeToName } from "./activities";

const storeEvents = () =>
    localStorage.setItem(
        "fkmtime-events",
        JSON.stringify([
            { id: "333", name: "3x3x3 Cube", shortName: "3x3" },
            {
                id: "fto",
                name: "Face Turning Octahedron",
                shortName: "FTO",
            },
        ])
    );

describe("activityCodeToName", () => {
    beforeEach(storeEvents);
    afterEach(() => localStorage.clear());

    it("names an official event the WCA helpers know", () => {
        expect(activityCodeToName("333-r1-g2")).toBe(
            "3x3x3 Cube, Round 1, Group 2"
        );
    });

    it("names an official event the WCA helpers don't know yet", () => {
        expect(activityCodeToName("fto-r2-g1")).toBe(
            "Face Turning Octahedron, Round 2, Group 1"
        );
    });

    it("shortens the name of an event the WCA helpers don't know yet", () => {
        expect(activityCodeToName("fto-r2-g1", true, true, true)).toBe(
            "FTO, R2, G1"
        );
    });

    it("falls back to the event id before the events are loaded", () => {
        localStorage.clear();
        expect(activityCodeToName("fto-r1")).toBe("fto, Round 1");
    });

    it("gives back what isn't an activity code", () => {
        expect(activityCodeToName("invalid-id")).toBe("invalid-id");
        expect(activityCodeToName("333-foo", true)).toBe("333-foo");
    });
});
