import {
    attendanceScopeQuery,
    getAutoSelectedGroup,
    groupAttendanceQuery,
    roundStaffingQuery,
} from "@/lib/attendance";
import {
    competitionSettingsQuery,
    competitionStatisticsQuery,
} from "@/lib/competition";
import { devicesQuery, stationDevicesQuery } from "@/lib/devices";
import {
    manualIncidentsQuery,
    unresolvedIncidentsQuery,
} from "@/lib/incidents";
import { integratedLiveRoundsQuery } from "@/lib/integratedLive";
import { getMobileTabs, NavItem } from "@/lib/navigation";
import {
    isOrganizerOrDelegate,
    isStageLeaderOrOrganizerOrDelegate,
} from "@/lib/permissions";
import { checkInCountsQuery, firstPersonsPageQuery } from "@/lib/persons";
import {
    LIVE_MAX_AGE,
    prefetchQuery,
    Query,
    toQueryOptions,
} from "@/lib/queryCache";
import { queryClient } from "@/lib/queryClient";
import { roundResultsQuery } from "@/lib/results";
import { roomsProgressQuery, roomsQuery } from "@/lib/rooms";
import { getLiveRoundIds } from "@/lib/roundOptions";
import { scrambleSetCountsQuery } from "@/lib/scrambleSets";
import { screensQuery } from "@/lib/screens";
import { settingsQuery } from "@/lib/settings";
import { preloadPage, tabPages } from "@/tabPages";

const live = { maxAge: LIVE_MAX_AGE };

// Results and Attendance both pick their initial view from the same rooms
// request. Share it with Home and wait for a stage lead's scope as well.
const loadRooms = () => queryClient.fetchQuery(toQueryOptions(roomsQuery));

export const prefetchAttendance = async () => {
    if (!isStageLeaderOrOrganizerOrDelegate()) return;
    const [rooms, scope] = await Promise.all([
        loadRooms(),
        isOrganizerOrDelegate()
            ? null
            : queryClient.fetchQuery({
                  ...toQueryOptions(attendanceScopeQuery),
                  staleTime: LIVE_MAX_AGE,
              }),
    ]);
    const limited = scope && !scope.allRooms ? scope : null;
    const group = getAutoSelectedGroup(
        limited
            ? rooms.filter((room) =>
                  limited.rooms.some(({ id }) => id === room.id)
              )
            : rooms
    );
    if (!group || (limited && !limited.groupIds.includes(group))) return;
    prefetchQuery(groupAttendanceQuery(group), live);
    prefetchQuery(roundStaffingQuery(group.split("-g")[0]), live);
};

const prefetchPage = (load: () => Promise<unknown>, query: Query<unknown>) => {
    preloadPage(load);
    prefetchQuery(query, live);
};

/** Only called for links the current user can see. */
const prefetchNavItem = (item: NavItem, firstRound?: string) => {
    switch (item.id) {
        case "home":
            preloadPage(tabPages.Home);
            prefetchQuery(roomsQuery, live);
            prefetchQuery(roomsProgressQuery, live);
            break;
        case "incidents":
            preloadPage(tabPages.IncidentsLayout);
            return item.to === "/incidents/manual"
                ? prefetchPage(tabPages.ManualIncidents, manualIncidentsQuery())
                : prefetchPage(
                      tabPages.OpenIncidents,
                      unresolvedIncidentsQuery
                  );
        case "results":
            preloadPage(
                item.to === "/results" ? tabPages.Results : tabPages.PublicView
            );
            void loadRooms()
                .then((rooms) => {
                    const round = getLiveRoundIds(rooms)[0] ?? firstRound;
                    if (round) prefetchQuery(roundResultsQuery(round), live);
                })
                .catch(() => undefined);
            break;
        case "attendance":
            preloadPage(tabPages.Attendance);
            void prefetchAttendance().catch(() => undefined);
            break;
        case "persons":
            return prefetchPage(tabPages.Persons, firstPersonsPageQuery);
        case "checkIn":
            return prefetchPage(tabPages.CheckIn, checkInCountsQuery);
        case "setup":
            return prefetchPage(tabPages.Competition, competitionSettingsQuery);
        case "devices":
            return prefetchPage(tabPages.Devices, devicesQuery);
        case "screens":
            return prefetchPage(tabPages.Screens, screensQuery);
        case "live":
            return prefetchPage(tabPages.LiveSolving, stationDevicesQuery);
        case "rounds":
            return prefetchPage(tabPages.Rounds, integratedLiveRoundsQuery);
        case "statistics":
            return prefetchPage(
                tabPages.CompetitionStatistics,
                competitionStatisticsQuery
            );
        case "schedule":
            preloadPage(tabPages.Schedule);
            break;
        case "scrambles":
            return prefetchPage(
                tabPages.ScramblesAdmin,
                scrambleSetCountsQuery
            );
        case "settings":
            return prefetchPage(tabPages.Settings, settingsQuery);
    }
};

// Limit startup work to the primary tabs. Other links wait for intent.
export const prefetchMainTabs = (items: NavItem[], firstRound?: string) => {
    for (const item of getMobileTabs(items)) prefetchNavItem(item, firstRound);
    preloadPage(tabPages.More);
};

export const navPrefetchHandlers = (item: NavItem) => {
    const warm = () => prefetchNavItem(item);
    return { onPointerEnter: warm, onFocus: warm };
};
