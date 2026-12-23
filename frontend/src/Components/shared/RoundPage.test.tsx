import { render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { competitionAtom } from "@/lib/atoms";
import { getCompetitionInfo } from "@/lib/competition";
import { Competition } from "@/lib/interfaces";

import RoundPage from "./RoundPage";

vi.mock("@/lib/competition", () => ({
    getCompetitionInfo: vi.fn(),
    getPublicCompetitionInfo: vi.fn(),
}));

const competitionWith = (...roundIds: string[]) =>
    ({
        wcif: {
            events: [{ id: "333", rounds: roundIds.map((id) => ({ id })) }],
        },
    }) as unknown as Competition;

const renderAt = (address: string, competition: Competition | null) => {
    const store = createStore();
    store.set(competitionAtom, competition);
    return render(
        <Provider store={store}>
            <MemoryRouter initialEntries={[address]}>
                <Routes>
                    {["/rounds", "/rounds/:id"].map((path) => (
                        <Route
                            key={path}
                            path={path}
                            element={
                                <RoundPage listPath="/rounds">
                                    <p>The page</p>
                                </RoundPage>
                            }
                        />
                    ))}
                </Routes>
            </MemoryRouter>
        </Provider>
    );
};

describe("RoundPage", () => {
    beforeEach(() => {
        vi.mocked(getCompetitionInfo)
            .mockReset()
            .mockResolvedValue({
                status: 200,
                data: competitionWith("333-r1"),
            });
    });

    it.each([
        ["/rounds", "no round"],
        ["/rounds/333-r1", "a round"],
        ["/rounds/333-r1-g2", "a round's group"],
    ])("shows the page at %s, with %s in the address", (address) => {
        renderAt(address, competitionWith("333-r1"));
        screen.getByText("The page");
        expect(getCompetitionInfo).not.toHaveBeenCalled();
    });

    it("leaves loading to the page until the competition is there", () => {
        renderAt("/rounds/invalid-id", null);
        screen.getByText("The page");
    });

    it.each(["/rounds/invalid-id", "/rounds/bad", "/rounds/333-r9"])(
        "says there is no such round at %s",
        async (address) => {
            renderAt(address, competitionWith("333-r1"));
            await screen.findByText("This round doesn't exist.");
            expect(screen.queryByText("The page")).toBeNull();
            expect(
                screen
                    .getByRole("link", { name: "All rounds" })
                    .getAttribute("href")
            ).toBe("/rounds");
        }
    );

    it("opens a round added since this tab loaded the competition", async () => {
        vi.mocked(getCompetitionInfo).mockResolvedValue({
            status: 200,
            data: competitionWith("333-r1", "333-r2"),
        });
        renderAt("/rounds/333-r2", competitionWith("333-r1"));
        await screen.findByText("The page");
    });

    it("doesn't call a round missing when the check couldn't be made", async () => {
        vi.mocked(getCompetitionInfo).mockRejectedValue(new Error("offline"));
        renderAt("/rounds/333-r2", competitionWith("333-r1"));
        await screen.findByText(/Couldn't load this page/);
        expect(screen.queryByText("This round doesn't exist.")).toBeNull();
    });
});
