import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearQueryCache } from "@/lib/queryCache";
import { ConfirmProvider } from "@/providers/ConfirmProvider";
import { renderWithQueryClient } from "@/test/queryClient";

import DoubleCheck from "./DoubleCheck";

vi.mock("@/socket", () => ({
    socket: { connected: true, emit: vi.fn(), on: vi.fn(), off: vi.fn() },
}));
vi.mock("@/lib/results", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    doubleCheckQuery: (roundId: string) => ({
        key: `result/round/${roundId}/double-check`,
        fetch: async () => ({
            results: [],
            checkedResults: [],
            totalCount: 3,
            doubleCheckedCount: 2,
            notFinishedCount: 0,
        }),
    }),
}));
vi.mock("@/lib/incidents", () => ({
    roundIncidentsQuery: (roundId: string) => ({
        key: `incident/round/${roundId}`,
        fetch: async () => [],
    }),
}));
vi.mock("@/lib/integratedLive", async (importActual) => ({
    ...(await importActual<typeof import("@/lib/integratedLive")>()),
    integratedLiveRosterQuery: (roundId: string) => ({
        key: `competition/integrated-live/rounds/${roundId}/roster`,
        fetch: async () => [
            {
                personId: "p-45",
                registrantId: 45,
                name: "Ada Example",
                inRound: true,
                attempts: 0,
                wcaAttempts: 0,
                doubleChecked: false,
            },
        ],
    }),
}));
vi.mock("@/hooks/useIntegratedLiveRound", () => ({
    useIntegratedLiveEnabled: () => true,
    useIntegratedLiveRounds: () => [{ roundId: "333-r1", state: "open" }],
}));
vi.mock("@/Components/IntegratedLive/QuitCompetitorsModal", () => ({
    default: ({
        isOpen,
        initialIds,
    }: {
        isOpen: boolean;
        initialIds: number[];
    }) => (isOpen ? <p>Quitting [{initialIds.join(", ")}]</p> : null),
}));
vi.mock("@/lib/activities", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    activityCodeToName: (id: string) => id,
}));

const renderPage = () =>
    renderWithQueryClient(
        <ConfirmProvider>
            <MemoryRouter
                initialEntries={["/results/round/333-r1/double-check"]}
            >
                <Routes>
                    <Route
                        path="/results/round/:id/double-check"
                        element={<DoubleCheck />}
                    />
                </Routes>
            </MemoryRouter>
        </ConfirmProvider>
    );

describe("DoubleCheck", () => {
    beforeEach(() => clearQueryCache());

    it("offers to quit a competitor whose typed ID has no attempts, on Enter", async () => {
        renderPage();

        const id = await screen.findByPlaceholderText("ID");
        await userEvent.type(id, "45");
        expect(
            await screen.findByText(/No attempts in this round/)
        ).toBeTruthy();
        await userEvent.type(id, "{Enter}");

        expect(screen.getByText("Quitting [45]")).toBeTruthy();
    });

    it("opens an empty quit list from the progress card", async () => {
        renderPage();

        await userEvent.click(
            await screen.findByRole("button", { name: "Quit competitors" })
        );

        expect(screen.getByText("Quitting []")).toBeTruthy();
    });
});
