import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { competitionAtom } from "@/lib/atoms";
import { Competition, Person } from "@/lib/interfaces";
import { firstPersonsPageQuery } from "@/lib/persons";
import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import Persons from "./Persons";

const { firstPage, pages } = vi.hoisted(() => ({
    firstPage: {
        key: "person?page=1&pageSize=25",
        fetch: vi.fn(() => Promise.resolve({ data: [], count: 0 })),
    },
    pages: new Map<string, { key: string; fetch: () => Promise<object> }>(),
}));

vi.mock("@/lib/persons", () => ({
    PERSONS_PAGE_SIZE: 25,
    firstPersonsPageQuery: firstPage,
    // One stable query per page and set of filters, like the real one
    personsPageQuery: (params: Record<string, unknown>) => {
        const isFirstPage =
            params.page === 1 &&
            params.pageSize === 25 &&
            !params.search &&
            !params.registrantId &&
            !params.cardId &&
            !params.onlyNewcomers &&
            !params.onlyNotCheckedIn &&
            !params.onlyFirstFKMTimeCompetition;
        if (isFirstPage) return firstPage;
        const key = JSON.stringify(params);
        const page = pages.get(key) ?? {
            key,
            fetch: () => Promise.resolve({ data: [], count: 0 }),
        };
        pages.set(key, page);
        return page;
    },
    personsWithoutCardQuery: {
        key: "person/all?withoutCardAssigned=true",
        fetch: () => new Promise(() => {}),
    },
    getPersonsWithoutCardAssigned: vi.fn(() => Promise.resolve([])),
    checkedInCount: vi.fn(() =>
        Promise.resolve({ checkedInPersonsCount: 0, totalPersonsCount: 0 })
    ),
}));

beforeEach(() => clearQueryCache());

const renderAt = (width: number) => {
    window.innerWidth = width;
    const store = createStore();
    store.set(competitionAtom, {
        useFkmTimeDevices: true,
        wcif: { events: [], persons: [] },
    } as unknown as Competition);
    renderWithQueryClient(
        <Provider store={store}>
            <MemoryRouter>
                <Persons />
            </MemoryRouter>
        </Provider>
    );
};

describe("Persons filters", () => {
    const initialWidth = window.innerWidth;
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => {
        window.innerWidth = initialWidth;
    });

    it("keeps the filters inline on wider screens", async () => {
        renderAt(1280);
        expect(await screen.findByLabelText("Registrant ID")).toBeTruthy();
        expect(screen.queryByRole("button", { name: /^Filters/ })).toBeNull();
    });

    it("moves the filters into a sheet on phones and counts the active ones", async () => {
        renderAt(390);
        const button = await screen.findByRole("button", { name: /^Filters/ });
        expect(screen.queryByLabelText("Registrant ID")).toBeNull();

        await userEvent.click(button);
        await userEvent.click(
            await screen.findByRole("button", { name: "Newcomers" })
        );
        await userEvent.click(screen.getByRole("button", { name: "Done" }));
        expect(
            screen.getByRole("button", { name: /^Filters/ }).textContent
        ).toBe("Filters1");
    });
});

describe("Persons first FKMTime competition filter", () => {
    it("asks for people at their first FKMTime competition and marks them", async () => {
        const params = {
            page: 1,
            pageSize: 25,
            onlyNewcomers: false,
            onlyNotCheckedIn: false,
            onlyFirstFKMTimeCompetition: true,
        };
        pages.set(JSON.stringify(params), {
            key: JSON.stringify(params),
            fetch: () =>
                Promise.resolve({
                    data: [
                        {
                            id: "person-new",
                            name: "Robin Example",
                            registrantId: 7,
                            gender: "f",
                            fkmTimeHistory: {
                                competed: 0,
                                judged: 0,
                                scrambled: 0,
                                ran: 0,
                                fetchedAt: "2026-03-01T10:00:00.000Z",
                            },
                        },
                    ],
                    count: 1,
                }),
        });
        renderAt(1280);

        await userEvent.click(
            await screen.findByRole("button", {
                name: "First FKMTime competition",
            })
        );

        expect(await screen.findAllByText("Robin Example")).not.toHaveLength(0);
        expect(
            screen.getAllByText("First FKMTime competition").length
        ).toBeGreaterThan(1);
    });
});

describe("Persons loading", () => {
    it("keeps the tabs and filters on screen while the list loads", async () => {
        vi.mocked(firstPersonsPageQuery.fetch).mockReturnValueOnce(
            new Promise(() => {})
        );
        renderAt(1280);

        expect(screen.getByRole("tab", { name: /All persons/ })).toBeTruthy();
        expect(screen.getByRole("tab", { name: /Assign cards/ })).toBeTruthy();
        expect(screen.getByLabelText("Search persons")).toBeTruthy();
        expect(await screen.findByLabelText("Loading persons")).toBeTruthy();
    });
});

describe("Persons infinite scroll", () => {
    // The list asks for more only after a pause, and drawing the rows takes
    // long on a busy machine, so the test moves the clock instead of waiting
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    const SEARCH_PAUSE_MS = 250;
    const passTime = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    const person = (n: number) =>
        ({
            id: `person-${n}`,
            name: `Person ${n}`,
            registrantId: n,
            countryIso2: "PL",
            gender: "m",
        }) as Person;

    it("loads the next rows after the ones shown and stops at the end", async () => {
        const all = Array.from({ length: 30 }, (_, i) => person(i + 1));
        vi.mocked(firstPersonsPageQuery.fetch).mockResolvedValue({
            data: all.slice(0, 25),
            count: 30,
        });
        const next = {
            key: JSON.stringify({ page: 1, pageSize: 50 }),
            fetch: () => Promise.resolve({ data: all, count: 30 }),
        };
        pages.set(
            JSON.stringify({
                page: 1,
                pageSize: 50,
                onlyNewcomers: false,
                onlyNotCheckedIn: false,
                onlyFirstFKMTimeCompetition: false,
            }),
            next
        );
        renderAt(1280);

        await passTime(100);
        expect(screen.getByText("Showing 25 of 30")).toBeTruthy();
        expect(screen.queryAllByText("Person 30")).toHaveLength(0);

        fireEvent.click(screen.getByRole("button", { name: "Show more" }));
        // The pause ends, then the request it starts comes back
        await passTime(SEARCH_PAUSE_MS);
        await passTime(100);

        expect(screen.getAllByText("Person 30")).not.toHaveLength(0);
        expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    });
});
