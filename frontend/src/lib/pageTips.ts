import { matchPath } from "react-router-dom";

import { NavId, NavItem } from "./navigation";
import { getQueryData, setQueryData } from "./queryCache";
import { queryClient } from "./queryClient";
import { backendQuery, backendRequest } from "./request";

export interface PageTips {
    /** Null until the user answers the welcome on Home */
    enabled: boolean | null;
    /** Pages whose tip the user has already seen */
    seen: string[];
}

export interface PageTipContext {
    useFkmTimeDevices: boolean;
    isDelegate: boolean;
    isOrganizerOrDelegate: boolean;
    isStageLeaderOrAbove: boolean;
}

export interface PageTipContent {
    title: string;
    text: string;
}

export const pageTipsQuery = backendQuery<PageTips>("settings/tips");

// Only this panel changes them, so a refetch could only bring back the state
// from before a save that is still on its way
queryClient.setQueryDefaults([pageTipsQuery.key], { staleTime: Infinity });

/** Shows the change at once. If the save fails, the tip comes back next time. */
export const savePageTips = (tips: PageTips) => {
    setQueryData(pageTipsQuery.key, tips);
    void backendRequest(pageTipsQuery.key, "PUT", true, tips, {
        // Closing the panel right after must not lose it
        keepalive: true,
    }).catch(() => undefined);
};

/** Shows every tip again, also those already seen */
export const turnOnPageTips = () => savePageTips({ enabled: true, seen: [] });

export const turnOffPageTips = () =>
    savePageTips({
        enabled: false,
        seen: getQueryData<PageTips>(pageTipsQuery.key)?.seen ?? [],
    });

/** Closes what the page shows: a tip won't come back, the welcome is skipped */
export const closePageTip = (page: NavId) => {
    const tips = getQueryData<PageTips>(pageTipsQuery.key);
    if (tips?.enabled === null) turnOffPageTips();
    else if (tips?.enabled && !tips.seen.includes(page))
        savePageTips({ ...tips, seen: [...tips.seen, page] });
};

/** Pages below a section's first page that its tip is about too */
const isWorkPage = (pathname: string) =>
    !!matchPath("/results/round/:id", pathname) ||
    (!!matchPath("/attendance/:id", pathname) &&
        !["/attendance/missed", "/attendance/statistics"].includes(pathname));

/** The page whose tip belongs on this path */
export const getTipPage = (pathname: string, item?: NavItem) =>
    item && (pathname === item.to || isWorkPage(pathname)) ? item.id : null;

export const getWelcome = (ctx: PageTipContext): PageTipContent => {
    const getRoleText = () => {
        if (ctx.isDelegate)
            return `Home shows which group is running in each room. ${
                ctx.useFkmTimeDevices
                    ? "When a judge calls you from a station, open Incidents."
                    : "Record incidents under Incidents."
            }`;
        if (ctx.isOrganizerOrDelegate)
            return "Home shows which group is running in each room. To run a different one, click Change group.";
        if (ctx.isStageLeaderOrAbove)
            return "Find your room below and click Attendance to see who's here for the current group.";
        return "Open Check in as competitors arrive. You can find someone by name or WCA ID.";
    };
    return {
        title: "Welcome to FKMTime",
        text: `${getRoleText()} FKMTime can show you a short tip the first time you open each page.`,
    };
};

export const getPageTip = (
    page: NavId,
    ctx: PageTipContext
): PageTipContent | null => {
    switch (page) {
        case "home":
            return ctx.isOrganizerOrDelegate
                ? {
                      title: "Run a group",
                      text: "When a group is done, start the next one from its room's card. To run any other group, click Change group. If Change groups automatically is on, FKMTime starts the next group for you.",
                  }
                : {
                      title: "Find your group",
                      text: "Check the event and group number in your room. If the wrong group is running, ask an organizer or delegate to change it.",
                  };
        case "schedule":
            return {
                title: "See what's next",
                text: "The current activity is highlighted. If the competition has several rooms, pick yours under Room.",
            };
        case "incidents":
            if (!ctx.isDelegate)
                return {
                    title: "Resolve an incident",
                    text: "Open the incident to see the attempt and what you can do with it.",
                };
            return ctx.useFkmTimeDevices
                ? {
                      title: "Resolve an incident",
                      text: "When a judge calls you, the station waits for your decision. Open the incident and choose Mark as resolved or Save and give extra.",
                  }
                : {
                      title: "Record an incident",
                      text: "Record an incident under Manual. Warnings lists the warnings people already have.",
                  };
        case "persons":
            return {
                title: "Find a competitor",
                text: ctx.useFkmTimeDevices
                    ? "Search by name or WCA ID. If you find someone's card, enter its ID in the Card filter to see whose it is. On a phone, it's under Filters."
                    : "Search by name or WCA ID.",
            };
        case "checkIn":
            return {
                title: "Check in a competitor",
                text: "Scan the competitor's card and check the name, then scan it again or press Enter. If they have no card yet, find them by name or WCA ID and scan one to assign it. For a newcomer, tick the newcomer checks first.",
            };
        case "attendance":
            return {
                title: "Take attendance",
                text: "Pick a group. When a judge, scrambler or runner arrives, click Mark present (the tick) next to their name.",
            };
        case "results":
            return ctx.isDelegate
                ? {
                      title: "Double-check a scorecard",
                      text: "Open a round and click Double check. Type the competitor's ID from the scorecard, compare every attempt, then press Enter to confirm.",
                  }
                : {
                      title: "Look up results",
                      text: "Pick an event, then a round, to see each competitor's attempts, average and best result.",
                  };
        case "live":
            return {
                title: "Follow live solves",
                text: "Each station has its own card. You can see who's in inspection and whose timer is running.",
            };
        case "rounds":
            return {
                title: "Open the next round",
                text: "Finish checking a round before you open the next one. Opening a round locks the one before it.",
            };
        case "devices":
            return {
                title: "Check the stations",
                text: ctx.isDelegate
                    ? "Check each station's battery and Wi-Fi signal. To let newcomers practice, open a station's menu and choose Start tutorial. FKMTime doesn't save those solves."
                    : "Check each station's battery and Wi-Fi signal.",
            };
        case "screens":
            return {
                title: "Change what's on the screens",
                text: "Click Announce to show a message. To change every screen at once, use All screens or pick a saved scene under Scenes.",
            };
        case "setup":
            return {
                title: "Update groups and registrations",
                text: "If you change groups or registrations on the WCA website, open Competition and click Sync with WCA.",
            };
        case "scrambles":
            return {
                title: "Import scrambles",
                text: "Export the encrypted scrambles JSON from TNoodle and upload it under Import. Keep the password: the scrambling device asks for it.",
            };
        case "statistics":
            return {
                title: "Count solves by round",
                text: "By round shows how many solves each round had, and how many were extras, DNFs or entered by hand.",
            };
        default:
            return null;
    }
};
