import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { competitionAtom } from "@/lib/atoms";
import { setStationsGroup } from "@/lib/devices";
import { Competition, DeviceType } from "@/lib/interfaces";
import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import RunDifferentGroupModal from "./RunDifferentGroupModal";

const station = (id: string, name: string, roomId: string, extra = {}) => ({
    id,
    name,
    roomId,
    espId: 1,
    type: DeviceType.STATION,
    ...extra,
});

vi.mock("@/lib/devices", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/devices")>();
    return {
        ...actual,
        setStationsGroup: vi.fn(),
        devicesQuery: {
            key: "device",
            fetch: async () => [
                station("s1", "Station 1", "main"),
                station("s2", "Station 2", "main", {
                    customGroupId: "pyram-r1-g1",
                }),
                station("s3", "Station 3", "side"),
                {
                    ...station("a1", "Attendance", "main"),
                    type: DeviceType.ATTENDANCE_RUNNER,
                },
            ],
        },
    };
});
vi.mock("@/lib/rooms", () => ({
    roomsQuery: {
        key: "competition/rooms",
        fetch: async () => [
            { id: "main", name: "Main Room", currentGroupIds: [] },
            { id: "side", name: "Side Room", currentGroupIds: [] },
        ],
    },
}));
vi.mock("@/hooks/useToast", () => ({
    useToast: () => ({ toast: vi.fn() }),
}));

const round = (id: number, code: string, time: string, groups: number) => ({
    id,
    activityCode: code,
    startTime: `2026-05-01T${time}:00Z`,
    endTime: `2026-05-01T${time}:30Z`,
    childActivities: Array.from({ length: groups }, (_, i) => ({
        id: id + i + 1,
        activityCode: `${code}-g${i + 1}`,
        startTime: `2026-05-01T${time}:00Z`,
        endTime: `2026-05-01T${time}:30Z`,
        childActivities: [],
    })),
});

const renderModal = (
    props: Partial<Parameters<typeof RunDifferentGroupModal>[0]> = {}
) => {
    const store = createStore();
    store.set(competitionAtom, {
        wcif: {
            events: [
                { id: "333", rounds: [{ id: "333-r1" }, { id: "333-r2" }] },
                { id: "pyram", rounds: [{ id: "pyram-r1" }] },
            ],
            schedule: {
                venues: [
                    {
                        rooms: [
                            {
                                activities: [
                                    round(10, "333-r1", "09:00", 2),
                                    round(20, "333-r2", "11:00", 1),
                                    round(30, "pyram-r1", "13:00", 1),
                                ],
                            },
                        ],
                    },
                ],
            },
        },
    } as unknown as Competition);
    const onClose = vi.fn();
    renderWithQueryClient(
        <Provider store={store}>
            <RunDifferentGroupModal isOpen onClose={onClose} {...props} />
        </Provider>
    );
    return { onClose };
};

beforeEach(() => {
    clearQueryCache();
    vi.mocked(setStationsGroup).mockReset();
});

describe("RunDifferentGroupModal", () => {
    it("lists only stations, by room, with the one it was opened from ticked", async () => {
        renderModal({ initialStationIds: ["s1"], initialGroupId: "333-r1-g2" });

        const ticked = await screen.findByRole("checkbox", {
            name: "Station 1",
        });
        expect(ticked.getAttribute("data-state")).toBe("checked");
        expect(screen.getByText("Side Room")).toBeTruthy();
        expect(screen.queryByText("Attendance")).toBeNull();
        expect(screen.getByText(/now Pyraminx, Round 1, Group 1/)).toBeTruthy();
        expect(
            screen.getByText(
                "Station 1 will only take attempts for 3x3x3 Cube, Round 1, Group 2. Other stations carry on with their room's groups."
            )
        ).toBeTruthy();
    });

    it("points every ticked station at the group", async () => {
        vi.mocked(setStationsGroup).mockResolvedValue(200);
        const { onClose } = renderModal({
            initialStationIds: ["s1"],
            initialGroupId: "333-r1-g2",
        });

        await userEvent.click(
            await screen.findByRole("checkbox", { name: "Station 3" })
        );
        await userEvent.click(
            screen.getByRole("button", { name: "Run this group" })
        );

        expect(setStationsGroup).toHaveBeenCalledWith(
            ["s1", "s3"],
            "333-r1-g2"
        );
        await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it.each([
        {},
        { initialStationIds: ["s1"] },
        { initialGroupId: "333-r1-g2" },
    ])("needs both a group and a station with %o", async (initial) => {
        renderModal(initial);

        await screen.findByRole("checkbox", { name: "Station 1" });
        expect(
            (
                screen.getByRole("button", {
                    name: "Run this group",
                }) as HTMLButtonElement
            ).disabled
        ).toBe(true);
    });

    it("explains a refusal for someone who isn't a delegate", async () => {
        vi.mocked(setStationsGroup).mockResolvedValue(403);
        const { onClose } = renderModal({
            initialStationIds: ["s1"],
            initialGroupId: "333-r1-g2",
        });

        await screen.findByRole("checkbox", { name: "Station 1" });
        await userEvent.click(
            screen.getByRole("button", { name: "Run this group" })
        );

        expect(
            await screen.findByText(
                "Only a delegate can change which group a station runs"
            )
        ).toBeTruthy();
        expect(onClose).not.toHaveBeenCalled();
    });
});
