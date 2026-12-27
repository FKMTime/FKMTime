import { LiveRound } from "./liveSolving";
import { backendQuery } from "./request";

export type RecordType = "single" | "average";

/** GET /records/public (SPEC-017) */
export interface PublicRecords {
    fetchedAt: string | null;
    records: {
        eventId: string;
        type: RecordType;
        scope: "world" | "continent" | "country";
        regionId: string;
        value: number;
        setHere: boolean;
    }[];
    /** Each competitor country's WCA continent id, e.g. "PL": "_Europe" */
    continents: Record<string, string>;
}

/** The records live solving tags with; public, as the TV and public page use it */
export const publicRecordsQuery = backendQuery<PublicRecords>(
    "records/public",
    { useAuth: false }
);

export type RecordTag =
    "WR" | "ER" | "AsR" | "NAR" | "SAR" | "AfR" | "OcR" | "NR" | "PR";

const CONTINENT_TAGS: Record<string, RecordTag> = {
    _Europe: "ER",
    _Asia: "AsR",
    "_North America": "NAR",
    "_South America": "SAR",
    _Africa: "AfR",
    _Oceania: "OcR",
};

/** Whether a tag marks a world, continental, national or personal record */
export const recordTagLevel = (tag: RecordTag) =>
    tag === "WR"
        ? "world"
        : tag === "NR"
          ? "national"
          : tag === "PR"
            ? "personal"
            : "continental";

const lowest = (values: (number | null | undefined)[]) => {
    const solved = values.filter((v): v is number => v != null && v > 0);
    return solved.length > 0 ? Math.min(...solved) : null;
};

/**
 * The single a solve has to beat for a PR: the competitor's best before the
 * round, lowered by the round's solves before it (all of them for the time
 * on the station). Null for a competitor with no earlier result in the
 * event: their first one has nothing to beat, so it isn't tagged.
 */
export const singleToBeat = (
    round: LiveRound,
    index: number = round.attempts.length
) => {
    const before = round.personalBest?.single;
    if (before == null) return null;
    return lowest([before, ...round.attempts.slice(0, index)]);
};

/** The average a round's average has to beat for a PR, or null for none */
export const averageToBeat = (round: LiveRound) =>
    round.personalBest?.average ?? null;

/**
 * Looks records up for one competitor's single or average: the highest tag
 * a value earns, or null. A value equal to the record earns it, as a tie
 * is a record too. With `toBeat`, the competitor's own best (see
 * singleToBeat), a value below it that sets no record earns "PR"; equalling
 * a personal best isn't a new one.
 */
export const createRecordLookup = (data: PublicRecords | undefined) => {
    const byKey = new Map<string, number>();
    for (const record of data?.records ?? []) {
        byKey.set(
            `${record.eventId}|${record.type}|${record.regionId}`,
            record.value
        );
    }
    const beats = (
        eventId: string,
        type: RecordType,
        regionId: string,
        value: number
    ) => {
        const record = byKey.get(`${eventId}|${type}|${regionId}`);
        return record !== undefined && value <= record;
    };

    /** The highest record a set value earns, or null */
    const recordOf = (
        eventId: string,
        type: RecordType,
        value: number,
        countryIso2: string | null | undefined
    ): RecordTag | null => {
        if (beats(eventId, type, "world", value)) return "WR";
        const continentId = countryIso2 && data?.continents[countryIso2];
        if (continentId && beats(eventId, type, continentId, value)) {
            return CONTINENT_TAGS[continentId] ?? null;
        }
        if (countryIso2 && beats(eventId, type, countryIso2, value)) {
            return "NR";
        }
        return null;
    };

    return (
        eventId: string,
        type: RecordType,
        value: number | null | undefined,
        countryIso2: string | null | undefined,
        toBeat: number | null = null
    ): RecordTag | null => {
        if (value == null || value <= 0) return null;
        const record = recordOf(eventId, type, value, countryIso2);
        if (record) return record;
        return toBeat !== null && value < toBeat ? "PR" : null;
    };
};

/** A record a competitor can set, with the values to tie or beat */
export interface StandingRecord {
    tag: Exclude<RecordTag, "PR">;
    single: number | null;
    average: number | null;
}

/**
 * The records a competitor from a country can set in an event, highest
 * first. A record nobody holds, or that was never fetched, is null.
 */
export const standingRecords = (
    data: PublicRecords | undefined,
    eventId: string,
    countryIso2: string | null | undefined
): StandingRecord[] => {
    const valueOf = (type: RecordType, regionId: string) =>
        data?.records.find(
            (record) =>
                record.eventId === eventId &&
                record.type === type &&
                record.regionId === regionId
        )?.value ?? null;
    const standing = (tag: StandingRecord["tag"], regionId: string) => ({
        tag,
        single: valueOf("single", regionId),
        average: valueOf("average", regionId),
    });
    const continentId = countryIso2 && data?.continents[countryIso2];
    const continentTag = continentId && CONTINENT_TAGS[continentId];
    return [
        standing("WR", "world"),
        ...(continentId && continentTag
            ? [standing(continentTag as StandingRecord["tag"], continentId)]
            : []),
        ...(countryIso2 ? [standing("NR", countryIso2)] : []),
    ];
};

export type RecordLookup = ReturnType<typeof createRecordLookup>;
