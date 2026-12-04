import { DNF_VALUE } from "@/lib/constants";
import { getForecast } from "@/lib/liveForecast";

describe("live solving forecast (SPEC-017)", () => {
    it("has nothing to say before the third solve", () => {
        expect(getForecast("a", [1210, 1030])).toEqual({ kind: "none" });
    });

    it("projects the mean of three solves", () => {
        expect(getForecast("a", [1210, 1030, 990])).toEqual({
            kind: "projected",
            value: 1077,
        });
    });

    it("drops one DNF from the projection, as the average would", () => {
        expect(getForecast("a", [1290, DNF_VALUE, 1175])).toEqual({
            kind: "projected",
            value: 1233,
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
