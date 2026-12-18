import { activityCodeToName } from "./activities";
import { getLiveSlides, TV_SLIDE_MS, TvH2hRound, TvSlide } from "./publicTv";
import { backendQuery, backendRequest } from "./request";

/**
 * Venue screens controlled from the panel (SPEC-022): a TV is paired once
 * with a code, then shows the program the panel picks for it
 */

export const SCREEN_TOKEN_KEY = "fkmtime-screen-token";

export const SLIDE_TYPES = [
    "live",
    "results",
    "h2h",
    "nowNext",
    "volunteers",
    "schedule",
    "startingSoon",
] as const;
export type SlideType = (typeof SLIDE_TYPES)[number];

export const SLIDE_LABELS: Record<SlideType, string> = {
    live: "Live solving",
    results: "Results",
    h2h: "Head-to-head",
    nowNext: "Now and next",
    volunteers: "Missing volunteers",
    schedule: "Schedule",
    startingSoon: "Next group starting soon",
};

/** Today's TV slides; the others are new and start switched off */
const DEFAULT_ON: SlideType[] = ["live", "results", "h2h"];

/** Slides that follow one round, so pinning one asks which */
export const ROUND_SLIDES: SlideType[] = ["results", "h2h"];

/** Slides about the whole venue, shown as they are */
export type VenueSlideType = Exclude<SlideType, "live" | "results" | "h2h">;

export const MIN_SLIDE_SECONDS = 5;
export const MAX_SLIDE_SECONDS = 300;

export interface RotationSlide {
    type: SlideType;
    enabled: boolean;
    seconds: number;
    /** Results only: the first page of the ranking, never the others */
    topOnly?: boolean;
}

export type PinnedSlide =
    | { type: "live" }
    | { type: "results"; roundId: string; topOnly?: boolean }
    | { type: "h2h"; roundId: string }
    | { type: VenueSlideType };

export type Program =
    | { kind: "rotation"; slides: RotationSlide[] }
    | { kind: "pinned"; slide: PinnedSlide }
    | { kind: "message"; text: string; subtitle: string | null }
    | { kind: "blank" };

export const defaultProgram = (): Program => ({
    kind: "rotation",
    slides: SLIDE_TYPES.map((type) => ({
        type,
        enabled: DEFAULT_ON.includes(type),
        seconds: 15,
    })),
});

/** A slide of a rotation, off when the rotation doesn't list it */
export const slideOf = (
    slides: RotationSlide[],
    type: SlideType
): RotationSlide =>
    slides.find((s) => s.type === type) ?? {
        type,
        enabled: false,
        seconds: 15,
    };

/** The slides with one of them changed, in the order they take turns */
export const changeSlide = (
    slides: RotationSlide[],
    type: SlideType,
    changes: Partial<RotationSlide>
): RotationSlide[] =>
    SLIDE_TYPES.map((t) =>
        t === type ? { ...slideOf(slides, t), ...changes } : slideOf(slides, t)
    );

export const isTakingTurns = (slides: RotationSlide[], type: SlideType) =>
    slideOf(slides, type).enabled;

export type ScreenTheme = "light" | "dark";

/** What a screen gets from the server */
export interface ScreenSettings {
    id: string;
    name: string;
    roomId: string | null;
    program: Program;
    theme: ScreenTheme;
    soundEnabled: boolean;
    volume: number;
    announcements: boolean;
}

/** What a screen reports it shows, for the thumbnail in the panel */
export interface ScreenShowing {
    kind:
        | "live"
        | "results"
        | "h2h"
        | VenueSlideType
        | "message"
        | "blank"
        | "identify"
        | "announcement";
    roundId?: string;
    text?: string;
    subtitle?: string;
}

export interface ScreenStatus {
    showing: ScreenShowing | null;
    soundAllowed: boolean;
    size: string | null;
}

export interface ScreenView extends ScreenSettings {
    /** Changed by hand after the active scene was applied */
    sceneOverride: boolean;
    roomName: string | null;
    online: boolean;
    lastSeenAt: string | null;
    status: ScreenStatus | null;
}

export interface WaitingScreen {
    code: string;
    expiresAt: string;
}

export type ScreenCommand = "identify" | "hideName" | "reload" | "testSound";

export const screensQuery = backendQuery<{
    screens: ScreenView[];
    waiting: WaitingScreen[];
}>("screens");

/** The server's message for a refused change, or a general one */
const failure = async (response: Response, fallback: string) => {
    const body = await response.json().catch(() => null);
    const message = body?.message;
    return Array.isArray(message)
        ? message.join(", ")
        : typeof message === "string"
          ? message
          : fallback;
};

export type Outcome = { ok: true } | { ok: false; message: string };

export const send = async (
    path: string,
    method: string,
    body: unknown,
    fallback: string
): Promise<Outcome> => {
    const response = await backendRequest(path, method, true, body);
    return response.ok
        ? { ok: true }
        : { ok: false, message: await failure(response, fallback) };
};

export type ScreenChanges = Partial<
    Pick<
        ScreenSettings,
        | "name"
        | "roomId"
        | "program"
        | "theme"
        | "soundEnabled"
        | "volume"
        | "announcements"
    >
>;

export const addScreen = (code: string, changes: ScreenChanges) =>
    send("screens", "POST", { code, ...changes }, "Couldn't add the screen");

export const updateScreen = (id: string, changes: ScreenChanges) =>
    send(`screens/${id}`, "PATCH", changes, "Couldn't change the screen");

export const removeScreen = (id: string) =>
    send(`screens/${id}`, "DELETE", undefined, "Couldn't remove the screen");

export const sendScreenCommand = (id: string, kind: ScreenCommand) =>
    send(
        `screens/${id}/command`,
        "POST",
        { kind },
        "Couldn't reach the screen"
    );

/** The slide types a TV slide belongs to */
export const slideType = (slide: TvSlide): SlideType =>
    slide.type === "h2hBracket" || slide.type === "h2hMatch"
        ? "h2h"
        : slide.type;

interface SlideContext {
    /** Every slide the TV would rotate through on its own */
    all: TvSlide[];
    h2hRounds: TvH2hRound[];
    livePages: number;
    /** The venue slides that have something to show now */
    venue?: VenueSlideType[];
}

/**
 * The slides a program shows now. A rotation keeps the slides switched on
 * and falls back to live solving when none of them has anything to show.
 * Messages and blank screens have no slides.
 */
export const programSlides = (
    program: Program,
    { all, h2hRounds, livePages, venue = [] }: SlideContext
): TvSlide[] => {
    switch (program.kind) {
        case "rotation": {
            const enabled = new Set(
                program.slides.filter((s) => s.enabled).map((s) => s.type)
            );
            const slides = [
                ...all.filter((slide) => enabled.has(slideType(slide))),
                ...venue
                    .filter((type) => enabled.has(type))
                    .map((type) => ({ type })),
            ];
            return slides.length > 0 ? slides : getLiveSlides(livePages);
        }
        case "pinned": {
            const { slide } = program;
            if (slide.type === "live") return getLiveSlides(livePages);
            if (slide.type === "results") return [slide];
            // Pinned, a venue slide stays up even with nothing to show
            if (slide.type !== "h2h") return [slide];
            const round = h2hRounds.find((r) => r.roundId === slide.roundId);
            const playing = round?.playingMatchNumbers ?? [];
            return playing.length > 0
                ? playing.map((matchNumber) => ({
                      type: "h2hMatch" as const,
                      roundId: slide.roundId,
                      matchNumber,
                  }))
                : [{ type: "h2hBracket", roundId: slide.roundId }];
        }
        default:
            return [];
    }
};

/** How long a slide stays up under the program */
export const slideDuration = (program: Program, slide: TvSlide) => {
    if (program.kind !== "rotation") return TV_SLIDE_MS;
    const seconds = program.slides.find(
        (s) => s.type === slideType(slide)
    )?.seconds;
    return seconds ? seconds * 1000 : TV_SLIDE_MS;
};

/** Whether a program shows a slide type, switched on or pinned */
export const usesSlide = (program: Program, type: SlideType) =>
    program.kind === "rotation"
        ? program.slides.some((s) => s.type === type && s.enabled)
        : program.kind === "pinned" && program.slide.type === type;

/** Whether the program keeps the results slide to its first page */
export const resultsTopOnly = (program: Program) => {
    if (program.kind === "rotation") {
        return (
            program.slides.find((s) => s.type === "results")?.topOnly === true
        );
    }
    return (
        program.kind === "pinned" &&
        program.slide.type === "results" &&
        program.slide.topOnly === true
    );
};

/** Names what a program shows, to mark the current choice in a menu */
export const programChoice = (program: Program) =>
    program.kind !== "pinned"
        ? program.kind
        : "roundId" in program.slide
          ? `${program.slide.type}:${program.slide.roundId}`
          : program.slide.type;

/**
 * A program holding one slide. Results keep to their first page when the
 * current program already does.
 */
export const pinSlide = (
    current: Program,
    type: SlideType,
    roundId = ""
): Program => {
    switch (type) {
        case "results":
            return {
                kind: "pinned",
                slide: resultsTopOnly(current)
                    ? { type, roundId, topOnly: true }
                    : { type, roundId },
            };
        case "h2h":
            return { kind: "pinned", slide: { type, roundId } };
        default:
            return { kind: "pinned", slide: { type } };
    }
};

/** The head-to-head round a pinned program follows, if any */
export const pinnedH2hRoundId = (program: Program) =>
    program.kind === "pinned" && program.slide.type === "h2h"
        ? program.slide.roundId
        : null;

/** What a TV slide is, as the screen reports it */
export const slideShowing = (slide: TvSlide): ScreenShowing =>
    "roundId" in slide
        ? { kind: slideType(slide), roundId: slide.roundId }
        : { kind: slideType(slide) };

/** One line saying what a program shows, for the screen list */
export const describeProgram = (program: Program) => {
    switch (program.kind) {
        case "rotation": {
            const shown = program.slides.filter((s) => s.enabled);
            return shown.length === SLIDE_TYPES.length
                ? "All slides in turn"
                : shown.map((s) => SLIDE_LABELS[s.type]).join(", ");
        }
        case "pinned":
            return program.slide.type === "live"
                ? "Live solving only"
                : "roundId" in program.slide
                  ? `${SLIDE_LABELS[program.slide.type]}: ${activityCodeToName(program.slide.roundId)}`
                  : `${SLIDE_LABELS[program.slide.type]} only`;
        case "message":
            return `Message: ${program.text}`;
        case "blank":
            return "Clock only";
    }
};

/** The program every screen shows, or null when they differ */
export const commonProgram = (screens: ScreenView[]): Program | null => {
    const [first, ...rest] = screens;
    if (!first) return null;
    const key = JSON.stringify(first.program);
    return rest.every((screen) => JSON.stringify(screen.program) === key)
        ? first.program
        : null;
};

/** What a screen shows now, in words, for its thumbnail */
export const describeShowing = (showing: ScreenShowing) => {
    switch (showing.kind) {
        case "live":
            return "Live solving";
        case "nowNext":
        case "volunteers":
        case "schedule":
        case "startingSoon":
            return SLIDE_LABELS[showing.kind];
        case "results":
        case "h2h":
            return showing.roundId
                ? `${SLIDE_LABELS[showing.kind]}: ${activityCodeToName(showing.roundId)}`
                : SLIDE_LABELS[showing.kind];
        case "message":
            return showing.text ?? "Message";
        case "blank":
            return "Clock";
        case "identify":
            return "Showing its name";
        case "announcement":
            return showing.text
                ? `Announcement: ${showing.text}`
                : "Group announcement";
    }
};

/**
 * What the panel's preview of a screen plays: the slide the screen reports
 * it shows now, held there, so the preview matches the TV rather than
 * rotating on its own. Before the screen reports anything, or while an
 * announcement or its name covers it, the screen's own program.
 */
export const previewProgram = (screen: ScreenView): Program => {
    const showing = screen.status?.showing;
    if (!showing) return screen.program;
    switch (showing.kind) {
        case "message":
            return screen.program.kind === "message"
                ? screen.program
                : {
                      kind: "message",
                      text: showing.text ?? "",
                      subtitle: showing.subtitle ?? null,
                  };
        case "blank":
            return { kind: "blank" };
        case "live":
        case "nowNext":
        case "volunteers":
        case "schedule":
        case "startingSoon":
            return { kind: "pinned", slide: { type: showing.kind } };
        case "results":
            return showing.roundId
                ? {
                      kind: "pinned",
                      slide: {
                          type: "results",
                          roundId: showing.roundId,
                          topOnly: resultsTopOnly(screen.program),
                      },
                  }
                : screen.program;
        case "h2h":
            return showing.roundId
                ? {
                      kind: "pinned",
                      slide: { type: "h2h", roundId: showing.roundId },
                  }
                : screen.program;
        case "identify":
        case "announcement":
            return screen.program;
    }
};

/** "Offline for 5 min" from when the screen was last seen */
export const offlineFor = (lastSeenAt: string | null, now: number) => {
    if (!lastSeenAt) return "Never connected";
    const minutes = Math.floor((now - new Date(lastSeenAt).getTime()) / 60_000);
    if (minutes < 1) return "Offline for under a minute";
    if (minutes < 60) return `Offline for ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    return `Offline for ${hours} h ${minutes % 60} min`;
};
