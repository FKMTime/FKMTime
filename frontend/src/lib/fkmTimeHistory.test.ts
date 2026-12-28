import { describe, expect, it } from "vitest";

import {
    earlierFKMTimeRoles,
    isFirstFKMTimeCompetition,
} from "./fkmTimeHistory";
import { FKMTimeHistory, Person } from "./interfaces";

const history = (counts: Partial<FKMTimeHistory>): FKMTimeHistory => ({
    competed: 0,
    judged: 0,
    scrambled: 0,
    ran: 0,
    fetchedAt: "2026-03-01T10:00:00.000Z",
    ...counts,
});

const person = (fkmTimeHistory?: FKMTimeHistory | null) =>
    ({ id: "p1", name: "Alex Doe", fkmTimeHistory }) as Person;

describe("isFirstFKMTimeCompetition", () => {
    it("is true only when every count is known and zero", () => {
        expect(isFirstFKMTimeCompetition(person(history({})))).toBe(true);
    });

    it.each(["competed", "judged", "scrambled", "ran"] as const)(
        "is false when the person has %s",
        (role) => {
            expect(
                isFirstFKMTimeCompetition(person(history({ [role]: 1 })))
            ).toBe(false);
        }
    );

    it("is false while the counts are unknown", () => {
        expect(isFirstFKMTimeCompetition(person(null))).toBe(false);
        expect(isFirstFKMTimeCompetition(person())).toBe(false);
    });
});

describe("earlierFKMTimeRoles", () => {
    it("lists the roles they had at earlier competitions", () => {
        expect(
            earlierFKMTimeRoles(
                history({ competed: 2, judged: 1, scrambled: 1, ran: 1 })
            )
        ).toBe("Competitor at 2 · Judge at 1 · Scrambler at 1 · Runner at 1");
        expect(earlierFKMTimeRoles(history({ competed: 2, ran: 1 }))).toBe(
            "Competitor at 2 · Runner at 1"
        );
    });
});
