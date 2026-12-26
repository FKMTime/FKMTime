import { describe, expect, it } from "vitest";

import { findActiveNavItem, getNavItems } from "./navigation";
import { getPageTip, getTipPage, getWelcome } from "./pageTips";

const delegate = {
    useFkmTimeDevices: true,
    isDelegate: true,
    isOrganizerOrDelegate: true,
    isStageLeaderOrAbove: true,
};
const organizer = { ...delegate, isDelegate: false };
const stageLeader = { ...organizer, isOrganizerOrDelegate: false };
const staff = { ...stageLeader, isStageLeaderOrAbove: false };

const pageAt = (pathname: string, ctx = delegate) => {
    const items = getNavItems({ ...ctx, canAccessSettings: true });
    return getTipPage(pathname, findActiveNavItem(pathname, items));
};

describe("getTipPage", () => {
    it.each([
        ["/", "home"],
        ["/results", "results"],
        ["/results/round/333-r1", "results"],
        ["/results/live", "live"],
        ["/attendance", "attendance"],
        ["/attendance/333-r1-g1", "attendance"],
        ["/competition", "setup"],
    ])("puts a tip on %s", (pathname, page) => {
        expect(pageAt(pathname)).toBe(page);
    });

    it.each([
        "/incidents/an-incident",
        "/persons/a-person",
        "/results/round/333-r1/double-check",
        "/attendance/statistics",
        "/attendance/missed",
        "/users",
        "/more",
    ])("leaves %s without one", (pathname) => {
        expect(pageAt(pathname)).toBeNull();
    });

    it("knows the Results page of someone who isn't a delegate", () => {
        expect(pageAt("/results/public", organizer)).toBe("results");
    });
});

describe("getWelcome", () => {
    it("points each role at where they start", () => {
        expect(getWelcome(delegate).text).toContain("open Incidents");
        expect(getWelcome(organizer).text).toContain("click Change group");
        expect(getWelcome(stageLeader).text).toContain("click Attendance");
        expect(getWelcome(staff).text).toContain("Open Check in");
    });

    it("doesn't mention stations where there are none", () => {
        expect(
            getWelcome({ ...delegate, useFkmTimeDevices: false }).text
        ).not.toContain("station");
    });
});

describe("getPageTip", () => {
    it("only mentions what the user can do", () => {
        expect(getPageTip("home", organizer)?.text).toContain("Change group");
        expect(getPageTip("home", staff)?.text).not.toContain("Change group.");
        expect(getPageTip("devices", delegate)?.text).toContain("tutorial");
        expect(getPageTip("devices", organizer)?.text).not.toContain(
            "tutorial"
        );
        expect(getPageTip("results", organizer)?.text).not.toContain(
            "Double check"
        );
    });

    it("has nothing for Settings", () => {
        expect(getPageTip("settings", delegate)).toBeNull();
    });
});
