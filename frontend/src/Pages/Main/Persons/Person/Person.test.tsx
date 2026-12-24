import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { competitionAtom } from "@/lib/atoms";
import {
    AttemptStatus,
    Competition,
    Person as PersonData,
} from "@/lib/interfaces";
import { isDelegate } from "@/lib/permissions";
import { getPersonById, updatePerson } from "@/lib/persons";
import { clearQueryCache, QueryError } from "@/lib/queryCache";
import { getWarningsForPerson, issueWarning } from "@/lib/warnings";
import { renderWithQueryClient } from "@/test/queryClient";

import Person from "./Person";

const person = {
    id: "p1",
    registrantId: 7,
    name: "Anna Example",
    wcaId: "2019EXAM01",
} as PersonData;

vi.mock("@/lib/persons", () => {
    const mocks = {
        getPersonById: vi.fn(() => Promise.resolve(person)),
        updatePerson: vi.fn(() =>
            Promise.resolve({ status: 200, isPhone: false })
        ),
    };
    return {
        ...mocks,
        personQuery: (id: string) => ({
            key: `person/${id}`,
            fetch: () => mocks.getPersonById(),
        }),
    };
});
vi.mock("@/lib/results", () => {
    const mocks = {
        getAllResultsByPersonId: vi.fn(() => Promise.resolve([])),
    };
    return {
        ...mocks,
        personResultsQuery: (id: string) => ({
            key: `result/person/${id}`,
            fetch: () => mocks.getAllResultsByPersonId(),
        }),
    };
});
vi.mock("@/lib/attendance", async (importOriginal) => {
    const mocks = {
        ...(await importOriginal<object>()),
        getStaffActivitiesByPersonId: vi.fn(() => Promise.resolve([])),
    };
    return {
        ...mocks,
        personStaffActivitiesQuery: (id: string) => ({
            key: `attendance/person/${id}`,
            fetch: () => mocks.getStaffActivitiesByPersonId(),
        }),
    };
});
vi.mock("@/lib/warnings", () => {
    const mocks = {
        getWarningsForPerson: vi.fn(() =>
            Promise.resolve([
                {
                    id: "w1",
                    description: "Left the station early",
                    createdAt: "2026-04-18T10:00:00Z",
                    createdBy: { fullName: "Dana Delegate" },
                },
            ])
        ),
        deleteWarning: vi.fn(),
        issueWarning: vi.fn(() => Promise.resolve(201)),
    };
    return {
        ...mocks,
        personWarningsQuery: (id: string) => ({
            key: `incident/warnings/person/${id}`,
            fetch: () => mocks.getWarningsForPerson(),
        }),
    };
});
vi.mock("@/lib/incidents", () => {
    const mocks = {
        getIncidentsForPerson: vi.fn(() =>
            Promise.resolve({
                attempts: [
                    {
                        id: "a1",
                        attemptNumber: 2,
                        value: 1234,
                        penalty: 0,
                        status: AttemptStatus.EXTRA_GIVEN,
                        solvedAt: "2026-04-18T08:10:00Z",
                        result: {
                            id: "r1",
                            roundId: "333-r1",
                            eventId: "333",
                            person: { id: "p2", name: "Ben Example" },
                        },
                    },
                ],
                manual: [
                    {
                        id: "m1",
                        roundId: "333-r1",
                        description: "Misscramble reported late",
                    },
                ],
                noteworthy: [],
            })
        ),
    };
    return {
        ...mocks,
        personIncidentsQuery: (id: string) => ({
            key: `incident/person/${id}`,
            fetch: () => mocks.getIncidentsForPerson(),
        }),
    };
});
vi.mock("@/lib/permissions", () => ({
    isDelegate: vi.fn(() => true),
    isOrganizerOrDelegate: vi.fn(() => true),
    isStageLeaderOrOrganizerOrDelegate: vi.fn(() => true),
}));

const competition = {
    useFkmTimeDevices: true,
    wcif: {
        events: [],
        schedule: {
            venues: [
                {
                    timezone: "UTC",
                    rooms: [
                        {
                            name: "Main Hall",
                            activities: [
                                {
                                    id: 1,
                                    activityCode: "333-r1",
                                    name: "3x3x3 Cube, Round 1",
                                    startTime: "2026-04-18T08:00:00Z",
                                    endTime: "2026-04-18T09:00:00Z",
                                    childActivities: [
                                        {
                                            id: 11,
                                            activityCode: "333-r1-g1",
                                            name: "",
                                            startTime: "2026-04-18T08:00:00Z",
                                            endTime: "2026-04-18T09:00:00Z",
                                            childActivities: [],
                                        },
                                    ],
                                },
                            ],
                        },
                    ],
                },
            ],
        },
        persons: [
            {
                registrantId: 7,
                assignments: [
                    {
                        activityId: 11,
                        assignmentCode: "staff-judge",
                        stationNumber: 3,
                    },
                ],
            },
        ],
    },
} as unknown as Competition;

const renderAt = (path: string) => {
    const store = createStore();
    store.set(competitionAtom, competition);
    renderWithQueryClient(
        <Provider store={store}>
            <MemoryRouter initialEntries={[path]}>
                <Routes>
                    <Route path="/persons/:id/:tab?" element={<Person />} />
                </Routes>
            </MemoryRouter>
        </Provider>
    );
};

beforeEach(() => {
    clearQueryCache();
    vi.clearAllMocks();
});

describe("Person", () => {
    beforeEach(() => vi.mocked(isDelegate).mockReturnValue(true));

    it("opens on the overview with the person's status", async () => {
        renderAt("/persons/p1");
        expect(
            await screen.findByRole("tab", { name: /Overview/, selected: true })
        ).toBeTruthy();
        expect(screen.getByText("Not checked in")).toBeTruthy();
        expect(screen.getByText("No card")).toBeTruthy();
        expect(
            await screen.findByRole("link", { name: /1 warning/ })
        ).toBeTruthy();
    });

    it("says so when there is no such person", async () => {
        vi.mocked(getPersonById).mockRejectedValue(new QueryError(404));
        renderAt("/persons/bad");
        await screen.findByText("This person doesn't exist.");
        vi.mocked(getPersonById).mockResolvedValue(person);
    });

    it("shows the schedule built from the assignments", async () => {
        renderAt("/persons/p1/schedule");
        expect(
            await screen.findByRole("tab", { name: /Schedule/, selected: true })
        ).toBeTruthy();
        expect(screen.getByText("Judge")).toBeTruthy();
        expect(screen.getByText("Main Hall · Station 3")).toBeTruthy();
    });

    it("lists incidents as competitor and as judge", async () => {
        renderAt("/persons/p1/incidents");
        expect(await screen.findByText("Judged Ben Example")).toBeTruthy();
        expect(screen.getByText("Extra granted")).toBeTruthy();
        expect(screen.getByText("As judge")).toBeTruthy();
        expect(screen.getByText("Misscramble reported late")).toBeTruthy();
        expect(
            await screen.findByRole("tab", { name: /Incidents\s*2/ })
        ).toBeTruthy();
    });

    it("lists warnings with who issued them", async () => {
        renderAt("/persons/p1/warnings");
        expect(await screen.findByText("Left the station early")).toBeTruthy();
        expect(screen.getByText(/by Dana Delegate/)).toBeTruthy();
    });

    it("assigns a card from the person's page", async () => {
        renderAt("/persons/p1");
        await userEvent.click(
            await screen.findByRole("button", { name: "Assign card" })
        );
        await userEvent.type(screen.getByLabelText("Card"), "456");
        await userEvent.click(screen.getByRole("button", { name: "Save" }));

        expect(updatePerson).toHaveBeenCalledWith(
            expect.objectContaining({ id: "p1", cardId: "456" })
        );
        expect(screen.queryByLabelText("Card")).toBeNull();
        // The page reloads the person so it shows the new card
        expect(getPersonById).toHaveBeenCalledTimes(2);
    });

    it("issues a warning from any tab", async () => {
        renderAt("/persons/p1");
        await userEvent.click(
            await screen.findByRole("button", { name: "Issue warning" })
        );
        await userEvent.type(
            screen.getByLabelText("Description"),
            "Talked during the solve"
        );
        await userEvent.click(
            within(screen.getByRole("dialog")).getByRole("button", {
                name: "Issue warning",
            })
        );

        expect(issueWarning).toHaveBeenCalledWith("p1", {
            description: "Talked during the solve",
        });
        // The Warnings tab count reloads
        expect(getWarningsForPerson).toHaveBeenCalledTimes(2);
    });

    describe("earlier FKMTime competitions", () => {
        const counts = {
            competed: 0,
            judged: 0,
            scrambled: 0,
            ran: 0,
            fetchedAt: "2026-04-17T12:00:00Z",
        };

        it("shows nothing while they are unknown", async () => {
            vi.mocked(getPersonById).mockResolvedValue({
                ...person,
                fkmTimeHistory: null,
            });
            renderAt("/persons/p1");
            expect(await screen.findByText("Not checked in")).toBeTruthy();
            expect(screen.queryByText("First FKMTime competition")).toBeNull();
            expect(
                screen.queryByText(/Earlier FKMTime competitions/)
            ).toBeNull();
        });

        it("marks a first FKMTime competition", async () => {
            vi.mocked(getPersonById).mockResolvedValue({
                ...person,
                fkmTimeHistory: counts,
            });
            renderAt("/persons/p1");
            expect(
                await screen.findByText("First FKMTime competition")
            ).toBeTruthy();
            expect(
                screen.queryByText(/Earlier FKMTime competitions/)
            ).toBeNull();
        });

        it("lists the roles they had at earlier ones", async () => {
            vi.mocked(getPersonById).mockResolvedValue({
                ...person,
                fkmTimeHistory: { ...counts, competed: 2, ran: 1 },
            });
            renderAt("/persons/p1");
            expect(
                await screen.findByText(
                    "Earlier FKMTime competitions: Competitor at 2 · Runner at 1"
                )
            ).toBeTruthy();
            expect(screen.queryByText("First FKMTime competition")).toBeNull();
        });
    });

    it("hides incidents and warnings from non-delegates", async () => {
        vi.mocked(isDelegate).mockReturnValue(false);
        renderAt("/persons/p1/warnings");
        expect(
            await screen.findByRole("tab", { name: /Overview/, selected: true })
        ).toBeTruthy();
        expect(
            screen.queryByRole("button", { name: "Issue warning" })
        ).toBeNull();
        expect(screen.queryByRole("tab", { name: /Warnings/ })).toBeNull();
        expect(screen.queryByRole("tab", { name: /Incidents/ })).toBeNull();
    });
});
