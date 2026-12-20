import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

import { competitionAtom } from "@/lib/atoms";
import { Competition } from "@/lib/interfaces";
import { clearQueryCache, setQueryData } from "@/lib/queryCache";
import { resultsChecksQuery, roundResultsQuery } from "@/lib/results";
import { roomsQuery } from "@/lib/rooms";
import { tabPages } from "@/tabPages";
import { renderWithQueryClient } from "@/test/queryClient";

import ResultsChecks from "./ResultsChecks";

afterEach(() => {
    cleanup();
    clearQueryCache();
    vi.restoreAllMocks();
});

it("lets you switch back to the same round while checks are still loading", async () => {
    const store = createStore();
    store.set(competitionAtom, {
        wcif: { events: [] },
    } as unknown as Competition);
    setQueryData(roomsQuery.key, []);
    vi.spyOn(resultsChecksQuery("333-r2"), "fetch").mockReturnValue(
        new Promise(() => {})
    );
    const results = vi
        .spyOn(roundResultsQuery("333-r2"), "fetch")
        .mockResolvedValue([]);
    const page = vi
        .spyOn(tabPages, "Results")
        .mockResolvedValue({ default: () => <></> });

    renderWithQueryClient(
        <Provider store={store}>
            <MemoryRouter initialEntries={["/results/checks/333-r2"]}>
                <Routes>
                    <Route
                        path="/results/checks/:id"
                        element={<ResultsChecks />}
                    />
                    <Route
                        path="/results/round/333-r2"
                        element={<p>Round two</p>}
                    />
                </Routes>
            </MemoryRouter>
        </Provider>
    );

    expect(screen.getByLabelText("Loading checks")).toBeTruthy();
    expect(page).toHaveBeenCalledOnce();
    expect(results).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("tab", { name: "Rounds" }));
    expect(await screen.findByText("Round two")).toBeTruthy();
});
