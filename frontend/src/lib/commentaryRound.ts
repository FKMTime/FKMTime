// Turns what the panel serves about a final into rows for the commentator
// view. The sums themselves are in commentary.ts.
import { Competition as WCIF, Round as WcifRound } from "wcif-helpers";

import {
    EnteredResult,
    Finalist,
    FinalRound,
    getPlaceTarget,
    getRecordTargets,
    getStandings,
    hasAverage,
    Need,
    PlaceTarget,
    RecordTarget,
    Standing,
    withNextResult,
} from "./commentary";
import { SKIPPED_VALUE } from "./constants";
import { Attempt, Person, Result } from "./interfaces";
import { solveSlots } from "./liveForecast";
import {
    createRecordLookup,
    PublicRecords,
    RecordTag,
    RecordType,
    standingRecords,
} from "./liveRecords";
import { queryFamily } from "./queryCache";
import { attemptValue } from "./ranking";
import { backendQuery } from "./request";
import { getScheduledRounds } from "./roundOptions";
import { getSubmittedAttempts } from "./utils";

export interface Career {
    competitions: number;
    podiums: number;
    records: { national: number; continental: number; world: number };
}

/** One person in a round, whether or not they have started it */
export interface RoundPersonalBest {
    person: Pick<Person, "id" | "name"> & {
        registrantId: number | null;
        countryIso2: string | null;
        canCompete: boolean;
    };
    /** Before this round */
    personalBest: { single: number | null; average: number | null };
    /** Before this competition; null when it isn't known */
    career: Career | null;
}

export const roundPersonalBestsQuery = queryFamily((roundId) =>
    backendQuery<RoundPersonalBest[]>(
        `result/public/round/${roundId}/personal-bests`,
        { useAuth: false }
    )
);

export const commentatorPath = (roundId: string) =>
    `/public/commentator/${roundId}`;

/** Results that aren't plain times */
const UNSUPPORTED_EVENTS = ["333mbf", "333fm"];
const SUPPORTED_FORMATS = ["a", "m", "1", "2", "3", "5"];

/** Every event's last round that the commentator view can follow */
export const getCommentatorFinals = (wcif: WCIF): WcifRound[] =>
    wcif.events.flatMap((event) => {
        const final = event.rounds.at(-1);
        return final &&
            !UNSUPPORTED_EVENTS.includes(event.id) &&
            SUPPORTED_FORMATS.includes(final.format)
            ? [final]
            : [];
    });

/**
 * The final to open when the address names none: the running one, or with
 * several the one whose solve was entered last. With none running, the next
 * one on the schedule, or the last one once they are all over.
 */
export const pickFinal = (
    wcif: WCIF,
    running: { roundId: string; results: Result[] }[],
    now: Date
): string | undefined => {
    const lastEntered = running.map(({ roundId, results }) => ({
        roundId,
        at: Math.max(0, ...countedAttempts(results).map(({ at }) => at)),
    }));
    if (lastEntered.length > 0) {
        return lastEntered.reduce((a, b) => (b.at > a.at ? b : a)).roundId;
    }
    const ids = getCommentatorFinals(wcif).map((round) => round.id);
    const scheduled = getScheduledRounds(wcif).filter(({ roundId }) =>
        ids.includes(roundId)
    );
    const next = scheduled.find(
        ({ startTime }) => startTime && new Date(startTime) > now
    );
    return (next ?? scheduled.at(-1))?.roundId;
};

const toResult = (attempt: Attempt) =>
    // A penalty below zero is the result itself: -1 DNF, -2 DNS
    attempt.penalty < 0 ? attempt.penalty : attemptValue(attempt);

const enteredAt = (attempt: Attempt) =>
    new Date(attempt.createdAt ?? attempt.solvedAt).getTime() || 0;

const countedSolves = (result: Result) =>
    getSubmittedAttempts(result.attempts).filter(
        (attempt) => attempt.penalty !== 0 || attempt.value !== SKIPPED_VALUE
    );

const countedAttempts = (results: Result[]) =>
    results
        .filter((result) => !result.removedAt)
        .flatMap((result) =>
            countedSolves(result).map((attempt) => ({
                finalistId: result.person.id,
                result: toResult(attempt),
                at: enteredAt(attempt),
            }))
        );

/** The counted results in the order they were entered */
export const getEnteredResults = (results: Result[]): EnteredResult[] =>
    countedAttempts(results)
        // Stable, so a scorecard saved at once keeps the order of its solves
        .sort((a, b) => a.at - b.at)
        .map(({ finalistId, result }) => ({ finalistId, result }));

/** Someone in the final with what the page shows about them */
export interface CommentaryFinalist extends Finalist {
    registrantId: number | null;
    countryIso2: string | null;
    career: Career | null;
}

export interface CommentaryRound extends FinalRound {
    id: string;
    finalists: CommentaryFinalist[];
}

/**
 * Everyone in the final with their results. Someone who can't compete and
 * has no result, or whose result was removed, is out of the ranking and
 * stops nobody from being sure of a place.
 */
export const getCommentaryRound = (
    round: WcifRound,
    people: RoundPersonalBest[],
    results: Result[]
): CommentaryRound => {
    const known = new Map(people.map((p) => [p.person.id, p]));
    const removed = new Set(
        results.filter((r) => r.removedAt).map((r) => r.person.id)
    );
    const counted = results.filter((r) => !r.removedAt);
    const withResult = new Set(counted.map((r) => r.person.id));
    return {
        id: round.id,
        format: round.format,
        cutoff: round.cutoff,
        finalists: [
            ...counted.map((result): CommentaryFinalist => {
                const { person } = result;
                const bests = known.get(person.id);
                return {
                    id: person.id,
                    name: person.name,
                    registrantId: person.registrantId ?? null,
                    countryIso2: person.countryIso2 ?? null,
                    results: countedSolves(result).map(toResult),
                    personalBest: bests?.personalBest ?? {
                        single: null,
                        average: null,
                    },
                    career: bests?.career ?? null,
                };
            }),
            ...people
                .filter(
                    ({ person }) =>
                        person.canCompete &&
                        !withResult.has(person.id) &&
                        !removed.has(person.id)
                )
                .map(
                    ({ person, personalBest, career }): CommentaryFinalist => ({
                        id: person.id,
                        name: person.name,
                        registrantId: person.registrantId,
                        countryIso2: person.countryIso2,
                        results: [],
                        personalBest,
                        career,
                    })
                ),
        ],
    };
};

/** A record or personal best set in this round */
export interface SetRecord {
    tag: RecordTag;
    type: RecordType;
    /** Which solve it was, from 0; null for the average */
    solve: number | null;
}

export interface CommentaryRow extends Standing {
    finalist: CommentaryFinalist;
    /** What each place takes; null with fewer people than that */
    first: PlaceTarget | null;
    second: PlaceTarget | null;
    third: PlaceTarget | null;
    /** Highest first, the personal best last */
    records: RecordTarget[];
    set: SetRecord[];
    /** Places won since the last solve everyone made; negative for lost */
    moved: number;
}

export interface CommentaryView {
    round: CommentaryRound;
    rows: CommentaryRow[];
    /** How many results are still to come */
    toGo: number;
}

const getSetRecords = (
    eventId: string,
    standing: Standing,
    { results, personalBest, countryIso2 }: CommentaryFinalist,
    recordFor: ReturnType<typeof createRecordLookup>
): SetRecord[] => {
    const set: SetRecord[] = [];
    results.forEach((result, solve) => {
        const earlier = results.slice(0, solve).filter((r) => r > 0);
        const tag = recordFor(
            eventId,
            "single",
            result,
            countryIso2,
            personalBest.single === null
                ? null
                : Math.min(personalBest.single, ...earlier)
        );
        if (tag) set.push({ tag, type: "single", solve });
    });
    const tag = standing.isDone
        ? recordFor(
              eventId,
              "average",
              standing.average,
              countryIso2,
              personalBest.average
          )
        : null;
    if (tag) set.push({ tag, type: "average", solve: null });
    return set;
};

export const getCommentaryView = (
    round: CommentaryRound,
    records: PublicRecords | undefined
): CommentaryView => {
    const eventId = round.id.split("-")[0];
    const recordFor = createRecordLookup(records);
    const byId = new Map(round.finalists.map((f) => [f.id, f]));
    const standings = getStandings(round);
    // Once everyone has made the same solve, compare with the one before it
    const solvedByAll = standings[0]?.placesBySolve.length ?? 0;
    const isLevel = round.finalists.every(
        (f) => f.results.length === solvedByAll
    );
    const compared = solvedByAll - (isLevel ? 2 : 1);

    const rows = standings.flatMap((standing): CommentaryRow[] => {
        const finalist = byId.get(standing.finalist.id);
        if (!finalist) return [];
        const before = standing.placesBySolve[compared] ?? null;
        const target = (places: number) =>
            getPlaceTarget(round, finalist.id, places);
        return [
            {
                ...standing,
                finalist,
                first: target(1),
                second: target(2),
                third: target(3),
                records: getRecordTargets(
                    round,
                    finalist,
                    standingRecords(records, eventId, finalist.countryIso2)
                ),
                set: getSetRecords(eventId, standing, finalist, recordFor),
                moved:
                    before !== null && standing.place !== null
                        ? before - standing.place
                        : 0,
            },
        ];
    });
    return {
        round,
        rows,
        toGo: rows
            .filter((row) => !row.isDone)
            .reduce(
                (total, row) =>
                    total +
                    solveSlots(round.format) -
                    row.finalist.results.length,
                0
            ),
    };
};

/** The final as it would be if this competitor's next solve were `result` */
export const getViewAfter = (
    { round }: CommentaryView,
    finalistId: string,
    result: number,
    records: PublicRecords | undefined
): CommentaryView =>
    getCommentaryView(
        withNextResult(round, finalistId, result) as CommentaryRound,
        records
    );

/**
 * The people a time of `limit` passes, whom one 0.01 slower doesn't: who the
 * time is really up against
 */
export const getRivals = (
    round: FinalRound,
    finalistId: string,
    limit: number
): Finalist[] => {
    const placesWith = (result: number) =>
        new Map(
            getStandings(withNextResult(round, finalistId, result)).map((s) => [
                s.finalist.id,
                s.place,
            ])
        );
    const made = placesWith(limit);
    const missed = placesWith(limit + 1);
    const isBehind = (places: typeof made, id: string) =>
        (places.get(id) ?? Infinity) > (places.get(finalistId) ?? Infinity);
    return round.finalists.filter(
        ({ id, results }) =>
            id !== finalistId &&
            results.length > 0 &&
            isBehind(made, id) &&
            !isBehind(missed, id)
    );
};

/** A time the running solve is up against */
export interface LiveTarget {
    key: string;
    /** A place, 1 to 3, or the record it would be */
    place: 1 | 2 | 3 | null;
    record: { tag: RecordTag; type: RecordType } | null;
    need: Need;
    /** Someone still solving can change it, shown as "~" */
    isProjected: boolean;
    /** The place is held already; the time makes it certain */
    isForCertain: boolean;
}

const needOrder = (need: Need) =>
    need.kind === "time" ? need.value : need.kind === "finish" ? Infinity : 0;

/** Which places the next solve can bring, the fastest time first */
export const getPlaceTargets = (row: CommentaryRow): LiveTarget[] => {
    const targets = ([row.first, row.second, row.third] as const).flatMap(
        (target, index): LiveTarget[] => {
            if (target?.chance !== "open" || !target.need) return [];
            const place = (index + 1) as 1 | 2 | 3;
            const base = { key: `place-${place}`, place, record: null };
            if (target.need.kind === "none") return [];
            if (target.need.kind !== "sure") {
                const { need, isProjected } = target;
                return [{ ...base, need, isProjected, isForCertain: false }];
            }
            return target.certain?.kind === "time"
                ? [
                      {
                          ...base,
                          need: target.certain,
                          isProjected: false,
                          isForCertain: true,
                      },
                  ]
                : [];
        }
    );
    // One time can bring two places: only the better one is worth saying
    const seen = new Set<number>();
    return targets
        .sort((a, b) => needOrder(a.need) - needOrder(b.need))
        .filter(({ need }) => {
            const order = needOrder(need);
            if (seen.has(order)) return false;
            seen.add(order);
            return true;
        });
};

/** How much slower than a record a personal best can be to mention it */
const RECORD_REACH = 1.05;

/**
 * The one record worth watching during a solve: a national one, then a
 * personal average. A personal single only fills in when no place is at
 * stake. A national record that is also a higher one is named as that.
 */
export const getRecordHighlight = (
    { records, finalist }: CommentaryRow,
    hasPlaceTarget: boolean
): LiveTarget | null => {
    const best = Math.min(
        finalist.personalBest.single ?? Infinity,
        ...finalist.results.filter((r) => r > 0)
    );
    const isNear = (tag: RecordTag, type: RecordType, need: Need | null) => {
        if (need?.kind === "sure" || need?.kind === "finish") return true;
        if (need?.kind !== "time") return false;
        if (type === "average") return need.value >= best;
        return tag === "PR" || best <= need.value * RECORD_REACH;
    };
    const find = (tag: RecordTag, type: RecordType): LiveTarget | null => {
        const need = records.find((r) => r.tag === tag)?.[type] ?? null;
        if (!need || !isNear(tag, type, need)) return null;
        const highest = records.find(
            (r) =>
                r[type]?.kind === need.kind &&
                needOrder(r[type]) === needOrder(need)
        );
        return {
            key: `${tag}-${type}`,
            place: null,
            record: { tag: highest?.tag ?? tag, type },
            need,
            isProjected: false,
            isForCertain: false,
        };
    };
    return (
        find("NR", "average") ??
        find("NR", "single") ??
        find("PR", "average") ??
        (hasPlaceTarget ? null : find("PR", "single"))
    );
};

/** The best and worst average still possible, before an Ao5's last solve */
export const getBounds = (format: string, row: Standing) =>
    format === "a" ? row.range : null;

export const isSingleFormat = (format: string) => !hasAverage(format);
