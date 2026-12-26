import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { Suspense, useCallback, useEffect, useState } from "react";
import { matchPath, Outlet, useNavigate } from "react-router-dom";

import PageTip from "@/Components/shared/PageTip";
import RequestError from "@/Components/shared/RequestError";
import SectionLoading from "@/Components/shared/SectionLoading";
import {
    NewIncidentSocketData,
    useCompetitionSocketEvents,
} from "@/hooks/useCompetitionSocketEvents";
import { useDelegateAccess } from "@/hooks/useDelegateAccess";
import { useDelegateAccessSocket } from "@/hooks/useDelegateAccessSocket";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useNavItems } from "@/hooks/useNavItems";
import { useClosePageTipOnLeave } from "@/hooks/usePageTip";
import { useRefetchOnReconnect } from "@/hooks/useRefetchOnReconnect";
import { useScrollToTop } from "@/hooks/useScrollToTop";
import { useToast } from "@/hooks/useToast";
import { useWaitingDevicesCount } from "@/hooks/useWaitingDevicesCount";
import { activityCodeToName } from "@/lib/activities";
import {
    competitionAtom,
    pageHeaderAtom,
    quickEntryAtom,
    unresolvedIncidentsCountAtom,
} from "@/lib/atoms";
import { getSessionStatus, getToken, getUserInfo, logout } from "@/lib/auth";
import {
    competitionSettingsQuery,
    getCompetitionInfo,
} from "@/lib/competition";
import {
    refreshMyDelegateGrants,
    showNoFreeDelegateNotice,
} from "@/lib/delegateGrants";
import { getEvents } from "@/lib/events";
import { getUnresolvedIncidentsCount } from "@/lib/incidents";
import {
    integratedLiveConnectionQuery,
    invalidateIntegratedLiveRounds,
} from "@/lib/integratedLive";
import { Competition } from "@/lib/interfaces";
import {
    getCompetitionDayLabel,
    getDefaultCrumbs,
    getDetailLabel,
    getMobileBackTarget,
    MORE_PATH,
} from "@/lib/navigation";
import {
    registerServiceWorker,
    showBrowserNotification,
} from "@/lib/notifications";
import { isOrganizerOrDelegate } from "@/lib/permissions";
import { queryClient } from "@/lib/queryClient";
import { getQuickEntryPlacement } from "@/lib/quickEntry";
import { showTutorialNotice, TutorialNoticeSocketData } from "@/lib/tutorial";
import {
    cn,
    isMobile,
    isNotificationsSupported,
    officialResultsDestinationName,
} from "@/lib/utils";
import { invalidateIncidentLists } from "@/Pages/Main/Incidents/incidentsContext";
import { socket } from "@/socket";

import DelegateAccessBanner from "./DelegateAccessBanner";
import DesktopHeader from "./DesktopHeader";
import DesktopSidebar from "./DesktopSidebar";
import EnterAttemptFab from "./EnterAttemptFab";
import MobileHeader from "./MobileHeader";
import MobileTabBar from "./MobileTabBar";
import { prefetchMainTabs } from "./prefetchNavigation";
import QuickEntryHost from "./QuickEntryHost";

const Layout = () => {
    const userInfo = getUserInfo();
    const navigate = useNavigate();
    const [competition, setCompetition] = useAtom(competitionAtom);
    const [unresolvedIncidentsCount, setUnresolvedIncidentsCount] = useAtom(
        unresolvedIncidentsCountAtom
    );
    const [isCompetitionError, setIsCompetitionError] = useState(false);
    const { toast } = useToast();
    useRefetchOnReconnect();

    const fetchUnresolvedIncidentsCount = useCallback(() => {
        getUnresolvedIncidentsCount().then((data) =>
            setUnresolvedIncidentsCount(data.count ?? 0)
        );
    }, [setUnresolvedIncidentsCount]);

    const applyCompetition = useCallback(
        (response: Awaited<ReturnType<typeof getCompetitionInfo>> | null) => {
            if (response?.status === 404) {
                navigate("/competition/import");
                return;
            }
            // 35 files read this atom: only a real competition goes in
            if (response?.status !== 200) {
                setIsCompetitionError(true);
                return;
            }
            setIsCompetitionError(false);
            setCompetition(response.data);
        },
        [navigate, setCompetition]
    );
    const fetchCompetition = useCallback(
        () =>
            getCompetitionInfo()
                .catch(() => null)
                .then(applyCompetition),
        [applyCompetition]
    );

    const userKey: string | undefined = userInfo
        ? (userInfo.id ?? userInfo.username ?? "signed-in")
        : undefined;

    useEffect(() => {
        if (!userKey || !isNotificationsSupported()) return;
        if (import.meta.env.PROD && isMobile()) registerServiceWorker();
        Notification.requestPermission();
    }, [userKey]);

    // Delegate access for a group given, started or ended (SPEC-013): what
    // it shows changes with it
    useDelegateAccessSocket(
        socket,
        userKey,
        () => {
            fetchUnresolvedIncidentsCount();
            void invalidateIncidentLists();
        },
        // Every delegate competes in a group about to start (SPEC-015)
        (groups) =>
            groups.forEach((group) =>
                showNoFreeDelegateNotice(group, () => navigate("/"))
            )
    );

    useCompetitionSocketEvents(socket, userKey, {
        onIntegratedLiveRoundsChanged: () => {
            void invalidateIntegratedLiveRounds();
        },
        onRoundShouldBeOpened: ({ roundId, blockers }) => {
            void invalidateIntegratedLiveRounds();
            if (!isOrganizerOrDelegate() || !isNotificationsSupported()) {
                return;
            }
            const title = `Open ${activityCodeToName(roundId)} in WCA Integrated Live Results?`;
            const body =
                blockers.length > 0
                    ? blockers.join(". ")
                    : "Its first group started. Open it from Home.";
            Notification.requestPermission().then((permission) => {
                if (permission !== "granted") return;
                showBrowserNotification({
                    title,
                    body,
                    tag: `roundShouldBeOpened-${roundId}`,
                    onClick: () => navigate("/"),
                });
            });
        },
        onIntegratedLiveConnectionChanged: () => {
            fetchCompetition();
            void queryClient.invalidateQueries({
                queryKey: [integratedLiveConnectionQuery.key],
            });
            void queryClient.invalidateQueries({
                queryKey: [competitionSettingsQuery.key],
            });
        },
        onScoretakingSoftwareChanged: ({ officialResultsDestination }) => {
            fetchCompetition();
            void queryClient.invalidateQueries({
                queryKey: [competitionSettingsQuery.key],
            });
            toast({
                title: "The WCA website changed where results go",
                description:
                    officialResultsDestination === "NONE"
                        ? "FKMTime doesn't send official results anywhere from now on."
                        : `FKMTime sends official results to ${officialResultsDestinationName(officialResultsDestination)} from now on, starting with every result entered so far.`,
            });
        },
        onNewIncident: (data: NewIncidentSocketData) => {
            fetchUnresolvedIncidentsCount();
            if (!isNotificationsSupported()) return;
            const message = `Competitor ${data.competitorName} on station ${data.deviceName}`;
            // A delegate call made during a tutorial (SPEC-012)
            const title = data.isTutorial
                ? "Tutorial incident"
                : "New incident";
            Notification.requestPermission().then((permission) => {
                if (permission !== "granted") return;
                showBrowserNotification({
                    title,
                    body: message,
                    tag: `newIncident-${data.id}`,
                    onClick: () => navigate("/incidents"),
                    skipIfShown: true,
                });
            });
        },
        onTutorialNotice: (notice: TutorialNoticeSocketData) => {
            fetchUnresolvedIncidentsCount();
            void queryClient.invalidateQueries({
                predicate: ({ queryKey: [path] }) =>
                    typeof path === "string" && path.startsWith("device"),
            });
            showTutorialNotice(notice, () => navigate("/devices"));
        },
        onGroupShouldBeChanged: (data: { message: string }) => {
            if (!isNotificationsSupported()) return;
            Notification.requestPermission().then((permission) => {
                if (permission !== "granted") return;
                showBrowserNotification({
                    title: "Group should be changed",
                    body: data.message,
                    // Phones only: a desktop shows each one
                    tag: isMobile() ? "groupShouldBeChanged" : undefined,
                    skipIfShown: true,
                });
            });
        },
    });

    useEffect(() => {
        let isUnmounted = false;
        getSessionStatus().then((status) => {
            if (isUnmounted) return;
            if (status === "ended") {
                logout();
                navigate("/auth/login", { replace: true });
                return;
            }
            // Without an answer from the server the panel still opens: its
            // requests report their own errors, and the socket keeps retrying
            socket.auth = { token: getToken() };
            socket.connect();
            void fetchCompetition();
            void getEvents().catch(() => undefined);
            fetchUnresolvedIncidentsCount();
        });
        // The server knows a connection by the token it was opened with, so
        // it ends with the panel: whoever signs in next opens their own
        return () => {
            isUnmounted = true;
            socket.disconnect();
            socket.auth = {};
        };
    }, [navigate, fetchCompetition, fetchUnresolvedIncidentsCount]);

    if (!userInfo) return <></>;
    if (!competition) {
        return isCompetitionError ? (
            <div className="p-4 md:p-8">
                <RequestError onRetry={fetchCompetition} />
            </div>
        ) : (
            <></>
        );
    }
    return (
        <AppShell
            competition={competition}
            unresolvedIncidentsCount={unresolvedIncidentsCount}
        />
    );
};

interface AppShellProps {
    competition: Competition;
    unresolvedIncidentsCount: number;
}

const AppShell = ({ competition, unresolvedIncidentsCount }: AppShellProps) => {
    useScrollToTop();
    useClosePageTipOnLeave();
    const { items, activeItem, pathname } = useNavItems();
    const firstRound = competition.wcif.events[0]?.rounds[0]?.id;
    useEffect(() => prefetchMainTabs(items, firstRound), [items, firstRound]);

    const pageHeader = useAtomValue(pageHeaderAtom);
    const setQuickEntry = useSetAtom(quickEntryAtom);
    const delegateAccess = useDelegateAccess();
    const waitingDevicesCount = useWaitingDevicesCount(
        items.some((item) => item.id === "devices")
    );

    const canAccessSettings = items.some((item) => item.id === "settings");
    const roundMatch = matchPath("/results/round/:id", pathname);
    const { canEnterAttempts, showFab } = getQuickEntryPlacement({
        useFkmTimeDevices: competition.useFkmTimeDevices,
        isDelegate: delegateAccess.isDelegate,
        canAddAttempts: delegateAccess.can("ADD_ATTEMPT"),
        pathname,
    });

    const isHome = activeItem?.id === "home";
    const crumbs = pageHeader?.crumbs ?? getDefaultCrumbs(pathname, activeItem);
    const mobileTitle =
        pageHeader?.title ??
        (isHome
            ? competition.name
            : pathname === MORE_PATH
              ? "More"
              : (getDetailLabel(pathname) ?? activeItem?.label ?? "FKMTime"));
    const mobileSubtitle =
        pageHeader?.subtitle ??
        (isHome
            ? getCompetitionDayLabel(
                  competition.wcif.schedule.startDate,
                  competition.wcif.schedule.numberOfDays
              )
            : undefined);
    useDocumentTitle(
        isHome ? null : crumbs[crumbs.length - 1]?.label,
        competition.name
    );
    const backTo =
        pageHeader?.backTo !== undefined
            ? pageHeader.backTo
            : getMobileBackTarget(pathname, items, activeItem);

    const openQuickEntry = () => {
        // Who a grantee covers grows as competitors solve in the group
        if (!delegateAccess.isDelegate) void refreshMyDelegateGrants();
        setQuickEntry({ isOpen: true, roundId: roundMatch?.params.id });
    };

    return (
        <div className="min-h-dvh md:flex">
            <DesktopSidebar
                items={items}
                activeItem={activeItem}
                unresolvedIncidentsCount={unresolvedIncidentsCount}
                waitingDevicesCount={waitingDevicesCount}
            />
            <div className="flex min-w-0 flex-1 flex-col">
                <DesktopHeader
                    competitionName={competition.name}
                    // Home's heading is the competition itself
                    crumbs={isHome ? [] : crumbs}
                    canEnterAttempts={canEnterAttempts}
                    canAccessSettings={canAccessSettings}
                    onEnterAttempt={openQuickEntry}
                />
                <MobileHeader
                    title={mobileTitle}
                    subtitle={mobileSubtitle}
                    subtitleEventId={pageHeader?.subtitleEventId}
                    backTo={backTo}
                    canAccessSettings={canAccessSettings}
                />
                {!delegateAccess.isDelegate && (
                    <DelegateAccessBanner grants={delegateAccess.grants} />
                )}
                <main
                    tabIndex={-1}
                    className={cn(
                        "flex flex-1 flex-col gap-5 px-4 pb-[calc(max(env(safe-area-inset-bottom),0.375rem)+5.5rem)] pt-4 outline-hidden md:px-8 md:pb-10 md:pt-6",
                        // Room for the Enter attempt button above the tab bar
                        showFab &&
                            "pb-[calc(max(env(safe-area-inset-bottom),0.375rem)+9rem)]"
                    )}
                >
                    {/* Home shows it below its alerts */}
                    {!isHome && <PageTip />}
                    <Suspense
                        fallback={<SectionLoading label="Loading page" />}
                    >
                        <Outlet />
                    </Suspense>
                </main>
            </div>
            <MobileTabBar
                items={items}
                activeItem={activeItem}
                pathname={pathname}
                unresolvedIncidentsCount={unresolvedIncidentsCount}
            />
            {showFab && <EnterAttemptFab onClick={openQuickEntry} />}
            <QuickEntryHost />
        </div>
    );
};

export default Layout;
