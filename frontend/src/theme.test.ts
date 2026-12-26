import { describe, expect, it } from "vitest";

import css from "./index.css?raw";

/** The variables of one theme's block, `var()` references followed. */
function readTheme(selector: ":root" | ".dark") {
    const start = css.search(
        selector === ":root"
            ? /^ {4}:root,\n {4}\.light \{/m
            : /^ {4}\.dark \{/m
    );
    const block = css.slice(start, css.indexOf("\n    }", start));
    const raw = new Map(
        [...block.matchAll(/--([\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]])
    );
    return (name: string): string => {
        let value = raw.get(name);
        for (let ref; (ref = value?.match(/^var\(--([\w-]+)\)$/));) {
            value = raw.get(ref[1]);
        }
        if (!value) throw new Error(`No --${name} in ${selector}`);
        return value;
    };
}

type Rgb = [number, number, number];

function toRgb(channels: string): Rgb {
    const [h, s, l] = channels.split(" ").map((part) => parseFloat(part));
    const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
    const channel = (n: number) => {
        const k = (n + h / 30) % 12;
        return l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [channel(0), channel(8), channel(4)].map((value) =>
        Math.round(value * 255)
    ) as Rgb;
}

const toHex = (channels: string) =>
    `#${toRgb(channels)
        .map((value) => value.toString(16).padStart(2, "0"))
        .join("")}`;

function luminance(rgb: Rgb) {
    const [r, g, b] = rgb.map((value) => {
        const c = value / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast of two colours. */
function contrast(a: string, b: string) {
    const [dark, light] = [luminance(toRgb(a)), luminance(toRgb(b))].sort(
        (x, y) => x - y
    );
    return (light + 0.05) / (dark + 0.05);
}

/** Each colour of text with the backgrounds it is written on. */
const TEXT_ON: [text: string, backgrounds: string[]][] = [
    [
        "foreground",
        [
            "background",
            "card",
            "secondary",
            "accent",
            "primary-soft",
            "segment",
        ],
    ],
    [
        "muted-foreground",
        ["background", "card", "secondary", "accent", "primary-soft"],
    ],
    ["faint", ["background", "card"]],
    ["primary-text", ["background", "card", "accent", "primary-soft"]],
    ["success-text", ["background", "card", "secondary"]],
    ["destructive", ["background", "card", "destructive-soft"]],
    ["warning", ["background", "card", "warning-soft"]],
    ["primary-foreground", ["primary"]],
    ["success-foreground", ["success"]],
    ["destructive-foreground", ["destructive"]],
];

describe("shared colours (SPEC-030)", () => {
    it.each([":root", ".dark"] as const)(
        "%s has the shared navy and green",
        (selector) => {
            const theme = readTheme(selector);
            expect(toHex(theme("primary"))).toBe("#1e3c7c");
            expect(toHex(theme("success"))).toBe("#146934");
        }
    );

    it("uses the app's dark surfaces", () => {
        const theme = readTheme(".dark");
        expect(toHex(theme("background"))).toBe("#0f1217");
        expect(toHex(theme("card"))).toBe("#171b22");
        expect(toHex(theme("secondary"))).toBe("#1d222b");
    });

    it("the light theme has the shared tint and red", () => {
        const theme = readTheme(":root");
        expect(toHex(theme("primary-soft"))).toBe("#e7ecf6");
        expect(toHex(theme("destructive"))).toBe("#b21a22");
    });

    it("the selected segment is raised from its control", () => {
        for (const selector of [":root", ".dark"] as const) {
            const theme = readTheme(selector);
            expect(luminance(toRgb(theme("segment")))).toBeGreaterThan(
                luminance(toRgb(theme("secondary")))
            );
        }
    });

    describe.each([":root", ".dark"] as const)("%s text", (selector) => {
        const theme = readTheme(selector);
        it.each(
            TEXT_ON.flatMap(([text, backgrounds]) =>
                backgrounds.map((background) => [text, background])
            )
        )("%s on %s is at least 4.5 to 1", (text, background) => {
            expect(
                contrast(theme(text), theme(background))
            ).toBeGreaterThanOrEqual(4.5);
        });
    });
});
