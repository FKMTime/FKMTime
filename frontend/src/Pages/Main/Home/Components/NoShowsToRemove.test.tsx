import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import NoShowsToRemove from "./NoShowsToRemove";

const fetchNoShows = vi.hoisted(() => vi.fn());

vi.mock("@/lib/integratedLive", () => ({
    integratedLiveNoShowsQuery: {
        key: "competition/integrated-live/rounds/no-shows",
        fetch: fetchNoShows,
    },
}));
vi.mock("@/Components/IntegratedLive/QuitCompetitorsModal", () => ({
    default: ({
        isOpen,
        initialIds,
    }: {
        isOpen: boolean;
        initialIds: number[];
    }) => (isOpen ? <p>Quitting {initialIds.join(", ")}</p> : null),
}));
vi.mock("@/lib/activities", () => ({
    activityCodeToName: (id: string) => id,
}));

describe("NoShowsToRemove", () => {
    beforeEach(() => {
        clearQueryCache();
        fetchNoShows.mockReset();
    });

    it("opens the quit list with the no-shows on it", async () => {
        fetchNoShows.mockResolvedValue([
            {
                roundId: "333-r1",
                competitors: [
                    {
                        personId: "a",
                        name: "Absent Example",
                        registrationId: 201,
                        registrantId: 1,
                    },
                    {
                        personId: "b",
                        name: "Late Example",
                        registrationId: 202,
                        registrantId: 2,
                    },
                ],
            },
        ]);
        renderWithQueryClient(<NoShowsToRemove />);

        expect(
            await screen.findByText("2 competitors didn't come to 333-r1")
        ).toBeTruthy();
        await userEvent.click(
            screen.getByRole("button", { name: "Quit no-shows" })
        );

        expect(screen.getByText("Quitting 1, 2")).toBeTruthy();
    });
});
