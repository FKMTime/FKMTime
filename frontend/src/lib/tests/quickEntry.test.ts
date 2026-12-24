import { describe, expect, it } from "vitest";
import { Competition } from "wcif-helpers";

import { AttemptType, Person } from "@/lib/interfaces";
import { AttemptStatus } from "@/lib/interfaces";
import {
    getAttemptOptions,
    getFreeAttemptValue,
    getGrantScopes,
    getNextAttemptValue,
    getNumberOfAttempts,
    getQuickEntryPlacement,
    getQuickEntryRounds,
    limitExtrasToWaiting,
    matchCompetitors,
    parseQuickTime,
} from "@/lib/quickEntry";
import { reformatInput } from "@/lib/resultFormatters";

const wcif = {
    events: [
        { id: "333", rounds: [{ id: "333-r1", format: "a" }] },
        { id: "666", rounds: [{ id: "666-r1", format: "m" }] },
    ],
    persons: [
        { registrantId: 1, registration: { eventIds: ["333"] } },
        { registrantId: 2, registration: { eventIds: ["333", "666"] } },
        { registrantId: 3, registration: { eventIds: ["666"] } },
        { registrantId: 4, registration: { eventIds: ["333"] } },
    ],
} as unknown as Competition;

const person = (registrantId: number, name: string, canCompete = true) =>
    ({ id: `p${registrantId}`, registrantId, name, canCompete }) as Person;

const persons = [
    person(1, "Anna Example"),
    person(2, "Jan Sample"),
    person(3, "Anna Other"),
    person(4, "Annabel Test", false),
];

describe("quick entry", () => {
    it("offers the round's attempts and two extras", () => {
        expect(getNumberOfAttempts("666-r1", wcif)).toBe(3);
        const options = getAttemptOptions(getNumberOfAttempts("666-r1", wcif));
        expect(options.map((o) => o.value)).toEqual([
            "1",
            "2",
            "3",
            "E1",
            "E2",
        ]);
        expect(options[3]).toMatchObject({
            attemptNumber: 1,
            type: AttemptType.EXTRA_ATTEMPT,
        });
    });

    it("matches registered competitors by name or registrant ID", () => {
        expect(
            matchCompetitors(persons, wcif, "333", "anna").map((p) => p.name)
        ).toEqual(["Anna Example"]);
        expect(
            matchCompetitors(persons, wcif, "666", "2").map((p) => p.name)
        ).toEqual(["Jan Sample"]);
        expect(matchCompetitors(persons, wcif, "333", " ")).toEqual([]);
    });

    it("parses typed digits into centiseconds", () => {
        expect(parseQuickTime(reformatInput("984"))).toBe(984);
        expect(parseQuickTime(reformatInput("10231"))).toBe(6231);
        expect(parseQuickTime("")).toBeNull();
        expect(parseQuickTime("9:99.99")).toBeNull();
    });

    it("lists rounds in progress with the rooms and groups running them", () => {
        expect(
            getQuickEntryRounds([
                { name: "Main room", currentGroupIds: ["333-r1-g2"] },
                {
                    name: "Side room",
                    currentGroupIds: ["333-r1-g3", "pyram-r1-g1"],
                },
            ])
        ).toEqual([
            {
                roundId: "333-r1",
                meta: "Main room · Group 2, Side room · Group 3",
            },
            { roundId: "pyram-r1", meta: "Side room · Group 1" },
        ]);
    });
});

describe("getAttemptOptions for a redo", () => {
    const waiting = (attemptNumber: number) => ({
        attemptNumber,
        type: AttemptType.STANDARD_ATTEMPT,
        status: AttemptStatus.EXTRA_GIVEN,
        replacedBy: null,
    });
    const extras = (options: { value: string }[]) =>
        options.map((o) => o.value).filter((v) => v.startsWith("E"));

    it("offers an extra for every attempt waiting for a redo", () => {
        expect(
            extras(getAttemptOptions(5, [1, 2, 3, 4, 5].map(waiting)))
        ).toEqual(["E1", "E2", "E3", "E4", "E5"]);
    });

    it("keeps extras that already exist", () => {
        const extra = { attemptNumber: 4, type: AttemptType.EXTRA_ATTEMPT };
        expect(extras(getAttemptOptions(5, [extra]))).toEqual([
            "E1",
            "E2",
            "E3",
            "E4",
        ]);
    });
});

describe("getAttemptOptions for an attempt numbered past the format", () => {
    const past = { attemptNumber: 5, type: AttemptType.STANDARD_ATTEMPT };
    const values = (options: { value: string }[]) =>
        options.map((o) => o.value);

    it("offers its own number while it is edited", () => {
        expect(values(getAttemptOptions(3, [past], past))).toEqual([
            "1",
            "2",
            "3",
            "5",
            "E1",
            "E2",
        ]);
    });

    it("doesn't offer it for another attempt", () => {
        expect(values(getAttemptOptions(3, [past]))).not.toContain("5");
    });
});

describe("getNextAttemptValue", () => {
    const options = getAttemptOptions(5);
    const standard = (attemptNumber: number) => ({
        attemptNumber,
        type: AttemptType.STANDARD_ATTEMPT,
    });
    const extra = (attemptNumber: number) => ({
        attemptNumber,
        type: AttemptType.EXTRA_ATTEMPT,
    });

    it("starts at attempt 1 without attempts", () => {
        expect(getNextAttemptValue(options, [])).toBe("1");
    });

    it("picks the first missing standard attempt", () => {
        expect(getNextAttemptValue(options, [standard(1), standard(2)])).toBe(
            "3"
        );
        expect(getNextAttemptValue(options, [standard(1), standard(3)])).toBe(
            "2"
        );
    });

    it("moves on to unused extras once every standard attempt exists", () => {
        const all = [1, 2, 3, 4, 5].map(standard);
        expect(getNextAttemptValue(options, all)).toBe("E1");
        expect(getNextAttemptValue(options, [...all, extra(1)])).toBe("E2");
    });

    it("goes to the next extra while attempts wait for a redo", () => {
        const waiting = {
            ...standard(1),
            status: AttemptStatus.EXTRA_GIVEN,
            replacedBy: null,
        };
        expect(getNextAttemptValue(options, [waiting, standard(2)])).toBe("E1");
        expect(
            getNextAttemptValue(options, [waiting, standard(2), extra(1)])
        ).toBe("E2");
    });

    it("falls back to attempt 1 when everything is taken", () => {
        const all = [...[1, 2, 3, 4, 5].map(standard), extra(1), extra(2)];
        expect(getNextAttemptValue(options, all)).toBe("1");
    });
});

describe("getFreeAttemptValue", () => {
    const options = getAttemptOptions(5);
    const taken = (type: AttemptType) => (attemptNumber: number) => ({
        attemptNumber,
        type,
    });

    it("picks the next free attempt like getNextAttemptValue", () => {
        expect(
            getFreeAttemptValue(
                options,
                [1, 2].map(taken(AttemptType.STANDARD_ATTEMPT))
            )
        ).toBe("3");
    });

    it("has none when every attempt is taken", () => {
        const all = [
            ...[1, 2, 3, 4, 5].map(taken(AttemptType.STANDARD_ATTEMPT)),
            ...[1, 2].map(taken(AttemptType.EXTRA_ATTEMPT)),
        ];
        expect(getFreeAttemptValue(options, all)).toBeNull();
    });
});

describe("getGrantScopes", () => {
    const grant = (fields: object) => ({
        roundId: "333-r1",
        active: true,
        permissions: ["ADD_ATTEMPT"],
        personIds: ["p1"],
        ...fields,
    });

    it("covers the competitors of active grants that can add attempts", () => {
        const scopes = getGrantScopes([
            grant({}),
            grant({ personIds: ["p2"], permissions: ["GIVE_EXTRA"] }),
            grant({ personIds: ["p3"], active: false }),
        ]);
        expect([...scopes.keys()]).toEqual(["333-r1"]);
        expect([...(scopes.get("333-r1")?.personIds ?? [])]).toEqual(["p1"]);
    });

    it("allows extras only with a grant that can give them", () => {
        expect(getGrantScopes([grant({})]).get("333-r1")?.canEnterExtras).toBe(
            false
        );
        expect(
            getGrantScopes([
                grant({ permissions: ["ADD_ATTEMPT", "GIVE_EXTRA"] }),
            ]).get("333-r1")?.canEnterExtras
        ).toBe(true);
    });

    it("has no round for a user without such a grant", () => {
        expect(getGrantScopes([grant({ permissions: [] })]).size).toBe(0);
    });
});

describe("getQuickEntryPlacement", () => {
    const delegate = {
        useFkmTimeDevices: true,
        isDelegate: true,
        canAddAttempts: true,
    };
    const grantee = { ...delegate, isDelegate: false };

    it("shows the phone button to delegates on the results pages only", () => {
        expect(
            getQuickEntryPlacement({ ...delegate, pathname: "/results" })
        ).toEqual({ canEnterAttempts: true, showFab: true });
        expect(
            getQuickEntryPlacement({
                ...delegate,
                pathname: "/results/round/333-r1",
            }).showFab
        ).toBe(true);
        expect(
            getQuickEntryPlacement({ ...delegate, pathname: "/incidents" })
                .showFab
        ).toBe(false);
    });

    it("lets a grantee who can add attempts enter them from Incidents", () => {
        expect(
            getQuickEntryPlacement({ ...grantee, pathname: "/incidents" })
        ).toEqual({ canEnterAttempts: true, showFab: true });
        expect(
            getQuickEntryPlacement({ ...grantee, pathname: "/" }).showFab
        ).toBe(false);
    });

    it("shows nothing to a grantee whose access can't add attempts", () => {
        expect(
            getQuickEntryPlacement({
                ...grantee,
                canAddAttempts: false,
                pathname: "/incidents",
            })
        ).toEqual({ canEnterAttempts: false, showFab: false });
    });

    it("shows nothing without FKMTime devices", () => {
        expect(
            getQuickEntryPlacement({
                ...delegate,
                useFkmTimeDevices: false,
                pathname: "/results",
            })
        ).toEqual({ canEnterAttempts: false, showFab: false });
    });
});

describe("limitExtrasToWaiting", () => {
    const standard = (
        attemptNumber: number,
        status = AttemptStatus.STANDARD
    ) => ({
        attemptNumber,
        type: AttemptType.STANDARD_ATTEMPT,
        status,
    });
    const values = (existing: Parameters<typeof limitExtrasToWaiting>[1]) =>
        limitExtrasToWaiting(getAttemptOptions(5, existing), existing).map(
            (option) => option.value
        );

    it("offers no extra when none is waiting", () => {
        expect(values([standard(1)])).toEqual(["1", "2", "3", "4", "5"]);
    });

    it("offers one extra per extra given and not yet done", () => {
        expect(values([standard(1, AttemptStatus.EXTRA_GIVEN)])).toEqual([
            "1",
            "2",
            "3",
            "4",
            "5",
            "E1",
        ]);
    });

    it("skips extras already entered", () => {
        expect(
            values([
                { ...standard(1, AttemptStatus.EXTRA_GIVEN), replacedBy: 1 },
                { attemptNumber: 1, type: AttemptType.EXTRA_ATTEMPT },
                standard(2, AttemptStatus.EXTRA_GIVEN),
            ])
        ).toEqual(["1", "2", "3", "4", "5", "E2"]);
    });
});
