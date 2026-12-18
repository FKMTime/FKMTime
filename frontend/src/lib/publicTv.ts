import { playingMatches, PublicH2hView } from "@/lib/h2hPublic";

/** How long each TV slide stays up */
export const TV_SLIDE_MS = 15_000;

/** Rows shown per results slide, so a round fits on one screen */
export const TV_RESULT_ROWS = 10;

/** Most stations one live solving slide shows (SPEC-017) */
export const TV_STATIONS_PER_PAGE = 16;

export type TvSlide =
    /** One page of the stations, from 0 */
    | { type: "live"; page: number }
    | { type: "results"; roundId: string }
    /** A head-to-head round between matches */
    | { type: "h2hBracket"; roundId: string }
    /** A head-to-head match being played */
    | { type: "h2hMatch"; roundId: string; matchNumber: number }
    /** Slides about the whole venue (SPEC-022), on managed screens only */
    | { type: "nowNext" | "volunteers" | "schedule" | "startingSoon" };

/** A head-to-head round in progress and the matches being played in it */
export interface TvH2hRound {
    roundId: string;
    playingMatchNumbers: number[];
}

/**
 * The head-to-head round the TV follows: the first in the competition's
 * order among those in progress, so it doesn't switch whenever a room
 * moves to its next group
 */
export const getFollowedH2hRoundId = (
    liveRoundIds: string[],
    h2hRoundIds: string[]
) => h2hRoundIds.find((id) => liveRoundIds.includes(id)) ?? null;

/**
 * The head-to-head round in progress, known from the WCIF, so it never
 * falls back to a results slide. Until its bracket loads (or while it
 * fails to) it has no playing matches, and the TV shows its bracket slide.
 */
export const getTvH2hRounds = (
    h2hRoundId: string | null,
    view: Pick<PublicH2hView, "roundId" | "matches"> | undefined
): TvH2hRound[] =>
    h2hRoundId
        ? [
              {
                  roundId: h2hRoundId,
                  playingMatchNumbers:
                      view?.roundId === h2hRoundId
                          ? playingMatches(view).map(
                                (match) => match.matchNumber
                            )
                          : [],
              },
          ]
        : [];

/**
 * How many live solving slides the stations take: past 16, the TV pages
 * through them on the slide timer rather than shrink the cards further
 */
export const getLivePageCount = (stationCount: number) =>
    Math.max(1, Math.ceil(stationCount / TV_STATIONS_PER_PAGE));

/**
 * The stations on one live solving page. They are split evenly, so every
 * page has cards of the same size: 17 stations go 9 and 8, not 16 and 1.
 */
export const getStationPage = <T>(
    stations: T[],
    page: number,
    pages: number
) => {
    const size = getStationPageSize(stations.length, pages);
    return stations.slice(page * size, (page + 1) * size);
};

/** The most stations on any of the pages, which sizes the grid on all of them */
export const getStationPageSize = (stationCount: number, pages: number) =>
    Math.ceil(stationCount / Math.max(1, pages));

/** One slide per page of live solving, in order */
export const getLiveSlides = (pages: number): TvSlide[] =>
    Array.from({ length: Math.max(1, pages) }, (_, page) => ({
        type: "live" as const,
        page,
    }));

/**
 * Live solving first (a slide per page of stations), then each round in
 * progress. A head-to-head round
 * shows its bracket instead of its results, ahead of live solving, so the
 * bracket is what comes up when a match ends. While one of its matches is
 * being played, that match's scoreboard replaces the whole rotation.
 * `h2hRoundIds` are all the competition's head-to-head rounds: the TV
 * follows only those in `h2hRounds`, and leaves any other out rather than
 * rank it as an ordinary round.
 */
export const getTvSlides = (
    liveRoundIds: string[],
    h2hRounds: TvH2hRound[] = [],
    h2hRoundIds: string[] = [],
    livePages = 1
): TvSlide[] => {
    const playing = h2hRounds.flatMap(({ roundId, playingMatchNumbers }) =>
        playingMatchNumbers.map((matchNumber) => ({
            type: "h2hMatch" as const,
            roundId,
            matchNumber,
        }))
    );
    if (playing.length > 0) return playing;
    const isH2h = (roundId: string) =>
        h2hRounds.some((round) => round.roundId === roundId);
    return [
        ...liveRoundIds
            .filter(isH2h)
            .map((roundId) => ({ type: "h2hBracket" as const, roundId })),
        ...getLiveSlides(livePages),
        ...liveRoundIds
            .filter(
                (roundId) => !isH2h(roundId) && !h2hRoundIds.includes(roundId)
            )
            .map((roundId) => ({ type: "results" as const, roundId })),
    ];
};

/** Next or previous slide, wrapping around; safe when the list shrank */
export const stepSlide = (index: number, count: number, step = 1) =>
    count === 0 ? 0 : (((index + step) % count) + count) % count;

/** The stage every TV slide is designed at */
export const TV_STAGE = { width: 1280, height: 720 };

/**
 * Scale for the 1280×720 stage: up on a big screen, and down on a small one
 * too, so the stage always fits and nothing scrolls (SPEC-017)
 */
export const getTvZoom = (width: number, height: number) =>
    Math.min(width / TV_STAGE.width, height / TV_STAGE.height);

interface Size {
    width: number;
    height: number;
}

/** Cards grow to fill the stage, but no further than this */
const MAX_CARD_SCALE = 1.6;

/**
 * Columns and rows for the live solving slide: of every column count, the
 * one that gives the largest cards of the card's designed size and shape in
 * the area (SPEC-017). 16 wide cards come out 4×4, 8 come out 3×3.
 */
export const fitGrid = (
    count: number,
    card: Size,
    area: Size & { gap: number }
) => {
    let best = { cols: 1, rows: 1, scale: 0 };
    for (let cols = 1; cols <= Math.max(1, count); cols++) {
        const rows = Math.ceil(count / cols);
        const width = (area.width - (cols - 1) * area.gap) / cols;
        const height = (area.height - (rows - 1) * area.gap) / rows;
        const scale = Math.min(width / card.width, height / card.height);
        if (scale > best.scale) best = { cols, rows, scale };
    }
    const scale = Math.min(best.scale, MAX_CARD_SCALE);
    return {
        cols: best.cols,
        rows: best.rows,
        cardWidth: card.width * scale,
        cardHeight: card.height * scale,
    };
};
