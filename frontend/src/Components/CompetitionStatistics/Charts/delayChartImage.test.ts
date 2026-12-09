import { describe, expect, it } from "vitest";

import { RoundStatistics } from "@/lib/interfaces";

import { delayChartSvg } from "./delayChartImage";

const round = (roundName: string, delay: number | string): RoundStatistics =>
    ({
        roundId: roundName,
        roundName,
        delayInMinutes: delay,
    }) as RoundStatistics;

const parse = (svg: string) =>
    new DOMParser().parseFromString(svg, "image/svg+xml");

const texts = (doc: Document) =>
    [...doc.querySelectorAll("text")].map((t) => t.textContent);

describe("delayChartSvg", () => {
    it("draws a white 16:9 chart with the title and every round", () => {
        const doc = parse(
            delayChartSvg({
                title: "Delay for 18/04/2026",
                subtitle: "Example Open 2026",
                rounds: [
                    round("3x3 R1", 0),
                    round("2x2 R1", "7.00"),
                    round("Skewb R1", -3),
                ],
            })
        );
        const svg = doc.documentElement;
        expect(svg.getAttribute("width")).toBe("1920");
        expect(svg.getAttribute("height")).toBe("1080");
        expect(doc.querySelector("rect")?.getAttribute("fill")).toBe("#ffffff");
        expect(texts(doc)).toEqual(
            expect.arrayContaining([
                "Delay for 18/04/2026",
                "Example Open 2026",
                "3x3 R1",
                "2x2 R1",
                "Skewb R1",
                "7 min",
                "-3 min",
                "-5 min",
                "10 min",
            ])
        );
        expect(doc.querySelectorAll("circle")).toHaveLength(3);
    });

    it("carries the logo, in colours that need no stylesheet", () => {
        const svg = delayChartSvg({ title: "Delay", subtitle: "", rounds: [] });
        const logo = parse(svg).querySelector("svg svg");
        expect(logo?.getAttribute("viewBox")).toBe("26 50 476 202");
        expect(svg).not.toContain("currentColor");
    });

    it("slants round names that would not fit side by side", () => {
        const rounds = Array.from({ length: 30 }, (_, i) =>
            round(`Clock Final ${i}`, i)
        );
        const doc = parse(
            delayChartSvg({ title: "Delay", subtitle: "", rounds })
        );
        const label = [...doc.querySelectorAll("text")].find(
            (t) => t.textContent === "Clock Final 0"
        );
        expect(label?.getAttribute("transform")).toMatch(/^rotate\(-35 /);
        // Too narrow for a value over every dot
        expect(texts(doc)).not.toContain("29 min");
    });

    it("skips rounds without a delay and escapes names", () => {
        const doc = parse(
            delayChartSvg({
                title: "A & B",
                subtitle: "",
                rounds: [round("<R1>", 2), round("R2", "")],
            })
        );
        expect(texts(doc)).toEqual(expect.arrayContaining(["A & B", "<R1>"]));
        expect(doc.querySelectorAll("circle")).toHaveLength(1);
    });
});
