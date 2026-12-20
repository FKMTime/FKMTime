import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { assignCard } from "@/lib/persons";
import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import AssignCards from "./AssignCards";

const person = { id: "p1", name: "Alex Example", registrantId: 7 };
const other = { id: "p2", name: "Alexis Sample", registrantId: 8 };

const { searchQueries } = vi.hoisted(() => ({
    searchQueries: new Map<
        string,
        { key: string; fetch: () => Promise<object[]> }
    >(),
}));

vi.mock("@/lib/persons", () => ({
    personsWithoutCardQuery: {
        key: "person/all?withoutCardAssigned=true",
        fetch: vi.fn(() => Promise.resolve([person, other])),
    },
    // One stable query per search, like queryFamily
    personsWithoutCardSearchQuery: (search = "") => {
        const query = searchQueries.get(search) ?? {
            key: `person/all?search=${search}&withoutCardAssigned=true`,
            fetch: () => Promise.resolve([person, other]),
        };
        searchQueries.set(search, query);
        return query;
    },
    firstPersonsPageQuery: {
        key: "person?page=1&pageSize=25",
        fetch: () => new Promise(() => {}),
    },
    assignCard: vi.fn(() => Promise.resolve({ status: 200, isPhone: false })),
    checkedInCount: vi.fn(() => Promise.resolve({ totalPersonsCount: 1 })),
    getPersonsWithoutCardAssigned: vi.fn(() => Promise.resolve({ count: 1 })),
}));
vi.mock("@/lib/scanSound", () => ({ playScanSound: vi.fn() }));

// Invented stations: one free, the others unavailable for each reason
const stations = [
    {
        id: "s1",
        name: "Station 1",
        espId: 1,
        room: { id: "r1", name: "Main hall" },
        cardAssign: { available: true },
    },
    {
        id: "s2",
        name: "Station 2",
        espId: 2,
        room: { id: "r1", name: "Main hall" },
        cardAssign: { available: false, reason: "solving" },
    },
    {
        id: "s3",
        name: "Station 3",
        espId: 3,
        room: { id: "r2", name: "Side room" },
        cardAssign: { available: false, reason: "offline" },
    },
    {
        id: "s4",
        name: "Station 4",
        espId: 4,
        room: { id: "r2", name: "Side room" },
        cardAssign: { available: false, reason: "firmware" },
    },
    {
        id: "s5",
        name: "Station 5",
        espId: 5,
        room: { id: "r2", name: "Side room" },
        cardAssign: { available: false, reason: "inUse", usedBy: "Ola Byrne" },
    },
];

const devices = vi.hoisted(() => ({
    startCardAssign: vi.fn(() => Promise.resolve({ status: 200 })),
    endCardAssign: vi.fn(() => Promise.resolve(200)),
}));

vi.mock("@/lib/devices", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/devices")>()),
    cardAssignStationsQuery: {
        key: "device/card-assign",
        fetch: () => Promise.resolve(stations),
    },
    startCardAssign: devices.startCardAssign,
    endCardAssign: devices.endCardAssign,
}));

const fakeSocket = vi.hoisted(() => ({
    handlers: new Map<string, Set<(payload?: unknown) => void>>(),
    emitted: [] as [string, unknown][],
}));

vi.mock("@/socket", () => ({
    socket: {
        connected: true,
        on: (event: string, handler: (payload?: unknown) => void) => {
            const set = fakeSocket.handlers.get(event) ?? new Set();
            set.add(handler);
            fakeSocket.handlers.set(event, set);
        },
        off: (event: string, handler: (payload?: unknown) => void) =>
            fakeSocket.handlers.get(event)?.delete(handler),
        emit: (event: string, payload: unknown) =>
            fakeSocket.emitted.push([event, payload]),
    },
}));

/** The backend sends an event to the card-assign room */
const serverSends = (event: string, payload: unknown) =>
    act(() =>
        fakeSocket.handlers.get(event)?.forEach((handler) => handler(payload))
    );
vi.mock("@/hooks/useToast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

describe("AssignCards", () => {
    beforeEach(() => {
        clearQueryCache();
        fakeSocket.handlers.clear();
        fakeSocket.emitted = [];
        devices.startCardAssign.mockClear();
        devices.endCardAssign.mockClear();
    });

    it("focuses the search on arrival", () => {
        renderWithQueryClient(
            <MemoryRouter>
                <AssignCards />
            </MemoryRouter>
        );
        expect(document.activeElement).toBe(
            screen.getByLabelText("Search persons without a card")
        );
    });

    it("goes back to an empty search after assigning a card", async () => {
        renderWithQueryClient(
            <MemoryRouter>
                <AssignCards />
            </MemoryRouter>
        );
        const search = screen.getByLabelText("Search persons without a card");
        await userEvent.type(search, "Alex");
        await userEvent.click(
            await screen.findByRole("option", { name: /Alex Example/ })
        );
        await userEvent.type(screen.getByLabelText("Card ID"), "12345{Enter}");

        await waitFor(() => expect(document.activeElement).toBe(search));
        expect((search as HTMLInputElement).value).toBe("");
        expect(screen.queryByLabelText("Card ID")).toBeNull();
    });

    it("says a phone is not a card and keeps the person picked", async () => {
        vi.mocked(assignCard).mockResolvedValueOnce({
            status: 400,
            isPhone: true,
        });
        renderWithQueryClient(
            <MemoryRouter>
                <AssignCards />
            </MemoryRouter>
        );
        await userEvent.type(
            screen.getByLabelText("Search persons without a card"),
            "Alex"
        );
        await userEvent.click(
            await screen.findByRole("option", { name: /Alex Example/ })
        );
        await userEvent.type(
            screen.getByLabelText("Card ID"),
            "9223372036854788153{Enter}"
        );

        expect(
            await screen.findByText("That is a phone, not a card.")
        ).toBeTruthy();
        expect(screen.getByLabelText("Card ID")).toBeTruthy();
    });

    it("picks a person from the search with the arrow keys and Enter", async () => {
        renderWithQueryClient(
            <MemoryRouter>
                <AssignCards />
            </MemoryRouter>
        );
        const search = screen.getByLabelText("Search persons without a card");
        await userEvent.type(search, "Alex");
        await screen.findByRole("option", { name: /Alexis Sample/ });

        await userEvent.keyboard("{ArrowDown}{Enter}");
        expect(
            await screen.findByRole("heading", { name: "Alexis Sample" })
        ).toBeTruthy();
        await waitFor(() =>
            expect(document.activeElement).toBe(
                screen.getByLabelText("Card ID")
            )
        );
    });

    describe("with a station as the card scanner", () => {
        const renderPage = () =>
            renderWithQueryClient(
                <MemoryRouter>
                    <AssignCards />
                </MemoryRouter>
            );

        const openScanner = async () => {
            await userEvent.click(screen.getByLabelText("Card scanner"));
            const computer = await screen.findByRole("option", {
                name: "Card reader on this computer",
            });
            return computer.closest<HTMLElement>('[role="listbox"]')!;
        };

        const pickStation1 = async () => {
            await openScanner();
            await userEvent.click(
                await screen.findByRole("option", { name: "Station 1" })
            );
            await screen.findByText("Pick a person.", { exact: false });
        };

        const pickAlex = async () => {
            await userEvent.click(
                await screen.findByRole("option", { name: /Alex Example/ })
            );
        };

        it("lists the stations by room, with why the others can't be picked", async () => {
            renderPage();

            const listbox = await openScanner();

            expect(
                within(listbox).getByRole("option", {
                    name: "Card reader on this computer",
                })
            ).toBeTruthy();
            expect(within(listbox).getByText("Main hall")).toBeTruthy();
            expect(within(listbox).getByText("Side room")).toBeTruthy();
            const disabled = (name: string) =>
                within(listbox)
                    .getByRole("option", { name })
                    .getAttribute("aria-disabled");
            await within(listbox).findByRole("option", { name: "Station 1" });
            expect(disabled("Station 1")).not.toBe("true");
            expect(disabled("Station 2 (a solve is in progress)")).toBe("true");
            expect(disabled("Station 3 (offline)")).toBe("true");
            expect(disabled("Station 4 (needs a firmware update)")).toBe(
                "true"
            );
            expect(disabled("Station 5 (used by Ola Byrne for cards)")).toBe(
                "true"
            );
        });

        it("asks the station for the picked person instead of a card ID", async () => {
            renderPage();
            await pickStation1();

            expect(devices.startCardAssign).toHaveBeenLastCalledWith(
                "s1",
                null
            );
            expect(fakeSocket.emitted).toContainEqual([
                "joinCardAssign",
                { deviceId: "s1" },
            ]);

            await pickAlex();

            expect(devices.startCardAssign).toHaveBeenLastCalledWith(
                "s1",
                "p1"
            );
            expect(
                screen.getByText("Tap Alex's card on Station 1")
            ).toBeTruthy();
            expect(
                screen.getByText(
                    "It's assigned as soon as the station reads it."
                )
            ).toBeTruthy();
            expect(screen.getByText("Station 1 is in card mode")).toBeTruthy();
            expect(screen.queryByLabelText("Card ID")).toBeNull();
        });

        it("brings the Card ID input back on request", async () => {
            renderPage();
            await pickStation1();
            await pickAlex();

            await userEvent.click(
                screen.getByRole("button", { name: "Type the card ID instead" })
            );

            await waitFor(() =>
                expect(document.activeElement).toBe(
                    screen.getByLabelText("Card ID")
                )
            );
        });

        it("goes back to the search once the station assigned the card", async () => {
            renderPage();
            await pickStation1();
            await pickAlex();

            serverSends("cardAssignedOnDevice", {
                deviceId: "s1",
                personId: "p1",
                personName: "Alex Example",
            });

            await waitFor(() =>
                expect(screen.getByRole("status").textContent).toBe(
                    "Card assigned to Alex Example. Pick the next person."
                )
            );
            // The station already waits for the next person
            expect(devices.startCardAssign).toHaveBeenLastCalledWith(
                "s1",
                "p1"
            );
            const search = screen.getByLabelText(
                "Search persons without a card"
            );
            await waitFor(() => expect(document.activeElement).toBe(search));
            expect(
                screen.queryByText("Tap Alex's card on Station 1")
            ).toBeNull();
        });

        it("tells the station to wait for the next person after a typed card", async () => {
            renderPage();
            await pickStation1();
            await pickAlex();
            await userEvent.click(
                screen.getByRole("button", { name: "Type the card ID instead" })
            );

            await userEvent.type(
                screen.getByLabelText("Card ID"),
                "12345{Enter}"
            );

            await waitFor(() =>
                expect(devices.startCardAssign).toHaveBeenLastCalledWith(
                    "s1",
                    null
                )
            );
        });

        it("goes back to the computer reader when card mode ends", async () => {
            renderPage();
            await pickStation1();

            serverSends("cardAssignEnded", { deviceId: "s1" });

            expect(
                await screen.findByText(
                    "Station 1 went back to timing solves. Pick it again to carry on."
                )
            ).toBeTruthy();
            expect(screen.queryByText("Station 1 is in card mode")).toBeNull();
        });

        it("says whose card it is when the tapped card is taken", async () => {
            renderPage();
            await pickStation1();
            await pickAlex();

            serverSends("cardAssignFailed", {
                deviceId: "s1",
                reason: "taken",
                otherPersonName: "Alexis Sample",
            });

            expect(
                await screen.findByText(
                    "This card is already assigned to Alexis Sample."
                )
            ).toBeTruthy();
            expect(screen.getByText("Tap another card.")).toBeTruthy();
        });

        it("asks for a card when a phone is tapped", async () => {
            renderPage();
            await pickStation1();
            await pickAlex();

            serverSends("cardAssignFailed", {
                deviceId: "s1",
                reason: "phone",
            });

            expect(
                await screen.findByText("That was a phone, not a card.")
            ).toBeTruthy();
            expect(screen.getByText("Tap a card.")).toBeTruthy();
        });

        it("puts the station back to timing on leaving the page", async () => {
            const { unmount } = renderPage();
            await pickStation1();

            unmount();

            expect(devices.endCardAssign).toHaveBeenCalledWith("s1");
        });
    });
});
