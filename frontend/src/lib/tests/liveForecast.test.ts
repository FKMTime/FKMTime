import { DNF_VALUE } from "@/lib/constants";
import { getForecast, projectedAverage } from "@/lib/liveForecast";

describe("live solving forecast (SPEC-017)", () => {
    it("has nothing to say before the third solve", () => {
        expect(getForecast("a", [1210, 1030])).toEqual({ kind: "none" });
    });

    it("projects the median of three solves, as WCA Live does", () => {
        expect(getForecast("a", [1210, 1030, 990])).toEqual({
            kind: "projected",
            value: 1030,
        });
    });

    it("counts one DNF of three as the slowest solve", () => {
        expect(getForecast("a", [1290, DNF_VALUE, 1175])).toEqual({
            kind: "projected",
            value: 1290,
        });
    });

    it("projects a DNF after two DNFs", () => {
        expect(getForecast("a", [1290, DNF_VALUE, DNF_VALUE])).toEqual({
            kind: "projected",
            value: DNF_VALUE,
        });
    });

    it("gives the best and worst possible average after four", () => {
        expect(getForecast("a", [1210, 1030, 990, 1105])).toEqual({
            kind: "range",
            best: 1042,
            worst: 1115,
        });
    });

    it("gives a DNF best after two DNFs in four", () => {
        expect(
            getForecast("a", [990, DNF_VALUE, 1030, DNF_VALUE])
        ).toMatchObject({ best: DNF_VALUE, worst: DNF_VALUE });
    });

    it("gives the average once all five are in", () => {
        expect(getForecast("a", [1210, 1030, 990, 1105, 1400])).toEqual({
            kind: "final",
            value: 1115,
        });
    });

    it("gives the mean of a Mo3 round, DNF with any DNF", () => {
        expect(getForecast("m", [3010, 2950, 3100])).toEqual({
            kind: "final",
            value: 3020,
        });
        expect(getForecast("m", [3010, DNF_VALUE, 3100])).toEqual({
            kind: "final",
            value: DNF_VALUE,
        });
    });

    it("projects the mean of the first two solves of a Mo3", () => {
        expect(getForecast("m", [3010])).toEqual({ kind: "none" });
        // (30.10 + 29.55) / 2 = 29.825, rounded to the centisecond
        expect(getForecast("m", [3010, 2955])).toEqual({
            kind: "projected",
            value: 2983,
        });
    });

    it("projects a DNF mean after one DNF in a Mo3, as nothing is dropped", () => {
        expect(getForecast("m", [3010, DNF_VALUE])).toEqual({
            kind: "projected",
            value: DNF_VALUE,
        });
        expect(getForecast("m", [-2, 3010])).toEqual({
            kind: "projected",
            value: DNF_VALUE,
        });
    });

    it("has no forecast for a best-of round", () => {
        expect(getForecast("3", [9876, DNF_VALUE, 8765])).toEqual({
            kind: "none",
        });
    });
});

describe("the average so far", () => {
    it("is missing before the first solve", () => {
        expect(projectedAverage("a", [])).toBeNull();
    });

    it("keeps what an average of 5 would keep", () => {
        expect(projectedAverage("a", [1210])).toBe(1210);
        expect(projectedAverage("a", [1210, 1030])).toBe(1120);
        expect(projectedAverage("a", [800, 850, 1400])).toBe(850);
        expect(projectedAverage("a", [1210, 1030, 990, 1105])).toBe(1068);
        expect(projectedAverage("a", [1210, 1030, 990, 1105, 1400])).toBe(1115);
    });

    it("is a DNF only when a DNF counts", () => {
        expect(projectedAverage("a", [1210, DNF_VALUE])).toBe(DNF_VALUE);
        expect(projectedAverage("a", [1210, DNF_VALUE, 1030, 990])).toBe(1120);
        expect(projectedAverage("a", [DNF_VALUE, -2, 1030, 990])).toBe(
            DNF_VALUE
        );
        expect(projectedAverage("m", [3010, DNF_VALUE])).toBe(DNF_VALUE);
    });

    it("rounds to the second over 10 minutes", () => {
        expect(projectedAverage("m", [60130, 60140])).toBe(60100);
    });
});
