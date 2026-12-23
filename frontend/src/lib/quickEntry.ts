import { matchPath } from "react-router-dom";
import { Competition as WCIF, getRoundInfoFromWcif } from "wcif-helpers";

import { roundFormats } from "./constants";
import { Attempt, AttemptStatus, AttemptType, Person } from "./interfaces";
import {
    autocompleteTimeAttemptResult,
    inputToAttemptResult,
    isValid,
} from "./resultFormatters";

export interface AttemptOption {
    /** "1"…"5", "E1", "E2" */
    value: string;
    attemptNumber: number;
    type: AttemptType;
    title: string;
}

/** What a scramble set usually has; a redo can need more */
const EXTRA_ATTEMPTS = 2;
const DEFAULT_ATTEMPTS = 5;

export const getNumberOfAttempts = (roundId: string, wcif?: WCIF) => {
    const format = wcif
        ? getRoundInfoFromWcif(roundId, wcif)?.format
        : undefined;
    return (
        roundFormats.find((f) => f.format === format)?.numberOfAttempts ??
        DEFAULT_ATTEMPTS
    );
};

type ExistingAttempt = Pick<Attempt, "attemptNumber" | "type"> &
    Partial<Pick<Attempt, "status" | "replacedBy">>;

const isWaitingForExtra = (attempt: ExistingAttempt) =>
    attempt.status === AttemptStatus.EXTRA_GIVEN && !attempt.replacedBy;

/** Enough extras for the ones that exist and for every attempt waiting */
const getExtrasCount = (existing: ExistingAttempt[]) => {
    const extras = existing.filter(
        (attempt) => attempt.type === AttemptType.EXTRA_ATTEMPT
    );
    return Math.max(
        EXTRA_ATTEMPTS,
        extras.length + existing.filter(isWaitingForExtra).length,
        ...extras.map((attempt) => attempt.attemptNumber)
    );
};

/**
 * Standard attempts for the round's format, then the extras. An attempt being
 * edited keeps its own number, even past the format.
 */
export const getAttemptOptions = (
    numberOfAttempts: number,
    existing: ExistingAttempt[] = [],
    edited?: ExistingAttempt
): AttemptOption[] => [
    ...[
        ...Array.from({ length: numberOfAttempts }, (_, i) => i + 1),
        ...(edited?.type === AttemptType.STANDARD_ATTEMPT &&
        edited.attemptNumber > numberOfAttempts
            ? [edited.attemptNumber]
            : []),
    ].map((attemptNumber) => ({
        value: String(attemptNumber),
        attemptNumber,
        type: AttemptType.STANDARD_ATTEMPT,
        title: `Attempt ${attemptNumber}`,
    })),
    ...Array.from({ length: getExtrasCount(existing) }, (_, i) => ({
        value: `E${i + 1}`,
        attemptNumber: i + 1,
        type: AttemptType.EXTRA_ATTEMPT,
        title: `Extra attempt ${i + 1}`,
    })),
];

/**
 * For a grantee whose access can't give extras: the extras a delegate
 * already gave and the competitor hasn't done yet, and no others. Entering
 * one only records the redo; offering more would give an extra.
 */
export const limitExtrasToWaiting = (
    options: AttemptOption[],
    existing: ExistingAttempt[]
): AttemptOption[] => {
    const taken = new Set(
        existing.map((attempt) => `${attempt.type}:${attempt.attemptNumber}`)
    );
    let waiting = existing.filter(isWaitingForExtra).length;
    return options.filter((option) => {
        if (option.type !== AttemptType.EXTRA_ATTEMPT) return true;
        if (
            waiting === 0 ||
            taken.has(`${option.type}:${option.attemptNumber}`)
        )
            return false;
        waiting -= 1;
        return true;
    });
};

/**
 * The first standard attempt the competitor doesn't have yet, otherwise the
 * first unused extra, or null when every attempt offered is taken. An
 * attempt waiting for a redo comes first, as it does at a station.
 */
export const getFreeAttemptValue = (
    options: AttemptOption[],
    existing: ExistingAttempt[]
): string | null => {
    const taken = new Set(
        existing.map((attempt) => `${attempt.type}:${attempt.attemptNumber}`)
    );
    const next = options.find(
        (option) =>
            !taken.has(`${option.type}:${option.attemptNumber}`) &&
            (option.type === AttemptType.EXTRA_ATTEMPT ||
                !existing.some(isWaitingForExtra))
    );
    return next?.value ?? null;
};

/** getFreeAttemptValue, falling back to attempt 1 when every one is taken */
export const getNextAttemptValue = (
    options: AttemptOption[],
    existing: ExistingAttempt[]
) => getFreeAttemptValue(options, existing) ?? options[0]?.value ?? "1";

/**
 * Competitors registered for the event who can compete, matching the query
 * by name or exact registrant ID.
 */
export const matchCompetitors = (
    persons: Person[],
    wcif: WCIF,
    eventId: string,
    query: string,
    limit = 5
): Person[] => {
    const search = query.trim().toLowerCase();
    if (!search) return [];
    const registered = new Set(
        wcif.persons
            .filter((p) => p.registration?.eventIds.includes(eventId))
            .map((p) => p.registrantId)
    );
    return persons
        .filter(
            (person) =>
                person.canCompete &&
                person.registrantId !== undefined &&
                registered.has(person.registrantId) &&
                (person.name.toLowerCase().includes(search) ||
                    String(person.registrantId) === search)
        )
        .slice(0, limit);
};

export const isRegisteredFor = (person: Person, wcif: WCIF, eventId: string) =>
    wcif.persons.some(
        (p) =>
            p.registrantId === person.registrantId &&
            !!p.registration?.eventIds.includes(eventId)
    );

/** Centiseconds for a typed time ("984", "9.84", "1:02.31"), or null */
export const parseQuickTime = (input: string): number | null => {
    if (!input || !isValid(input)) return null;
    const value = autocompleteTimeAttemptResult(inputToAttemptResult(input));
    return value > 0 ? value : null;
};

/** Rounds in progress, each with the rooms and groups running it */
export const getQuickEntryRounds = (
    rooms: { name: string; currentGroupIds: string[] }[]
): { roundId: string; meta: string }[] => {
    const metas = new Map<string, string[]>();
    for (const room of rooms) {
        for (const groupId of room.currentGroupIds) {
            const [roundId, group] = groupId.split("-g");
            metas.set(roundId, [
                ...(metas.get(roundId) ?? []),
                `${room.name} · Group ${group}`,
            ]);
        }
    }
    return [...metas].map(([roundId, list]) => ({
        roundId,
        meta: list.join(", "),
    }));
};

/** What a grantee may enter in one round; a delegate has no limits */
export interface QuickEntryScope {
    personIds: Set<string>;
    /** Extra attempts too: a grant that can give extras */
    canEnterExtras: boolean;
}

/**
 * Per round, the competitors a grantee may enter attempts for: those the
 * active grants with "Add an attempt" cover (SPEC-013). The server refuses
 * anyone else.
 */
export const getGrantScopes = (
    grants: {
        roundId: string;
        active: boolean;
        permissions: string[];
        personIds: string[];
    }[]
): Map<string, QuickEntryScope> => {
    const scopes = new Map<string, QuickEntryScope>();
    for (const grant of grants) {
        if (!grant.active || !grant.permissions.includes("ADD_ATTEMPT"))
            continue;
        const scope = scopes.get(grant.roundId) ?? {
            personIds: new Set<string>(),
            canEnterExtras: false,
        };
        grant.personIds.forEach((id) => scope.personIds.add(id));
        scope.canEnterExtras ||= grant.permissions.includes("GIVE_EXTRA");
        scopes.set(grant.roundId, scope);
    }
    return scopes;
};

/**
 * Where "Enter attempt" shows: the header button for delegates and users
 * whose delegate access can add attempts, the phone button on the results
 * pages. A grantee's Results tab is the public one, so theirs is on
 * Incidents.
 */
export const getQuickEntryPlacement = ({
    useFkmTimeDevices,
    isDelegate,
    canAddAttempts,
    pathname,
}: {
    useFkmTimeDevices: boolean;
    isDelegate: boolean;
    /** True for a delegate too */
    canAddAttempts: boolean;
    pathname: string;
}) => {
    const canEnterAttempts = useFkmTimeDevices && canAddAttempts;
    const onFabPage =
        pathname === "/results" ||
        !!matchPath("/results/round/:id", pathname) ||
        (!isDelegate && !!matchPath("/incidents/*", pathname));
    return { canEnterAttempts, showFab: canEnterAttempts && onFabPage };
};
