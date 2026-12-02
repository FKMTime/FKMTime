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
    | "WR"
    | "ER"
    | "AsR"
    | "NAR"
    | "SAR"
    | "AfR"
    | "OcR"
    | "NR";

const CONTINENT_TAGS: Record<string, RecordTag> = {
    _Europe: "ER",
    _Asia: "AsR",
    "_North America": "NAR",
    "_South America": "SAR",
    _Africa: "AfR",
    _Oceania: "OcR",
};

/** Whether a tag marks a world, continental or national record */
export const recordTagLevel = (tag: RecordTag) =>
    tag === "WR" ? "world" : tag === "NR" ? "national" : "continental";

/**
 * Looks records up for one competitor's single or average: the highest tag
 * a value earns, or null. A value equal to the record earns it, as a tie
 * is a record too.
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

    return (
        eventId: string,
        type: RecordType,
        value: number | null | undefined,
        countryIso2: string | null | undefined
    ): RecordTag | null => {
        if (value == null || value <= 0) return null;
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
};

export type RecordLookup = ReturnType<typeof createRecordLookup>;
