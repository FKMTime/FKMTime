import { afterEach, describe, expect, it } from "vitest";

import { getSubmissionPlatformName } from "./utils";

describe("getSubmissionPlatformName", () => {
    it("names WCA Live when official results go there", () => {
        expect(getSubmissionPlatformName("333", "WCA_LIVE")).toBe("WCA Live");
    });

    it("names WCA Integrated Live Results when official results go there", () => {
        expect(getSubmissionPlatformName("333", "WCA_INTEGRATED_LIVE")).toBe(
            "WCA Integrated Live Results"
        );
    });

    it.each(["NONE", undefined] as const)(
        "names nothing for official events when the destination is %s",
        (destination) => {
            expect(getSubmissionPlatformName("333", destination)).toBeNull();
        }
    );

    afterEach(() => localStorage.clear());

    it.each(["WCA_LIVE", "WCA_INTEGRATED_LIVE", "NONE", undefined] as const)(
        "names Cubing Contests for unofficial events with destination %s",
        (destination) => {
            // The panel keeps the events list, with the unofficial flag, here
            localStorage.setItem(
                "fkmtime-events",
                JSON.stringify([{ id: "mirror", isUnofficial: true }])
            );
            expect(getSubmissionPlatformName("mirror", destination)).toBe(
                "Cubing Contests"
            );
        }
    );
});
