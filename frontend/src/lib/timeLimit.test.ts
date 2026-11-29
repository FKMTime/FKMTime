import { describe, expect, it } from "vitest";

import { DNF_VALUE, DNS_VALUE } from "./constants";
import { isOverTimeLimit } from "./timeLimit";

const tenSeconds = { centiseconds: 1000, cumulativeRoundIds: [] };

describe("isOverTimeLimit", () => {
    it("is over only past the limit", () => {
        expect(isOverTimeLimit(1000, 0, tenSeconds)).toBe(false);
        expect(isOverTimeLimit(1001, 0, tenSeconds)).toBe(true);
    });

    it("counts a +2 towards the limit", () => {
        expect(isOverTimeLimit(850, 2, tenSeconds)).toBe(true);
    });

    it("leaves DNF, DNS and rounds without a limit alone", () => {
        expect(isOverTimeLimit(5000, DNF_VALUE, tenSeconds)).toBe(false);
        expect(isOverTimeLimit(5000, DNS_VALUE, tenSeconds)).toBe(false);
        expect(isOverTimeLimit(5000, 0, null)).toBe(false);
    });
});
