import { DNF_VALUE, DNS_VALUE, SKIPPED_VALUE } from "./constants";
import { Attempt, AttemptStatus, AttemptType } from "./interfaces";
import { resultToString } from "./resultFormatters";

/**
 * A result's attempts as chains: each attempt of the round, then the extras
 * that redid it in turn. The last one of a chain counts (SPEC-019).
 */

/** One attempt of the round, as `PUT attempt/arrangement` takes it */
export interface ArrangedAttempt {
    chain: string[];
    waitsForExtra?: boolean;
}

export interface Arrangement {
    attempts: ArrangedAttempt[];
    /** Extras that count for no attempt */
    notCounted: string[];
}

export const isExtra = (attempt: Attempt) =>
    attempt.type === AttemptType.EXTRA_ATTEMPT;

/** "Attempt 2", "Extra 1" */
export const attemptLabel = (attempt: Attempt) =>
    `${isExtra(attempt) ? "Extra" : "Attempt"} ${attempt.attemptNumber}`;

/** "2", "E1": the label in the table's first column */
export const attemptShortLabel = (attempt: Attempt) =>
    `${isExtra(attempt) ? "E" : ""}${attempt.attemptNumber}`;

export const standardAttemptsOf = (attempts: Attempt[]) =>
    attempts
        .filter((attempt) => !isExtra(attempt))
        .sort((a, b) => a.attemptNumber - b.attemptNumber);

const extraNumbered = (attempts: Attempt[], number: number) =>
    attempts.find(
        (attempt) => isExtra(attempt) && attempt.attemptNumber === number
    );

/** The attempt and the extras that redid it, in order */
export const chainOf = (attempts: Attempt[], start: Attempt) => {
    const chain = [start];
    let current = start;
    while (current.replacedBy) {
        const next = extraNumbered(attempts, current.replacedBy);
        if (!next || chain.includes(next)) break;
        chain.push(next);
        current = next;
    }
    return chain;
};

/** Given an extra that nobody has done yet */
export const isWaitingForExtra = (attempt: Attempt) =>
    attempt.status === AttemptStatus.EXTRA_GIVEN && !attempt.replacedBy;

/** A time that counts once nothing redoes it */
const hasFinalTime = (attempt: Attempt) =>
    attempt.status === AttemptStatus.STANDARD ||
    attempt.status === AttemptStatus.RESOLVED;

/** Extras that are in no attempt's chain */
export const notCountedExtrasOf = (attempts: Attempt[]) => {
    const inChains = new Set(
        standardAttemptsOf(attempts).flatMap((standard) =>
            chainOf(attempts, standard).map((attempt) => attempt.id)
        )
    );
    return attempts
        .filter((attempt) => isExtra(attempt) && !inChains.has(attempt.id))
        .sort((a, b) => a.attemptNumber - b.attemptNumber);
};

export interface AttemptRowInfo {
    attempt: Attempt;
    /** The attempt of the round it's in; null for an extra that counts for none */
    position: number | null;
    /** How deep it is in its chain: an extra sits one level under what it redid */
    level: number;
    /** Another redo follows it, so the line goes on down */
    hasChild: boolean;
    counts: boolean;
}

export type AttemptListRow =
    | AttemptRowInfo
    | { attempt: null; position: number };

/**
 * Every attempt and extra in the order the table lists them: each attempt of
 * the round with its redos under it, a placeholder for each attempt not done
 * yet, then the extras that count for no attempt.
 */
export const attemptRowsOf = (
    attempts: Attempt[],
    maxAttempts: number
): AttemptListRow[] => {
    const standards = standardAttemptsOf(attempts);
    const positions = [
        ...new Set([
            ...Array.from({ length: maxAttempts }, (_, i) => i + 1),
            ...standards.map((attempt) => attempt.attemptNumber),
        ]),
    ].sort((a, b) => a - b);
    const rows: AttemptListRow[] = [];
    for (const position of positions) {
        const standard = standards.find(
            (attempt) => attempt.attemptNumber === position
        );
        if (!standard) {
            rows.push({ attempt: null, position });
            continue;
        }
        const chain = chainOf(attempts, standard);
        chain.forEach((attempt, level) => {
            const isLast = level === chain.length - 1;
            rows.push({
                attempt,
                position,
                level,
                hasChild: !isLast,
                counts: isLast && hasFinalTime(attempt),
            });
        });
    }
    for (const attempt of notCountedExtrasOf(attempts)) {
        rows.push({
            attempt,
            position: null,
            level: 0,
            hasChild: false,
            counts: false,
        });
    }
    return rows;
};

/** The arrangement the attempts have now */
export const arrangementOf = (attempts: Attempt[]): Arrangement => ({
    attempts: standardAttemptsOf(attempts).map((standard) => {
        const chain = chainOf(attempts, standard);
        const last = chain[chain.length - 1];
        return {
            chain: chain.map((attempt) => attempt.id),
            ...(isWaitingForExtra(last) && { waitsForExtra: true }),
        };
    }),
    notCounted: notCountedExtrasOf(attempts).map((attempt) => attempt.id),
});

/**
 * The arrangement in which this solve counts for the attempt it's listed
 * under. An extra moves to the end of the chain, so the other redos stay
 * under the attempt. The attempt itself drops its extras to Not counted.
 */
export const arrangementUsing = (
    attempts: Attempt[],
    attemptId: string
): Arrangement => {
    const current = arrangementOf(attempts);
    const notCounted = [...current.notCounted];
    const arranged = current.attempts.map((entry) => {
        const index = entry.chain.indexOf(attemptId);
        if (index === -1) return entry;
        if (index === 0) {
            notCounted.push(...entry.chain.slice(1));
            return { chain: [attemptId] };
        }
        return {
            chain: [...entry.chain.filter((id) => id !== attemptId), attemptId],
        };
    });
    return { attempts: arranged, notCounted };
};

/**
 * The arrangement in which an extra that counts for no attempt counts for
 * the given one, as its latest redo
 */
export const arrangementUsingFor = (
    attempts: Attempt[],
    extraId: string,
    position: number
): Arrangement => {
    const current = arrangementOf(attempts);
    const index = standardAttemptsOf(attempts).findIndex(
        (standard) => standard.attemptNumber === position
    );
    return {
        attempts: current.attempts.map((entry, i) =>
            // Waiting for an extra ends: this one is it
            i === index ? { chain: [...entry.chain, extraId] } : entry
        ),
        notCounted: current.notCounted.filter((id) => id !== extraId),
    };
};

/**
 * The attempts as an arrangement would leave them, to preview it: standard
 * attempts numbered by position, each redone by the next in its chain.
 */
export const applyArrangement = (
    attempts: Attempt[],
    arrangement: Arrangement
): Attempt[] => {
    const byId = new Map(attempts.map((attempt) => [attempt.id, attempt]));
    const settled = (attempt: Attempt) =>
        attempt.status === AttemptStatus.EXTRA_GIVEN
            ? AttemptStatus.STANDARD
            : attempt.status;
    const result: Attempt[] = [];
    arrangement.attempts.forEach(({ chain, waitsForExtra }, index) => {
        const members = chain.flatMap((id) => byId.get(id) ?? []);
        members.forEach((attempt, i) => {
            const next = members[i + 1];
            const waits = !next && !!waitsForExtra;
            result.push({
                ...attempt,
                attemptNumber: isExtra(attempt)
                    ? attempt.attemptNumber
                    : index + 1,
                replacedBy: next ? next.attemptNumber : null,
                status:
                    next || waits
                        ? AttemptStatus.EXTRA_GIVEN
                        : settled(attempt),
            });
        });
    });
    for (const id of arrangement.notCounted) {
        const attempt = byId.get(id);
        if (attempt) {
            result.push({
                ...attempt,
                replacedBy: null,
                status: settled(attempt),
            });
        }
    }
    return result;
};

/** The time as the table shows it: "10.36+2 = 12.36", "DNF (9.77)" */
export const attemptTimeText = (attempt: Attempt) => {
    if (attempt.status === AttemptStatus.SCRAMBLED) return "—";
    if (attempt.penalty === DNS_VALUE) return "DNS";
    if (attempt.penalty === DNF_VALUE) {
        return attempt.value > 0
            ? `DNF (${resultToString(attempt.value)})`
            : "DNF";
    }
    if (attempt.value === SKIPPED_VALUE) return "—";
    if (attempt.penalty > 0) {
        return `${resultToString(attempt.value)}+${attempt.penalty} = ${resultToString(
            attempt.value + attempt.penalty * 100
        )}`;
    }
    return resultToString(attempt.value);
};

/** What counts for each attempt of the round, by position */
const countingByPosition = (attempts: Attempt[], maxAttempts: number) =>
    new Map(
        attemptRowsOf(attempts, maxAttempts)
            .filter((row): row is AttemptRowInfo => !!row.attempt && row.counts)
            .map((row) => [row.position, row.attempt])
    );

/**
 * What an arrangement changes, one line per attempt of the round whose time
 * changes, e.g. "Attempt 2: 12.51 → 12.95"
 */
export const describeArrangementChanges = (
    attempts: Attempt[],
    arrangement: Arrangement,
    maxAttempts: number
) => {
    const before = countingByPosition(attempts, maxAttempts);
    const after = countingByPosition(
        applyArrangement(attempts, arrangement),
        maxAttempts
    );
    const positions = [...new Set([...before.keys(), ...after.keys()])]
        .filter((position): position is number => position !== null)
        .sort((a, b) => a - b);
    const text = (attempt?: Attempt) =>
        attempt ? attemptTimeText(attempt) : "—";
    return positions
        .filter(
            (position) =>
                text(before.get(position)) !== text(after.get(position))
        )
        .map(
            (position) =>
                `Attempt ${position}: ${text(before.get(position))} → ${text(
                    after.get(position)
                )}`
        );
};

// ---------- Reorder: every attempt and extra in its own row ----------
// The order of the rows is the meaning: an attempt starts a group, the extras
// under it are its redos in order, and the extras under the Not counted line
// count for no attempt.

export const NOT_COUNTED_LINE = "__not-counted";

export const reorderRowsOf = (attempts: Attempt[]) => {
    const { attempts: arranged, notCounted } = arrangementOf(attempts);
    return [
        ...arranged.flatMap((entry) => entry.chain),
        NOT_COUNTED_LINE,
        ...notCounted,
    ];
};

/**
 * The arrangement an order of rows means. An attempt that waits for its
 * extra keeps waiting while it's the last of its group.
 */
export const arrangementFromRows = (
    attempts: Attempt[],
    rows: string[]
): Arrangement => {
    const byId = new Map(attempts.map((attempt) => [attempt.id, attempt]));
    const chains: string[][] = [];
    const notCounted: string[] = [];
    let belowLine = false;
    for (const id of rows) {
        if (id === NOT_COUNTED_LINE) {
            belowLine = true;
            continue;
        }
        const attempt = byId.get(id);
        if (!attempt) continue;
        if (!isExtra(attempt)) chains.push([id]);
        else if (belowLine || chains.length === 0) notCounted.push(id);
        else chains[chains.length - 1].push(id);
    }
    return {
        attempts: chains.map((chain) => {
            const last = byId.get(chain[chain.length - 1]);
            return {
                chain,
                ...(last && isWaitingForExtra(last) && { waitsForExtra: true }),
            };
        }),
        notCounted,
    };
};

const isStandardRow = (attempts: Attempt[], id: string) => {
    const attempt = attempts.find((a) => a.id === id);
    return !!attempt && !isExtra(attempt);
};

/** Rows grouped as [attempt, ...its extras], and the rest from the line down */
const groupsOf = (attempts: Attempt[], rows: string[]) => {
    const line = rows.indexOf(NOT_COUNTED_LINE);
    const groups: string[][] = [];
    for (const id of rows.slice(0, line)) {
        if (isStandardRow(attempts, id) || groups.length === 0)
            groups.push([id]);
        else groups[groups.length - 1].push(id);
    }
    return { groups, rest: rows.slice(line) };
};

const moveItem = <T>(list: T[], from: number, to: number) => {
    const copy = [...list];
    const [item] = copy.splice(from, 1);
    copy.splice(to, 0, item);
    return copy;
};

/** The order after dropping one row on another's place */
export const moveReorderRow = (
    attempts: Attempt[],
    rows: string[],
    activeId: string,
    overId: string
) => {
    if (activeId === overId) return rows;
    if (isStandardRow(attempts, activeId)) {
        const { groups, rest } = groupsOf(attempts, rows);
        const from = groups.findIndex((group) => group.includes(activeId));
        let to = groups.findIndex((group) => group.includes(overId));
        if (to === -1) to = groups.length - 1;
        return [...moveItem(groups, from, to).flat(), ...rest];
    }
    // Above the first attempt an extra would redo nothing
    const to = Math.max(1, rows.indexOf(overId));
    return moveItem(rows, rows.indexOf(activeId), to);
};

/** One step up or down; an attempt steps over a whole group */
export const stepReorderRow = (
    attempts: Attempt[],
    rows: string[],
    id: string,
    by: -1 | 1
) => {
    if (isStandardRow(attempts, id)) {
        const { groups, rest } = groupsOf(attempts, rows);
        const from = groups.findIndex((group) => group[0] === id);
        const to = from + by;
        if (to < 0 || to >= groups.length) return rows;
        return [...moveItem(groups, from, to).flat(), ...rest];
    }
    const from = rows.indexOf(id);
    const to = from + by;
    if (to < 1 || to >= rows.length) return rows;
    return moveItem(rows, from, to);
};

/** Reorder's rows with a row moved to the end of an attempt's group */
export const moveRowToAttempt = (
    attempts: Attempt[],
    rows: string[],
    id: string,
    position: number
) => {
    const without = rows.filter((row) => row !== id);
    const { groups, rest } = groupsOf(attempts, without);
    const group = groups[position - 1];
    if (!group) return rows;
    group.push(id);
    return [...groups.flat(), ...rest];
};
