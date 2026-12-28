import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { competitionAtom } from "@/lib/atoms";
import { createAttempt } from "@/lib/attempt";
import { DNF_VALUE } from "@/lib/constants";
import {
    AttemptStatus,
    AttemptType,
    Competition,
    Person,
} from "@/lib/interfaces";
import { clearQueryCache } from "@/lib/queryCache";
import { QuickEntryScope } from "@/lib/quickEntry";
import { getResultsByRoundId } from "@/lib/results";
import { renderWithQueryClient } from "@/test/queryClient";

import QuickEnterAttemptModal from "./QuickEnterAttemptModal";

vi.mock("@/lib/persons", () => {
    const mocks = {
        getAllPersons: vi.fn().mockResolvedValue([
            {
                id: "p1",
                registrantId: 7,
                name: "Anna Example",
                canCompete: true,
            } as Person,
            {
                id: "p2",
                registrantId: 8,
                name: "Anna Sample",
                canCompete: true,
            } as Person,
        ]),
    };
    return {
        ...mocks,
        allPersonsQuery: {
            key: "person/all?",
            fetch: () => mocks.getAllPersons(),
        },
    };
});
vi.mock("@/lib/attempt", () => ({
    createAttempt: vi.fn(),
}));
vi.mock("@/lib/results", () => {
    const mocks = {
        getResultsByRoundId: vi.fn(),
    };
    return {
        ...mocks,
        roundResultsQuery: (roundId: string) => ({
            key: `result/round/${roundId}`,
            fetch: () => mocks.getResultsByRoundId(roundId),
        }),
    };
});
vi.mock("@/hooks/useToast", () => ({
    useToast: () => ({ toast: vi.fn() }),
}));

const competition = {
    wcif: {
        events: [{ id: "333", rounds: [{ id: "333-r1", format: "a" }] }],
        persons: [7, 8].map((registrantId) => ({
            registrantId,
            registration: { eventIds: ["333"] },
        })),
    },
} as unknown as Competition;

const twoRounds = {
    wcif: {
        ...competition.wcif,
        events: [
            {
                id: "333",
                rounds: [
                    { id: "333-r1", format: "a" },
                    { id: "333-r2", format: "a" },
                ],
            },
        ],
    },
} as unknown as Competition;

const withTimeLimit = {
    wcif: {
        ...competition.wcif,
        events: [
            {
                id: "333",
                rounds: [
                    {
                        id: "333-r1",
                        format: "a",
                        timeLimit: {
                            centiseconds: 1000,
                            cumulativeRoundIds: [],
                        },
                    },
                ],
            },
        ],
    },
} as unknown as Competition;

const renderModal = (
    onClose = vi.fn(),
    scopes?: Map<string, QuickEntryScope>,
    competitionValue: Competition = competition
) => {
    const store = createStore();
    store.set(competitionAtom, competitionValue);
    renderWithQueryClient(
        <Provider store={store}>
            <QuickEnterAttemptModal
                isOpen
                onClose={onClose}
                roundOptions={[
                    { roundId: "333-r1", meta: "Main room · Group 1" },
                ]}
                scopes={scopes}
            />
        </Provider>
    );
    return onClose;
};

beforeEach(() => clearQueryCache());

describe("QuickEnterAttemptModal", () => {
    beforeEach(() => {
        vi.mocked(createAttempt).mockReset();
        vi.mocked(getResultsByRoundId).mockResolvedValue([]);
        localStorage.setItem(
            "fkmtime-events",
            JSON.stringify([
                { id: "333", name: "3x3x3 Cube", shortName: "3x3" },
            ])
        );
    });

    it("saves an attempt from the keyboard alone", async () => {
        vi.mocked(createAttempt).mockResolvedValue({ status: 201 } as never);
        const onClose = renderModal();

        const user = userEvent.setup();
        expect(document.activeElement).toBe(
            screen.getByPlaceholderText("Type a name or registrant ID")
        );
        await user.keyboard("anna{Enter}");
        expect(screen.getByText("Anna Example")).toBeTruthy();
        const time = screen.getByLabelText("Time");
        await waitFor(() => expect(document.activeElement).toBe(time));

        const attempts = screen.getAllByRole("radio", { name: /attempt \d/i });
        const steps = attempts.length - 1;
        for (let i = 0; i < steps; i++) await user.tab({ shift: true });
        expect(document.activeElement).toBe(
            screen.getByRole("radio", { name: "Attempt 2" })
        );
        await user.keyboard(" ");
        for (let i = 0; i < steps; i++) await user.tab();
        expect(document.activeElement).toBe(time);
        await user.keyboard("984{Enter}");

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(createAttempt).toHaveBeenCalledWith(
            expect.objectContaining({
                roundId: "333-r1",
                competitorId: "p1",
                attemptNumber: 2,
                type: AttemptType.STANDARD_ATTEMPT,
                value: 984,
                penalty: 0,
            })
        );
    });

    it("saves a time over the round's time limit as a DNF", async () => {
        vi.mocked(createAttempt).mockResolvedValue({ status: 201 } as never);
        const onClose = renderModal(vi.fn(), undefined, withTimeLimit);

        await userEvent.type(
            screen.getByPlaceholderText("Type a name or registrant ID"),
            "anna{Enter}"
        );
        await userEvent.type(screen.getByLabelText("Time"), "1234{Enter}");

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(createAttempt).toHaveBeenCalledWith(
            expect.objectContaining({ value: 1234, penalty: DNF_VALUE })
        );
    });

    it("preselects the competitor's next free attempt", async () => {
        vi.mocked(getResultsByRoundId).mockResolvedValue([
            {
                person: { id: "p1" },
                attempts: [1, 2].map((attemptNumber) => ({
                    attemptNumber,
                    type: AttemptType.STANDARD_ATTEMPT,
                })),
            },
        ]);
        renderModal();
        await waitFor(() => expect(getResultsByRoundId).toHaveBeenCalled());

        await userEvent.type(
            screen.getByPlaceholderText("Type a name or registrant ID"),
            "anna{Enter}"
        );
        expect(
            screen
                .getByRole("radio", { name: "Attempt 3" })
                .getAttribute("aria-checked")
        ).toBe("true");
    });

    it("says when the competitor has no attempt left to enter", async () => {
        vi.mocked(getResultsByRoundId).mockResolvedValue([
            {
                person: { id: "p1" },
                attempts: [
                    ...[1, 2, 3, 4, 5].map((attemptNumber) => ({
                        attemptNumber,
                        type: AttemptType.STANDARD_ATTEMPT,
                    })),
                    ...[1, 2].map((attemptNumber) => ({
                        attemptNumber,
                        type: AttemptType.EXTRA_ATTEMPT,
                    })),
                ],
            },
        ]);
        renderModal();
        await waitFor(() => expect(getResultsByRoundId).toHaveBeenCalled());

        await userEvent.type(
            screen.getByPlaceholderText("Type a name or registrant ID"),
            "example{Enter}"
        );
        expect(
            screen.getByText("No attempt left to enter for Anna Example.")
        ).toBeTruthy();
        expect(
            screen.queryByRole("radio", { checked: true, name: /attempt/i })
        ).toBeNull();
        const save = screen.getByRole("button", { name: "Save attempt" });
        expect((save as HTMLButtonElement).disabled).toBe(true);

        await userEvent.type(screen.getByLabelText("Time"), "984{Enter}");
        expect(createAttempt).not.toHaveBeenCalled();
    });

    it("picks a free attempt again after moving to a round with one", async () => {
        vi.mocked(createAttempt).mockResolvedValue({ status: 201 } as never);
        vi.mocked(getResultsByRoundId).mockImplementation(async (roundId) =>
            roundId === "333-r1"
                ? [
                      {
                          person: { id: "p1" },
                          attempts: [
                              ...[1, 2, 3, 4, 5].map((attemptNumber) => ({
                                  attemptNumber,
                                  type: AttemptType.STANDARD_ATTEMPT,
                              })),
                              ...[1, 2].map((attemptNumber) => ({
                                  attemptNumber,
                                  type: AttemptType.EXTRA_ATTEMPT,
                              })),
                          ],
                      },
                  ]
                : []
        );
        const onClose = vi.fn();
        const store = createStore();
        store.set(competitionAtom, twoRounds);
        renderWithQueryClient(
            <Provider store={store}>
                <QuickEnterAttemptModal
                    isOpen
                    onClose={onClose}
                    roundOptions={[
                        { roundId: "333-r1", meta: "Main room · Group 1" },
                        { roundId: "333-r2", meta: "Side room · Group 1" },
                    ]}
                />
            </Provider>
        );
        await waitFor(() => expect(getResultsByRoundId).toHaveBeenCalled());
        await userEvent.type(
            screen.getByPlaceholderText("Type a name or registrant ID"),
            "example{Enter}"
        );
        expect(screen.getByText(/No attempt left to enter/)).toBeTruthy();

        await userEvent.click(screen.getByRole("button", { name: /Round 2/ }));
        await waitFor(() =>
            expect(
                screen
                    .getByRole("radio", { name: "Attempt 1" })
                    .getAttribute("aria-checked")
            ).toBe("true")
        );
        await userEvent.type(screen.getByLabelText("Time"), "984{Enter}");
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(createAttempt).toHaveBeenCalledWith(
            expect.objectContaining({ roundId: "333-r2", attemptNumber: 1 })
        );
    });

    it("explains what is missing instead of saving", async () => {
        renderModal();
        await userEvent.click(
            screen.getByRole("button", { name: "Save attempt" })
        );
        expect(screen.getByRole("alert").textContent).toContain(
            "Choose a competitor."
        );
        expect(createAttempt).not.toHaveBeenCalled();
    });

    describe("for a user with delegate access", () => {
        const grantee = (canEnterExtras: boolean) =>
            new Map([
                ["333-r1", { personIds: new Set(["p2"]), canEnterExtras }],
            ]);

        it("offers only the competitors their access covers", async () => {
            renderModal(vi.fn(), grantee(false));
            await userEvent.type(
                screen.getByPlaceholderText("Type a name or registrant ID"),
                "anna"
            );
            const options = await screen.findAllByRole("option");
            expect(options.map((option) => option.textContent)).toEqual([
                "Anna Sample#8",
            ]);

            await userEvent.clear(
                screen.getByPlaceholderText("Type a name or registrant ID")
            );
            await userEvent.type(
                screen.getByPlaceholderText("Type a name or registrant ID"),
                "7"
            );
            expect(
                screen.getByText(
                    /No competitor in your delegate access matches/
                )
            ).toBeTruthy();
        });

        it("lets them enter the redo of an extra a delegate gave", async () => {
            vi.mocked(createAttempt).mockResolvedValue({
                status: 201,
            } as never);
            vi.mocked(getResultsByRoundId).mockResolvedValue([
                {
                    person: { id: "p2" },
                    attempts: [
                        {
                            attemptNumber: 1,
                            type: AttemptType.STANDARD_ATTEMPT,
                            status: AttemptStatus.EXTRA_GIVEN,
                        },
                    ],
                },
            ]);
            const onClose = renderModal(vi.fn(), grantee(false));
            await waitFor(() => expect(getResultsByRoundId).toHaveBeenCalled());
            await userEvent.type(
                screen.getByPlaceholderText("Type a name or registrant ID"),
                "sample{Enter}"
            );
            expect(
                screen
                    .getByRole("radio", { name: "Extra attempt 1" })
                    .getAttribute("aria-checked")
            ).toBe("true");
            expect(
                screen.queryByRole("radio", { name: "Extra attempt 2" })
            ).toBeNull();

            await userEvent.type(screen.getByLabelText("Time"), "984{Enter}");
            await waitFor(() => expect(onClose).toHaveBeenCalled());
            expect(createAttempt).toHaveBeenCalledWith(
                expect.objectContaining({
                    competitorId: "p2",
                    attemptNumber: 1,
                    type: AttemptType.EXTRA_ATTEMPT,
                })
            );
        });

        it("hides extra attempts unless their access can give extras", async () => {
            renderModal(vi.fn(), grantee(false));
            await userEvent.type(
                screen.getByPlaceholderText("Type a name or registrant ID"),
                "sample{Enter}"
            );
            expect(
                screen.queryByRole("radio", { name: /Extra attempt/ })
            ).toBeNull();
            cleanup();

            renderModal(vi.fn(), grantee(true));
            await userEvent.type(
                screen.getByPlaceholderText("Type a name or registrant ID"),
                "sample{Enter}"
            );
            expect(
                screen.getByRole("radio", { name: "Extra attempt 1" })
            ).toBeTruthy();
        });
    });
});
