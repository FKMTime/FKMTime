import { afterEach, describe, expect, it, vi } from "vitest";

import {
    attendanceScopeQuery,
    groupAttendanceQuery,
    roundStaffingQuery,
} from "@/lib/attendance";
import * as auth from "@/lib/auth";
import {
    manualIncidentsQuery,
    unresolvedIncidentsQuery,
} from "@/lib/incidents";
import { getNavItems } from "@/lib/navigation";
import { checkInCountsQuery, firstPersonsPageQuery } from "@/lib/persons";
import { clearQueryCache, getQueryData, setQueryData } from "@/lib/queryCache";
import { roundResultsQuery } from "@/lib/results";
import { roomsProgressQuery, roomsQuery } from "@/lib/rooms";
import { preloadPage, tabPages } from "@/tabPages";

import {
    navPrefetchHandlers,
    prefetchAttendance,
    prefetchMainTabs,
} from "./prefetchNavigation";

vi.mock("@/tabPages", async (original) => ({
    ...(await original<object>()),
    preloadPage: vi.fn(),
}));

const staff = {
    useFkmTimeDevices: true,
    isDelegate: false,
    isOrganizerOrDelegate: false,
    isStageLeaderOrAbove: false,
    canAccessSettings: false,
};

afterEach(() => {
    clearQueryCache();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe("main tab prefetch", () => {
    it("starts visible pages together and shares a slow rooms request across repeated loads", async () => {
        const items = getNavItems(staff);
        let finish!: () => void;
        const rooms = vi.spyOn(roomsQuery, "fetch").mockImplementation(
            () =>
                new Promise((resolve) => {
                    finish = () =>
                        resolve([
                            {
                                id: "blue",
                                name: "Blue",
                                color: "blue",
                                currentGroupIds: ["222-r2-g1"],
                            },
                        ]);
                })
        );
        vi.spyOn(roomsProgressQuery, "fetch").mockResolvedValue([]);
        const persons = vi
            .spyOn(firstPersonsPageQuery, "fetch")
            .mockResolvedValue({ data: [], count: 0 });
        const round = vi
            .spyOn(roundResultsQuery("222-r2"), "fetch")
            .mockResolvedValue([]);
        const open = vi
            .spyOn(unresolvedIncidentsQuery, "fetch")
            .mockResolvedValue([]);

        prefetchMainTabs(items, "333-r1");
        prefetchMainTabs(items, "333-r1");

        expect(rooms).toHaveBeenCalledTimes(1);
        expect(persons).toHaveBeenCalledTimes(1);
        expect(preloadPage).toHaveBeenCalledWith(tabPages.PublicView);
        expect(preloadPage).not.toHaveBeenCalledWith(tabPages.Results);
        expect(preloadPage).not.toHaveBeenCalledWith(tabPages.Attendance);
        expect(open).not.toHaveBeenCalled();
        expect(round).not.toHaveBeenCalled();
        finish();
        await vi.waitFor(() =>
            expect(getQueryData(roundResultsQuery("222-r2").key)).toEqual([])
        );
        expect(round).toHaveBeenCalledTimes(1);
    });

    it("shares the request when pointer and keyboard focus reach the same link", () => {
        const checkIn = getNavItems(staff).find(
            (item) => item.id === "checkIn"
        )!;
        const load = vi
            .spyOn(checkInCountsQuery, "fetch")
            .mockReturnValue(new Promise(() => {}));
        const handlers = navPrefetchHandlers(checkIn);
        expect(load).not.toHaveBeenCalled();
        handlers.onPointerEnter();
        handlers.onFocus();
        expect(preloadPage).toHaveBeenCalledWith(tabPages.CheckIn);
        expect(load).toHaveBeenCalledOnce();
    });

    it("warms manual incidents when devices are off", () => {
        setQueryData(roomsQuery.key, []);
        setQueryData(roomsProgressQuery.key, []);
        setQueryData(firstPersonsPageQuery.key, { data: [], count: 0 });
        const manual = vi
            .spyOn(manualIncidentsQuery(), "fetch")
            .mockResolvedValue([]);
        prefetchMainTabs(
            getNavItems({
                ...staff,
                isDelegate: true,
                useFkmTimeDevices: false,
            })
        );
        expect(manual).toHaveBeenCalledOnce();
        expect(preloadPage).toHaveBeenCalledWith(tabPages.ManualIncidents);
        expect(preloadPage).not.toHaveBeenCalledWith(tabPages.OpenIncidents);
        expect(preloadPage).not.toHaveBeenCalledWith(tabPages.Results);
    });

    it("warms only the group a stage lead can open", async () => {
        vi.spyOn(auth, "getUserInfo").mockReturnValue({
            roles: ["STAGE_LEADER"],
        });
        setQueryData(roomsQuery.key, [
            { id: "blue", currentGroupIds: ["333-r1-g1"] },
            { id: "red", currentGroupIds: ["333-r1-g2"] },
        ]);
        setQueryData(attendanceScopeQuery.key, {
            allRooms: false,
            rooms: [{ id: "red" }],
            groupIds: ["333-r1-g2"],
        });
        const other = vi
            .spyOn(groupAttendanceQuery("333-r1-g1"), "fetch")
            .mockResolvedValue([]);
        const allowed = vi
            .spyOn(groupAttendanceQuery("333-r1-g2"), "fetch")
            .mockResolvedValue([]);
        const staffing = vi
            .spyOn(roundStaffingQuery("333-r1"), "fetch")
            .mockResolvedValue({ hasAssignedRunners: false });
        await prefetchAttendance();
        expect(other).not.toHaveBeenCalled();
        expect(allowed).toHaveBeenCalledOnce();
        expect(staffing).toHaveBeenCalledOnce();
    });
});
