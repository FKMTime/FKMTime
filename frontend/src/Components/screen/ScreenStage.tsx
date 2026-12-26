import { useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { Maximize, Volume2 } from "lucide-react";
import { ReactNode, useEffect, useMemo, useRef, useState } from "react";

import H2hBracket from "@/Components/h2h/H2hBracket";
import H2hScoreboard from "@/Components/h2h/H2hScoreboard";
import LoadingPage from "@/Components/LoadingPage";
import AnnouncementCard, {
    StartingSoonSlide,
} from "@/Components/screen/AnnouncementCard";
import { StatusDot } from "@/Components/shared/StatusBadge";
import { Button } from "@/Components/ui/button";
import { useAnnouncements } from "@/hooks/useAnnouncements";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useRefetchOnReconnect } from "@/hooks/useRefetchOnReconnect";
import { useSocketEvents } from "@/hooks/useSocketEvents";
import { useSocketRoom } from "@/hooks/useSocketRoom";
import { useWakeLock } from "@/hooks/useWakeLock";
import { competitionAtom } from "@/lib/atoms";
import { getPublicCompetitionInfo, publicRoomsQuery } from "@/lib/competition";
import { getEventIconClass, getEventName, getEvents } from "@/lib/events";
import { publicH2hQuery } from "@/lib/h2hPublic";
import { createRecordLookup, publicRecordsQuery } from "@/lib/liveRecords";
import { StationInfo, StationRemoved, withoutStation } from "@/lib/liveSolving";
import {
    getFollowedH2hRoundId,
    getLivePageCount,
    getLiveSlides,
    getTvH2hRounds,
    getTvSlides,
    getTvZoom,
    stepSlide,
} from "@/lib/publicTv";
import { QueryError, toQueryOptions } from "@/lib/queryCache";
import { publicRoundResultsQuery } from "@/lib/results";
import {
    pinnedH2hRoundId,
    Program,
    programSlides,
    resultsTopOnly,
    ScreenShowing,
    SLIDE_LABELS,
    slideDuration,
    slideShowing,
    usesSlide,
    VenueSlideType,
} from "@/lib/screens";
import { formatClockTime, formatElapsed } from "@/lib/time";
import { TV_ENTERED_MS, tvResultPages } from "@/lib/tvResults";
import { cn } from "@/lib/utils";
import {
    missingCount,
    missingVolunteersQuery,
    restOfToday,
    roomNowNext,
    screenMissingVolunteersQuery,
    waitingAreaQuery,
} from "@/lib/venueSlides";

import { getH2hRoundIds } from "../../Pages/Public/publicNavigation";
import TvLiveSlide from "./TvLiveSlide";
import TvResultsSlide, { EnteredAttempt } from "./TvResultsSlide";
import {
    TvNowNextSlide,
    TvScheduleSlide,
    TvVolunteersSlide,
} from "./TvVenueSlides";

const ROOMS_REFRESH_MS = 60_000;
// Records move with results entered here; the server caches them 30 s
const RECORDS_REFRESH_MS = 60_000;
const CONTROLS_HIDE_MS = 3_000;

export interface ScreenStageStatus {
    showing: ScreenShowing;
    /** Sound is on, but the browser waits for a click to play it */
    soundBlocked: boolean;
}

interface ScreenStageProps {
    /** The managed screen's id, so messages for chosen screens find it */
    screenId?: string | null;
    program: Program;
    /** The screen's room, or null for every room */
    roomId: string | null;
    /** Connected to the server */
    isLive: boolean;
    /** Chime when an announcement comes up */
    sound: boolean;
    /** 0–100 */
    volume?: number;
    /** Group announcements over the program */
    announcements?: boolean;
    /** Live solving alone, without results or head-to-head slides */
    liveOnly?: boolean;
    /** Covers everything with this name, so a person can find the screen */
    identify?: string | null;
    /** What the screen shows, whenever that changes */
    onStatus?: (status: ScreenStageStatus) => void;
    /**
     * A small copy for the panel: as wide as its container, without the TV
     * page's controls, keys, tab title or wake lock, and leaving the panel's
     * competition alone
     */
    preview?: boolean;
}

/** What only the TV page itself does: name the tab, keep the screen awake */
const TvPageEffects = ({ title, name }: { title: string; name?: string }) => {
    useDocumentTitle(title, name);
    useWakeLock();
    return null;
};

/**
 * A venue screen (SPEC-017, SPEC-022): fullscreen, large type, showing its
 * program — slides in turn, one pinned slide, a message or a clock — with
 * group announcements on top. Nothing to click.
 */
const ScreenStage = ({
    screenId = null,
    program,
    roomId,
    isLive,
    sound,
    volume = 100,
    announcements = true,
    liveOnly = false,
    identify = null,
    onStatus,
    preview = false,
}: ScreenStageProps) => {
    const [competition, setCompetition] = useAtom(competitionAtom);
    // Polled as well as refetched on reconnect, in case a group change
    // was missed
    const { data: roomsData, dataUpdatedAt: roomsUpdatedAt } = useQuery({
        ...toQueryOptions(publicRoomsQuery),
        refetchInterval: ROOMS_REFRESH_MS,
    });
    const allRooms = useMemo(() => roomsData ?? [], [roomsData]);
    // A screen for one room shows only that room; an unknown room shows
    // them all
    const rooms = useMemo(
        () =>
            roomId && allRooms.some((room) => room.id === roomId)
                ? allRooms.filter((room) => room.id === roomId)
                : allRooms,
        [allRooms, roomId]
    );
    const [stations, setStations] = useState<Map<number, StationInfo>>(
        new Map()
    );
    const { data: records } = useQuery({
        ...toQueryOptions(publicRecordsQuery),
        refetchInterval: RECORDS_REFRESH_MS,
    });
    const recordFor = useMemo(() => createRecordLookup(records), [records]);
    const [slideIndex, setSlideIndex] = useState(0);
    const [stationsUpdatedAt, setStationsUpdatedAt] = useState(() =>
        Date.now()
    );
    const [now, setNow] = useState(new Date());
    // The attempt just entered in the round on screen, lit for a moment
    const [entered, setEntered] = useState<EnteredAttempt | null>(null);
    useEffect(() => {
        if (!entered) return;
        const off = setTimeout(() => setEntered(null), TV_ENTERED_MS);
        return () => clearTimeout(off);
    }, [entered]);
    // A preview starts tiny, so its stage can't widen what it measures
    const [zoom, setZoom] = useState(() =>
        preview ? 0.1 : getTvZoom(window.innerWidth, window.innerHeight)
    );
    const [showControls, setShowControls] = useState(!preview);
    // A preview takes its zoom from its own width instead of the window's
    const frameRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const frame = frameRef.current;
        if (!preview || !frame) return;
        const fit = () => setZoom(frame.clientWidth / 1280);
        fit();
        const observer = new ResizeObserver(fit);
        observer.observe(frame);
        return () => observer.disconnect();
    }, [preview]);

    const liveRoundIds = useMemo(
        () => [
            ...new Set(
                rooms.flatMap((room) =>
                    room.currentGroupIds.map((id) => id.split("-g")[0])
                )
            ),
        ],
        [rooms]
    );
    // A head-to-head round in progress: its bracket, or the match on stage.
    // One at a time, as a venue runs one such round at once.
    const h2hRoundIds = useMemo(
        () => getH2hRoundIds(competition?.wcif),
        [competition]
    );
    const h2hRoundId = liveOnly
        ? null
        : (pinnedH2hRoundId(program) ??
          getFollowedH2hRoundId(liveRoundIds, h2hRoundIds));
    const h2hQuery = publicH2hQuery(h2hRoundId ?? "");
    const {
        data: h2hView,
        dataUpdatedAt: h2hUpdatedAt,
        error: h2hError,
        refetch: refetchH2h,
    } = useLiveQuery(h2hQuery, { enabled: !!h2hRoundId });
    const h2hRounds = useMemo(
        () => getTvH2hRounds(h2hRoundId, h2hView),
        [h2hRoundId, h2hView]
    );
    // Nobody is at the TV to press retry: a bracket that failed to load
    // (or isn't created yet) is fetched again until it comes
    useEffect(() => {
        if (!h2hError) return;
        const retry = setInterval(() => void refetchH2h(), ROOMS_REFRESH_MS);
        return () => clearInterval(retry);
    }, [h2hError, refetchH2h]);
    const shownStations = useMemo(
        () =>
            Array.from(stations.values()).filter(
                (station) =>
                    rooms === allRooms ||
                    rooms.some((room) => room.id === station.roomId)
            ),
        [stations, rooms, allRooms]
    );
    // Past 16 stations, live solving takes a slide per page
    const livePages = getLivePageCount(shownStations.length);

    // The venue slides: what each room runs now and next, who hasn't come
    // to volunteer, the rest of the day, and the next group's call
    const wcif = competition?.wcif;
    const nowNext = useMemo(
        () => (wcif ? rooms.map((room) => roomNowNext(wcif, room, now)) : []),
        [wcif, rooms, now]
    );
    const schedule = useMemo(
        () =>
            wcif
                ? restOfToday(
                      wcif,
                      allRooms,
                      now,
                      rooms === allRooms ? null : rooms.map((r) => r.name)
                  )
                : [],
        [wcif, allRooms, rooms, now]
    );
    // A paired screen asks with its token; the panel's live view of it,
    // with the organiser's sign-in
    const showsVolunteers = !!screenId && usesSlide(program, "volunteers");
    const volunteersQuery =
        preview && screenId
            ? screenMissingVolunteersQuery(screenId)
            : missingVolunteersQuery;
    const { data: volunteers } = useLiveQuery(volunteersQuery, {
        enabled: showsVolunteers,
        refetchInterval: ROOMS_REFRESH_MS,
    });
    // The competition's own waiting-area line; the default without a token
    const { data: waitingArea } = useLiveQuery(waitingAreaQuery, {
        enabled: !preview && !!screenId && usesSlide(program, "startingSoon"),
        refetchInterval: ROOMS_REFRESH_MS,
    });
    const instruction = waitingArea?.text ?? null;
    const soon = nowNext.find((r) => r.next);
    const startingSoon = useMemo(
        () =>
            soon?.next
                ? {
                      id: `starting-soon-${soon.next.groupId}`,
                      kind: "groupNext" as const,
                      roomId: soon.room.id,
                      roomName: soon.room.name,
                      roomColor: soon.room.color,
                      groupId: soon.next.groupId,
                      competitors: [],
                      next: null,
                      createdAt: soon.next.startTime,
                      instruction,
                  }
                : null,
        [soon, instruction]
    );
    const venue = useMemo(() => {
        const has: Record<VenueSlideType, boolean> = {
            nowNext: nowNext.some((r) => r.current.length > 0 || r.next),
            volunteers: missingCount(volunteers?.groups) > 0,
            schedule: schedule.length > 0,
            startingSoon: !!startingSoon,
        };
        return (Object.keys(has) as VenueSlideType[]).filter((t) => has[t]);
    }, [nowNext, volunteers, schedule, startingSoon]);
    const slides = useMemo(
        () =>
            liveOnly
                ? getLiveSlides(livePages)
                : programSlides(program, {
                      all: getTvSlides(
                          liveRoundIds,
                          h2hRounds,
                          h2hRoundIds,
                          livePages
                      ),
                      h2hRounds,
                      livePages,
                      venue,
                  }),
        [
            liveOnly,
            program,
            liveRoundIds,
            h2hRounds,
            h2hRoundIds,
            livePages,
            venue,
        ]
    );
    // When the matches stop (or start), the rotation starts over, so the
    // bracket is what comes up when a match ends
    const isMatchPlaying = slides[0]?.type === "h2hMatch";
    const [shownPlaying, setShownPlaying] = useState(isMatchPlaying);
    if (shownPlaying !== isMatchPlaying) {
        setShownPlaying(isMatchPlaying);
        setSlideIndex(0);
    }
    const currentIndex = stepSlide(slideIndex, slides.length, 0);
    const slide = slides.length > 0 ? slides[currentIndex] : null;
    const roundId = slide?.type === "results" ? slide.roundId : null;

    // Competition, event names and the rooms running each round
    useEffect(() => {
        // The panel has its own competition, with more in it than the public
        // one: a preview only needs the event names
        if (preview) {
            void getEvents();
            return;
        }
        Promise.all([getPublicCompetitionInfo(), getEvents()]).then(
            ([response]) => {
                if (response.status === 200) setCompetition(response.data);
            }
        );
    }, [setCompetition, preview]);

    // Results for the round on screen, keyed by round so a slide never
    // shows another round's results
    const resultsQuery = publicRoundResultsQuery(roundId ?? "");
    const { data: results, dataUpdatedAt: resultsUpdatedAt } = useLiveQuery(
        resultsQuery,
        { enabled: !!roundId }
    );

    // The page runs its own connection, outside the layouts, so it also
    // refetches on reconnect itself. The rooms are joined again on every
    // connect.
    useRefetchOnReconnect();
    // Group changes come at once, not with the next poll
    useSocketRoom("LiveSolving", {
        invalidateOn: {
            roomsUpdated: [publicRoomsQuery.key],
            attendanceUpdated: [volunteersQuery.key],
        },
    });
    const { announcement, soundBlocked } = useAnnouncements({
        screenId,
        roomId: rooms === allRooms ? null : roomId,
        rooms: allRooms,
        sound,
        volume,
        enabled: announcements,
    });
    useSocketRoom(roundId ? "Results" : null, {
        params: { roundId: roundId ?? "" },
        invalidateOn: { resultEntered: [resultsQuery.key] },
    });
    useSocketRoom(h2hRoundId ? "H2h" : null, {
        params: { roundId: h2hRoundId ?? "" },
        invalidateOn: { h2hUpdated: [h2hQuery.key] },
    });
    useSocketEvents({
        // Older servers send nothing: the slide then just refetches
        resultEntered: (data) => {
            const attempt = data as EnteredAttempt | null;
            if (attempt?.resultId && attempt.attemptNumber) setEntered(attempt);
        },
        currentStations: (data) => {
            setStations(
                new Map((data as StationInfo[]).map((s) => [s.espId, s]))
            );
            setStationsUpdatedAt(Date.now());
        },
        currentTimeInfo: (data) => {
            const station = data as StationInfo;
            setStations((prev) => new Map(prev).set(station.espId, station));
            setStationsUpdatedAt(Date.now());
        },
        stationRemoved: (data) => {
            const { espId } = data as StationRemoved;
            setStations((prev) => withoutStation(prev, espId));
            setStationsUpdatedAt(Date.now());
        },
    });

    // The newest of anything that arrived: stations, rooms or results
    const lastUpdate = new Date(
        Math.max(
            stationsUpdatedAt,
            roomsUpdatedAt,
            resultsUpdatedAt,
            h2hUpdatedAt
        )
    );

    // Each slide stays up as long as the program says
    // A results slide stays up for each page of its ranking
    const topOnly = resultsTopOnly(program);
    const slideMs = slide ? slideDuration(program, slide) : null;
    const resultPages =
        slide?.type === "results"
            ? tvResultPages(results?.length ?? 0, topOnly)
            : 1;
    const duration = slideMs && slideMs * resultPages;
    useEffect(() => {
        if (!duration || slides.length < 2) return;
        const next = setTimeout(
            () => setSlideIndex((i) => stepSlide(i, slides.length)),
            duration
        );
        return () => clearTimeout(next);
        // Restarted when the matches start or stop too, so the first slide
        // after that gets its full time
    }, [slideIndex, duration, slides.length, isMatchPlaying]);

    // Clock, arrow keys and screen size
    useEffect(() => {
        const tick = setInterval(() => setNow(new Date()), 15_000);
        if (preview) return () => clearInterval(tick);
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "ArrowRight")
                setSlideIndex((i) => stepSlide(i, slides.length));
            if (event.key === "ArrowLeft")
                setSlideIndex((i) => stepSlide(i, slides.length, -1));
        };
        const onResize = () =>
            setZoom(getTvZoom(window.innerWidth, window.innerHeight));
        window.addEventListener("keydown", onKey);
        window.addEventListener("resize", onResize);
        return () => {
            clearInterval(tick);
            window.removeEventListener("keydown", onKey);
            window.removeEventListener("resize", onResize);
        };
    }, [slides.length, preview]);

    // The fullscreen button and cursor hide once the mouse is still
    useEffect(() => {
        if (preview) return;
        let timeout = setTimeout(
            () => setShowControls(false),
            CONTROLS_HIDE_MS
        );
        const onMove = () => {
            setShowControls(true);
            clearTimeout(timeout);
            timeout = setTimeout(
                () => setShowControls(false),
                CONTROLS_HIDE_MS
            );
        };
        window.addEventListener("mousemove", onMove);
        return () => {
            clearTimeout(timeout);
            window.removeEventListener("mousemove", onMove);
        };
    }, [preview]);

    // What is up, for the panel's thumbnail
    const showing: ScreenShowing = identify
        ? { kind: "identify" }
        : announcement
          ? announcement.kind === "manual"
              ? { kind: "announcement", text: announcement.title }
              : { kind: "announcement" }
          : program.kind === "message"
            ? {
                  kind: "message",
                  text: program.text,
                  subtitle: program.subtitle ?? undefined,
              }
            : program.kind === "blank" || !slide
              ? { kind: "blank" }
              : slideShowing(slide);
    const showingKey = JSON.stringify(showing);
    useEffect(() => {
        onStatus?.({ showing: JSON.parse(showingKey), soundBlocked });
    }, [showingKey, soundBlocked, onStatus]);

    if (!competition) {
        return preview ? (
            <div className="aspect-video w-full rounded-lg bg-muted" />
        ) : (
            <LoadingPage />
        );
    }

    const reconnecting = (
        <span
            role="status"
            className="flex items-center gap-2 rounded-full bg-warning-soft px-4 py-2 text-lg font-semibold text-warning"
        >
            <StatusDot tone="warning" className="size-2.5" />
            Reconnecting · updated{" "}
            {formatElapsed(lastUpdate, now) === "now"
                ? "just now"
                : `${formatElapsed(lastUpdate, now)} ago`}
        </span>
    );

    const isLiveSlide = slide?.type === "live";
    let content: ReactNode;
    if (program.kind === "message" && !liveOnly) {
        content = (
            <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
                <p className="text-7xl font-bold tracking-[-0.02em] text-balance">
                    {program.text}
                </p>
                {program.subtitle && (
                    <p className="text-4xl text-muted-foreground text-balance">
                        {program.subtitle}
                    </p>
                )}
            </div>
        );
    } else if (!slide) {
        content = (
            <div className="flex flex-1 items-center justify-center">
                <span className="text-[12rem] font-bold tabular-nums tracking-[-0.03em]">
                    {formatClockTime(now)}
                </span>
            </div>
        );
    } else if (slide.type === "h2hMatch") {
        const h2hMatch = h2hView?.matches.find(
            (m) => m.matchNumber === slide.matchNumber
        );
        content = h2hView && h2hMatch && (
            <H2hScoreboard
                // A fresh scoreboard per match: nothing of the last one may
                // light up or time this one
                key={h2hMatch.id}
                view={h2hView}
                match={h2hMatch}
                stations={shownStations}
            />
        );
    } else if (slide.type === "h2hBracket") {
        content =
            h2hView?.roundId === slide.roundId ? (
                <H2hBracket
                    view={h2hView}
                    narrow={false}
                    fit={{ width: 1200, height: 560 }}
                />
            ) : (
                <p className="py-24 text-center text-3xl text-muted-foreground">
                    {h2hError instanceof QueryError && h2hError.status === 404
                        ? "The bracket for this round isn't ready yet."
                        : h2hError
                          ? "Couldn't load the bracket. Trying again…"
                          : "Loading the bracket…"}
                </p>
            );
    } else if (slide.type === "live") {
        content = (
            <TvLiveSlide
                stations={shownStations}
                rooms={rooms}
                recordFor={recordFor}
                page={slide.page}
                pages={livePages}
            />
        );
    } else if (slide.type === "nowNext") {
        content = <TvNowNextSlide rooms={nowNext} />;
    } else if (slide.type === "volunteers") {
        content = <TvVolunteersSlide groups={volunteers?.groups} />;
    } else if (slide.type === "schedule") {
        content = (
            <TvScheduleSlide items={schedule} showRooms={rooms.length > 1} />
        );
    } else if (slide.type === "startingSoon") {
        content = startingSoon ? (
            <StartingSoonSlide announcement={startingSoon} now={now} />
        ) : (
            <p className="py-24 text-center text-4xl text-muted-foreground">
                No more groups today
            </p>
        );
    } else if (slide.type === "results") {
        content = (
            <TvResultsSlide
                // A fresh slide per round: it starts on its first page
                key={slide.roundId}
                wcif={competition.wcif}
                roundId={slide.roundId}
                results={results ?? null}
                recordFor={recordFor}
                topOnly={topOnly}
                pageMs={slideMs ?? undefined}
                entered={entered}
            />
        );
    }

    const slideRoundId = slide && "roundId" in slide ? slide.roundId : null;
    const eventId = slideRoundId ? slideRoundId.split("-r")[0] : "";
    // Slides have a title; a message, the clock or the next group's call
    // fills the stage alone
    let title: string | null = null;
    if (program.kind === "message" || !slide || isLiveSlide) title = null;
    else if (slideRoundId) {
        title = `${getEventName(eventId)} · Round ${slideRoundId.split("-r")[1]}`;
    } else if (slide.type === "nowNext" || slide.type === "volunteers") {
        title = SLIDE_LABELS[slide.type];
    } else if (slide.type === "schedule") {
        title = "Today";
    }
    const showsClock = program.kind === "message";

    return (
        <div
            ref={frameRef}
            className={cn(
                "flex items-center justify-center overflow-hidden bg-background text-foreground",
                preview ? "aspect-video w-full" : "h-dvh",
                !preview && !showControls && "cursor-none"
            )}
        >
            {/* Fixed rather than per slide, so the tab doesn't flicker
                every rotation; nobody touches the machine driving the
                screen, so it's kept awake */}
            {!preview && (
                <TvPageEffects
                    title={liveOnly ? "Live solving" : "TV"}
                    name={competition.name}
                />
            )}
            {/* One 1280×720 stage scaled to the screen: nothing scrolls */}
            <div
                style={{ zoom }}
                className={cn(
                    "relative flex h-[720px] w-[1280px] shrink-0 flex-col overflow-hidden",
                    isLiveSlide ? "p-5" : "gap-6 px-10 py-8"
                )}
            >
                {(title || showsClock) && (
                    <header className="flex items-center gap-6">
                        <h1 className="flex min-w-0 flex-1 items-center gap-3 text-4xl font-bold tracking-[-0.02em]">
                            {eventId && (
                                <span
                                    aria-hidden
                                    className={cn(
                                        "cubing-icon",
                                        getEventIconClass(eventId)
                                    )}
                                />
                            )}
                            <span className="truncate">{title}</span>
                        </h1>
                        {!isLive && reconnecting}
                        {title && (
                            <div
                                className="flex items-center gap-1.5"
                                aria-hidden
                            >
                                {slides.length > 1 &&
                                    slides.map((_, index) => (
                                        <span
                                            key={index}
                                            className={cn(
                                                "size-2.5 rounded-full",
                                                index === currentIndex
                                                    ? "bg-primary-text"
                                                    : "bg-border-strong"
                                            )}
                                        />
                                    ))}
                            </div>
                        )}
                        <span className="text-3xl font-bold tabular-nums">
                            {formatClockTime(now)}
                        </span>
                    </header>
                )}

                {content}

                {announcement && (
                    <AnnouncementCard announcement={announcement} now={now} />
                )}
                {identify && (
                    <div
                        role="alert"
                        className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-4 bg-primary text-primary-foreground"
                    >
                        <p className="text-3xl font-semibold opacity-80">
                            This screen is
                        </p>
                        <p className="px-10 text-center text-8xl font-bold tracking-[-0.02em] text-balance">
                            {identify}
                        </p>
                    </div>
                )}
                {/* Which page of the stations is up, in the stage's
                    bottom padding */}
                {slide?.type === "live" && livePages > 1 && (
                    <div
                        role="img"
                        aria-label={`Stations, page ${slide.page + 1} of ${livePages}`}
                        className="absolute inset-x-0 bottom-1.5 flex justify-center gap-1.5"
                    >
                        {Array.from({ length: livePages }, (_, page) => (
                            <span
                                key={page}
                                className={cn(
                                    "size-2 rounded-full",
                                    page === slide.page
                                        ? "bg-primary-text"
                                        : "bg-border-strong"
                                )}
                            />
                        ))}
                    </div>
                )}
            </div>

            {/* Without the header, the warning floats; the fullscreen
                button has the other corner */}
            {!preview && !title && !showsClock && !isLive && (
                <div className="fixed bottom-6 left-6">{reconnecting}</div>
            )}
            {!preview && soundBlocked && (
                <span
                    role="status"
                    className="fixed top-6 left-6 flex items-center gap-2 rounded-full bg-warning-soft px-4 py-2 text-lg font-semibold text-warning"
                >
                    <Volume2 className="size-5" aria-hidden />
                    Click once to allow sound
                </span>
            )}
            {showControls && !document.fullscreenElement && (
                <Button
                    variant="outline"
                    className="fixed bottom-6 right-6"
                    onClick={() => document.documentElement.requestFullscreen()}
                >
                    <Maximize />
                    Fullscreen
                </Button>
            )}
        </div>
    );
};

export default ScreenStage;
