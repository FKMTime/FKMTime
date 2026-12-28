import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { competitionAtom } from "@/lib/atoms";
import { getAllDevices } from "@/lib/devices";
import { getUnresolvedIncidents } from "@/lib/incidents";
import { Competition } from "@/lib/interfaces";
import { getPersons } from "@/lib/persons";
import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import GlobalSearch from "./GlobalSearch";

// The queries call these mocks, so the tests can stub and inspect them
vi.mock("@/lib/persons", () => {
    const getPersonsMock = vi.fn();
    const pages = new Map<string, object>();
    return {
        getPersons: getPersonsMock,
        personsPageQuery: (params: {
            page: number;
            pageSize: number;
            search?: string;
        }) => {
            const key = JSON.stringify(params);
            const page = pages.get(key) ?? {
                key,
                fetch: () =>
                    getPersonsMock(params.page, params.pageSize, params.search),
            };
            pages.set(key, page);
            return page;
        },
    };
});
vi.mock("@/lib/devices", () => {
    const getAllDevicesMock = vi.fn();
    return {
        getAllDevices: getAllDevicesMock,
        devicesQuery: { key: "device", fetch: () => getAllDevicesMock() },
    };
});
vi.mock("@/lib/incidents", () => {
    const getUnresolvedIncidentsMock = vi.fn();
    return {
        getUnresolvedIncidents: getUnresolvedIncidentsMock,
        unresolvedIncidentsQuery: {
            key: "incident/unresolved",
            fetch: () => getUnresolvedIncidentsMock(),
        },
    };
});
const roles = vi.hoisted(() => ({ delegate: true }));
vi.mock("@/lib/permissions", () => ({
    isDelegate: () => roles.delegate,
    isOrganizerOrDelegate: () => roles.delegate,
    isStageLeaderOrOrganizerOrDelegate: () => roles.delegate,
}));

const persons = [
    { id: "p1", registrantId: 1, name: "Anna Example", wcaId: "2019EXAM01" },
    { id: "p2", registrantId: 2, name: "Andrew Sample" },
];

const competition = {
    useFkmTimeDevices: true,
    wcif: {
        events: [{ id: "333", rounds: [{ id: "333-r1" }] }],
        schedule: { venues: [] },
    },
} as unknown as Competition;

const PersonPage = () => <p>Person {useParams().id}</p>;

const renderSearch = () => {
    const store = createStore();
    store.set(competitionAtom, competition);
    renderWithQueryClient(
        <Provider store={store}>
            <MemoryRouter initialEntries={["/"]}>
                <Routes>
                    <Route path="/" element={<GlobalSearch />} />
                    <Route path="/persons/:id" element={<PersonPage />} />
                    <Route
                        path="/attendance/missed"
                        element={<p>Most missed page</p>}
                    />
                </Routes>
            </MemoryRouter>
        </Provider>
    );
};

describe("GlobalSearch", () => {
    beforeEach(() => {
        clearQueryCache();
        roles.delegate = true;
        vi.mocked(getPersons).mockResolvedValue({ data: persons, count: 2 });
        vi.mocked(getAllDevices).mockResolvedValue([
            { id: "d1", name: "Station Andromeda", espId: 1234 },
        ]);
        vi.mocked(getUnresolvedIncidents).mockResolvedValue([]);
    });

    it("waits for two characters before searching", () => {
        vi.useFakeTimers();
        try {
            renderSearch();
            fireEvent.change(screen.getByRole("combobox"), {
                target: { value: "a" },
            });
            act(() => {
                vi.advanceTimersByTime(300);
            });
            expect(getPersons).not.toHaveBeenCalled();
            expect(screen.queryByRole("listbox")).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });

    it("lists competitors and devices under their sections", async () => {
        renderSearch();
        await userEvent.type(screen.getByRole("combobox"), "an");
        const competitors = await screen.findByRole("group", {
            name: "Competitors",
        });
        expect(within(competitors).getByText("Anna Example")).toBeTruthy();
        expect(within(competitors).getByText("ID 1 · 2019EXAM01")).toBeTruthy();
        expect(
            within(
                await screen.findByRole("group", { name: "Devices" })
            ).getByText("Station Andromeda")
        ).toBeTruthy();
        expect(getPersons).toHaveBeenCalledWith(1, 5, "an");
    });

    it("finds tabs inside sections and opens them with the keyboard", async () => {
        renderSearch();
        await userEvent.type(screen.getByRole("combobox"), "most missed");
        await screen.findByText("Most missed");
        await userEvent.keyboard("{Enter}");
        expect(await screen.findByText("Most missed page")).toBeTruthy();
    });

    it("opens the highlighted competitor with the arrow keys", async () => {
        vi.mocked(getAllDevices).mockResolvedValue([]);
        vi.mocked(getPersons).mockResolvedValue({
            data: [{ ...persons[0], name: "Andrea Example" }, persons[1]],
            count: 2,
        });
        renderSearch();
        await userEvent.type(screen.getByRole("combobox"), "andr");
        const second = await screen.findByRole("option", {
            name: /Andrew Sample/,
        });
        await userEvent.keyboard("{ArrowDown}");
        expect(second.getAttribute("aria-selected")).toBe("true");
        await userEvent.keyboard("{Enter}");
        expect(await screen.findByText("Person p2")).toBeTruthy();
    });

    it("leaves out what the user can't open", async () => {
        roles.delegate = false;
        renderSearch();
        await userEvent.type(screen.getByRole("combobox"), "an");
        await screen.findByText("Anna Example");
        expect(screen.queryByRole("group", { name: "Devices" })).toBeNull();
        expect(getAllDevices).not.toHaveBeenCalled();
        expect(getUnresolvedIncidents).not.toHaveBeenCalled();
    });
});
