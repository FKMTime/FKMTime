import logoSvg from "@/assets/logo.svg?raw";
import { RoundStatistics } from "@/lib/interfaces";

import { delayAxisTicks } from "./delayAxisTicks";

/** Full HD, so the image fills a typical screen or projector without scaling */
export const DELAY_IMAGE_WIDTH = 1920;
export const DELAY_IMAGE_HEIGHT = 1080;

// Light colours whatever theme the panel is in: the image is for sharing
const COLORS = {
    background: "#ffffff",
    text: "#111827",
    muted: "#6b7280",
    grid: "#e5e7eb",
    zero: "#9ca3af",
    line: "hsl(224, 70%, 49%)",
};
const FONT = "Public Sans, Helvetica Neue, Arial, sans-serif";

const PADDING = 80;
/** The logo's own viewBox is 476 × 202 */
const LOGO_HEIGHT = 56;
const LOGO_WIDTH = (LOGO_HEIGHT * 476) / 202;
const BADGE_PADDING_X = 18;
const BADGE_PADDING_Y = 12;

/**
 * The FKMTime logo at the top right, level with the title. Its red and
 * yellow lettering is made for a dark background, so it sits on a dark
 * badge, with the stopwatch in white.
 */
const logo = (right: number) => {
    const width = LOGO_WIDTH + 2 * BADGE_PADDING_X;
    const height = LOGO_HEIGHT + 2 * BADGE_PADDING_Y;
    const x = right - width;
    const y = PADDING - 8;
    return (
        `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="16" fill="${COLORS.text}" />` +
        logoSvg
            .replace(
                "<svg ",
                `<svg x="${x + BADGE_PADDING_X}" y="${y + BADGE_PADDING_Y}" width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}" `
            )
            .replace(/currentColor/g, COLORS.background)
    );
};
const PLOT_TOP = 250;
const AXIS_FONT = 22;
const VALUE_FONT = 20;
/** Average glyph width of the font, as a share of its size */
const CHAR_WIDTH = 0.58;
const LABEL_ANGLE = 35;

const escapeXml = (text: string) =>
    text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

const textWidth = (text: string, fontSize: number) =>
    text.length * fontSize * CHAR_WIDTH;

interface DelayChartImageInput {
    title: string;
    subtitle: string;
    rounds: RoundStatistics[];
}

/**
 * The delay chart drawn on its own, white and 16:9, with every round on
 * the X axis: round names slant when they would not fit side by side.
 */
export const delayChartSvg = ({
    title,
    subtitle,
    rounds,
}: DelayChartImageInput) => {
    const delays = rounds.map(({ delayInMinutes: raw }) => {
        // The backend sends delays as strings ("-5.00")
        const delay =
            raw === null || raw === undefined || String(raw) === ""
                ? NaN
                : Number(raw);
        return Number.isFinite(delay) ? delay : null;
    });
    const ticks = delayAxisTicks(rounds.map((r) => r.delayInMinutes));
    // A day without any delay still gets an axis with some height
    if (ticks.length === 1) ticks.push(ticks[0] + 5);
    const minTick = ticks[0];
    const maxTick = ticks[ticks.length - 1];
    const tickLabels = ticks.map((t) => `${t} min`);

    const axisLeft =
        PADDING +
        Math.max(...tickLabels.map((l) => textWidth(l, AXIS_FONT))) +
        24;
    const right = DELAY_IMAGE_WIDTH - PADDING;
    const slotFrom = (from: number) =>
        (right - from) / Math.max(rounds.length, 1);

    const names = rounds.map((r) => r.roundName);
    const longestName = Math.max(
        0,
        ...names.map((n) => textWidth(n, AXIS_FONT))
    );
    const slanted = longestName > slotFrom(axisLeft) - 16;
    const angle = (LABEL_ANGLE * Math.PI) / 180;
    // A slanted name reaches left of its round: keep the first one in the image
    const left = slanted
        ? Math.max(axisLeft, 40 + longestName * Math.cos(angle))
        : axisLeft;
    const slot = slotFrom(left);
    const labelSpace = slanted
        ? Math.min(longestName * Math.sin(angle) + 48, 260)
        : 56;
    // Room under the plot for the round names and the footer
    const bottom = DELAY_IMAGE_HEIGHT - PADDING - labelSpace;

    const xOf = (index: number) => left + slot * (index + 0.5);
    const yOf = (delay: number) =>
        bottom -
        ((delay - minTick) / (maxTick - minTick)) * (bottom - PLOT_TOP);

    const grid = ticks
        .map((tick, i) => {
            const y = yOf(tick);
            return [
                `<line x1="${left}" x2="${right}" y1="${y}" y2="${y}" stroke="${tick === 0 ? COLORS.zero : COLORS.grid}" stroke-width="2" />`,
                `<text x="${left - 24}" y="${y}" text-anchor="end" dominant-baseline="middle" font-size="${AXIS_FONT}" fill="${COLORS.muted}">${escapeXml(tickLabels[i])}</text>`,
            ].join("");
        })
        .join("");

    const roundLabels = names
        .map((name, i) => {
            const x = xOf(i);
            const y = bottom + 40;
            return slanted
                ? `<text x="${x}" y="${y}" text-anchor="end" transform="rotate(-${LABEL_ANGLE} ${x} ${y})" font-size="${AXIS_FONT}" fill="${COLORS.text}">${escapeXml(name)}</text>`
                : `<text x="${x}" y="${y}" text-anchor="middle" font-size="${AXIS_FONT}" fill="${COLORS.text}">${escapeXml(name)}</text>`;
        })
        .join("");

    const points = delays.flatMap((delay, i) =>
        delay === null ? [] : [{ x: xOf(i), y: yOf(delay), delay }]
    );
    const line = points.length
        ? `<polyline points="${points.map((p) => `${p.x},${p.y}`).join(" ")}" fill="none" stroke="${COLORS.line}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" />`
        : "";
    // Values only where they fit, so they never run into each other
    const showValues = slot >= textWidth("-120 min", VALUE_FONT) + 8;
    const dots = points
        .map(
            (p) =>
                `<circle cx="${p.x}" cy="${p.y}" r="8" fill="${COLORS.background}" stroke="${COLORS.line}" stroke-width="4" />`
        )
        .join("");
    // Under the dot at a dip, above it otherwise, so the line stays clear.
    // A white halo keeps the value readable where the line still crosses it.
    const values = showValues
        ? points
              .map((p, i) => {
                  const neighbours = [points[i - 1], points[i + 1]].filter(
                      Boolean
                  );
                  const isDip =
                      neighbours.length > 0 &&
                      neighbours.every((n) => n.y < p.y);
                  const below = p.y + 40;
                  // Never into the round names under the plot
                  const y = isDip && below < bottom - 8 ? below : p.y - 22;
                  return `<text x="${p.x}" y="${y}" text-anchor="middle" font-size="${VALUE_FONT}" font-weight="600" fill="${COLORS.text}" stroke="${COLORS.background}" stroke-width="6" stroke-linejoin="round" paint-order="stroke">${Math.round(p.delay)} min</text>`;
              })
              .join("")
        : "";

    return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${DELAY_IMAGE_WIDTH}" height="${DELAY_IMAGE_HEIGHT}" viewBox="0 0 ${DELAY_IMAGE_WIDTH} ${DELAY_IMAGE_HEIGHT}" font-family="${FONT}">`,
        `<rect width="100%" height="100%" fill="${COLORS.background}" />`,
        `<text x="${PADDING}" y="${PADDING + 44}" font-size="48" font-weight="700" fill="${COLORS.text}">${escapeXml(title)}</text>`,
        `<text x="${PADDING}" y="${PADDING + 96}" font-size="26" fill="${COLORS.muted}">${escapeXml(subtitle)}</text>`,
        grid,
        roundLabels,
        line,
        dots,
        values,
        logo(right),
        `</svg>`,
    ].join("");
};

/** Draws an SVG onto a canvas, at twice its size so it stays sharp */
export const svgToPng = (
    svg: string,
    width: number,
    height: number,
    scale = 2
) =>
    new Promise<Blob>((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
            const canvas = document.createElement("canvas");
            canvas.width = width * scale;
            canvas.height = height * scale;
            const context = canvas.getContext("2d");
            if (!context) {
                reject(new Error("The browser cannot draw the image"));
                return;
            }
            context.scale(scale, scale);
            context.drawImage(image, 0, 0, width, height);
            canvas.toBlob(
                (blob) =>
                    blob
                        ? resolve(blob)
                        : reject(
                              new Error("The browser cannot save the image")
                          ),
                "image/png"
            );
        };
        image.onerror = () => reject(new Error("The chart could not be drawn"));
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
