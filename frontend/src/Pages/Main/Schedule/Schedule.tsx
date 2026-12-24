import { useAtomValue } from "jotai";
import { CalendarDays } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Competition as WCIF } from "wcif-helpers";

import EmptyState from "@/Components/shared/EmptyState";
import InlineError from "@/Components/shared/InlineError";
import SectionLoading from "@/Components/shared/SectionLoading";
import SegmentedControl from "@/Components/shared/SegmentedControl";
import { StatusBadge } from "@/Components/shared/StatusBadge";
import { Button } from "@/Components/ui/button";
import { useAttendanceScope } from "@/hooks/useAttendanceScope";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { getActivityName } from "@/lib/activities";
import { competitionAtom } from "@/lib/atoms";
import { roomActivitiesQuery } from "@/lib/competition";
import { getEventIconClass } from "@/lib/events";
import { Activity } from "@/lib/interfaces";
import {
    isDelegate,
    isStageLeaderOrOrganizerOrDelegate,
} from "@/lib/permissions";
import {
    competitionDayToQueryDate,
    formatCompetitionDay,
    formatRealTime,
    formatTimeRange,
    getCompetitionDays,
    getDefaultCompetitionDay,
    getScheduleRooms,
    getScheduleRoundDetails,
    ScheduleRoom,
} from "@/lib/schedule";
import { cn } from "@/lib/utils";

// Literal class strings, so Tailwind sees both; the second adds the links column.
// Every flexible column has a fixed minimum, so rows sized with min-w-min all get
// the same tracks whatever their content, and the columns line up across rows.
// With the links they need 928px, so the table fits a 1280px wide laptop.
const ROW_GRID =
    "grid grid-cols-[108px_minmax(18rem,1.6fr)_minmax(110px,1fr)_minmax(150px,1.2fr)] gap-4 px-5";
const ROW_GRID_WITH_LINKS =
    "grid grid-cols-[108px_minmax(18rem,1.6fr)_minmax(110px,1fr)_minmax(150px,1.2fr)_168px] gap-4 px-5";

interface Loaded {
    /** Room and day the activities belong to */
    key: string;
    activities?: Activity[];
    error?: string;
}

/** The number stays on the same line as the word */
const groupsText = (groups: number) =>
    `${groups}\u00a0${groups === 1 ? "group" : "groups"}`;

/** A round still running reads "Started 10:05", which needs no label */
const realTimeText = (real: string) =>
    real.startsWith("Started") ? real : `Real ${real}`;

const NowBadge = () => (
    <StatusBadge tone="primary" withDot>
        Now
    </StatusBadge>
);

interface TwoLinesProps {
    first?: string | null;
    second?: string | null | false;
}

const TwoLines = ({ first, second }: TwoLinesProps) => (
    <span className="flex flex-col text-muted-foreground">
        {first && <span>{first}</span>}
        {second && <span className="text-xs">{second}</span>}
    </span>
);

const isOngoing = (activity: Activity, now: Date) =>
    new Date(activity.startTime) <= now && now < new Date(activity.endTime);

/** A long name wraps onto more lines rather than being cut off */
const ActivityName = ({ activity }: { activity: Activity }) => {
    const isOther = activity.activityCode.startsWith("other");
    return (
        <span className="flex min-w-0 items-center gap-2 font-semibold">
            {!isOther && (
                <span
                    aria-hidden
                    className={cn(
                        "cubing-icon text-[17px]",
                        getEventIconClass(activity.activityCode.split("-")[0])
                    )}
                />
            )}
            <span>{getActivityName(activity).replace(", ", " · ")}</span>
        </span>
    );
};

interface ActivityLinksProps {
    activity: Activity;
    showResults: boolean;
    showAttendance: boolean;
    /** Whether the user takes attendance for a group */
    hasGroup: (groupId: string) => boolean;
}

const ActivityLinks = ({
    activity,
    showResults,
    showAttendance,
    hasGroup,
}: ActivityLinksProps) => {
    // This room's first group of the round that the user takes attendance for
    const firstGroup = activity.childActivities
        .map((group) => group.activityCode)
        .find(hasGroup);
    return (
        <span className="flex gap-1">
            {showResults && (
                <Button asChild variant="ghost" size="sm">
                    <Link to={`/results/round/${activity.activityCode}`}>
                        Results
                    </Link>
                </Button>
            )}
            {showAttendance && firstGroup && (
                <Button asChild variant="ghost" size="sm">
                    <Link to={`/attendance/${firstGroup}`}>Attendance</Link>
                </Button>
            )}
        </span>
    );
};

const Schedule = () => {
    const competition = useAtomValue(competitionAtom);
    const wcif = competition?.wcif as WCIF | undefined;

    const rooms = useMemo(() => (wcif ? getScheduleRooms(wcif) : []), [wcif]);
    const days = useMemo(
        () =>
            wcif
                ? getCompetitionDays(
                      wcif.schedule.startDate,
                      wcif.schedule.numberOfDays
                  )
                : [],
        [wcif]
    );

    const [chosenRoomKey, setChosenRoomKey] = useState<string>();
    const [chosenDay, setChosenDay] = useState<string>();
    const room: ScheduleRoom | undefined =
        rooms.find((r) => r.key === chosenRoomKey) ?? rooms[0];
    const day =
        chosenDay && days.includes(chosenDay)
            ? chosenDay
            : getDefaultCompetitionDay(days);

    const requestKey = room && day ? `${room.key}|${day}` : undefined;
    const activitiesQuery =
        room && day
            ? roomActivitiesQuery(
                  room.venueId,
                  room.roomId,
                  competitionDayToQueryDate(day)
              )
            : null;
    const activitiesResult = useLiveQuery(
        activitiesQuery ?? { key: "", fetch: () => Promise.resolve([]) },
        { enabled: !!activitiesQuery }
    );
    const loaded: Loaded | undefined = !requestKey
        ? undefined
        : activitiesResult.data
          ? { key: requestKey, activities: activitiesResult.data }
          : activitiesResult.error
            ? { key: requestKey, error: activitiesResult.error.message }
            : undefined;

    // A stage lead opens attendance for their rooms' groups only (SPEC-016)
    const attendanceScope = useAttendanceScope();

    if (!competition || !wcif)
        return <SectionLoading label="Loading schedule" />;

    const showResults = competition.useFkmTimeDevices && isDelegate();
    const showAttendance = isStageLeaderOrOrganizerOrDelegate();
    const showLinks = showResults || showAttendance;
    const rowGrid = showLinks ? ROW_GRID_WITH_LINKS : ROW_GRID;
    const current = loaded?.key === requestKey ? loaded : undefined;
    const now = new Date();

    const renderActivities = () => {
        if (!requestKey)
            return (
                <EmptyState icon={<CalendarDays />}>
                    The competition has no schedule yet
                </EmptyState>
            );
        if (!current) return <SectionLoading label="Loading schedule" />;
        if (current.error) return <InlineError>{current.error}</InlineError>;
        const activities = current.activities ?? [];
        if (!activities.length)
            return (
                <EmptyState icon={<CalendarDays />}>
                    Nothing scheduled in this room on this day
                </EmptyState>
            );

        const rows = activities.map((activity) => ({
            activity,
            details: getScheduleRoundDetails(activity.activityCode, wcif),
            scheduled: formatTimeRange(
                activity.startTime,
                activity.endTime,
                room?.timezone
            ),
            real: formatRealTime(
                activity.realStartTime,
                activity.realEndTime,
                room?.timezone
            ),
            ongoing: isOngoing(activity, now),
            groups: activity.childActivities.length,
        }));

        return (
            <>
                <ul className="overflow-hidden rounded-mobile-card border bg-card md:hidden">
                    {rows.map(
                        ({
                            activity,
                            details,
                            scheduled,
                            real,
                            ongoing,
                            groups,
                        }) => (
                            <li
                                key={activity.id}
                                className="flex flex-col gap-1.5 border-b px-3.5 py-3 last:border-b-0"
                            >
                                <div className="flex items-center gap-2 text-[15px]">
                                    <span className="min-w-0 flex-1">
                                        <ActivityName activity={activity} />
                                    </span>
                                    {ongoing && <NowBadge />}
                                </div>
                                <span className="text-sm">
                                    {scheduled}
                                    {real && (
                                        <span className="text-muted-foreground">
                                            {" "}
                                            · {realTimeText(real)}
                                        </span>
                                    )}
                                </span>
                                {details && (
                                    <span className="text-xs text-muted-foreground">
                                        {[
                                            details.format,
                                            details.timeLimit &&
                                                `Time limit ${details.timeLimit}`,
                                            details.cutoff &&
                                                `Cutoff ${details.cutoff}`,
                                            details.proceeds &&
                                                `Proceed ${details.proceeds}`,
                                            groups > 0 && groupsText(groups),
                                        ]
                                            .filter(Boolean)
                                            .join(" · ")}
                                    </span>
                                )}
                                {details && showLinks && (
                                    <div className="-ml-3">
                                        <ActivityLinks
                                            activity={activity}
                                            showResults={showResults}
                                            showAttendance={showAttendance}
                                            hasGroup={attendanceScope.hasGroup}
                                        />
                                    </div>
                                )}
                            </li>
                        )
                    )}
                </ul>
                <div className="hidden overflow-x-auto rounded-2xl border bg-card md:block">
                    <div
                        className={cn(
                            rowGrid,
                            "min-w-min py-2.5 text-xs font-semibold text-muted-foreground"
                        )}
                    >
                        <span>Time</span>
                        <span>Activity</span>
                        <span>Format</span>
                        <span>Limits</span>
                        {showLinks && <span />}
                    </div>
                    {rows.map(
                        ({
                            activity,
                            details,
                            scheduled,
                            real,
                            ongoing,
                            groups,
                        }) => (
                            <div
                                key={activity.id}
                                className={cn(
                                    rowGrid,
                                    "min-h-11 min-w-min items-center border-t py-2 text-sm",
                                    ongoing && "bg-primary-soft"
                                )}
                            >
                                <span className="flex flex-col tabular-nums">
                                    <span className="font-semibold">
                                        {scheduled}
                                    </span>
                                    {real && (
                                        <span
                                            title="From the first to the last device attempt of the round"
                                            className="text-xs text-muted-foreground"
                                        >
                                            {realTimeText(real)}
                                        </span>
                                    )}
                                </span>
                                <span className="flex flex-col">
                                    <span className="flex items-center gap-2">
                                        <ActivityName activity={activity} />
                                        {ongoing && <NowBadge />}
                                    </span>
                                    {groups > 0 && (
                                        <span className="text-xs text-muted-foreground">
                                            {groupsText(groups)}
                                        </span>
                                    )}
                                </span>
                                <TwoLines
                                    first={details?.format}
                                    second={
                                        details?.proceeds &&
                                        `Proceed ${details.proceeds}`
                                    }
                                />
                                <TwoLines
                                    first={details?.timeLimit}
                                    second={
                                        details?.cutoff &&
                                        `Cutoff ${details.cutoff}`
                                    }
                                />
                                {showLinks && (
                                    <span className="flex justify-end">
                                        {details && (
                                            <ActivityLinks
                                                activity={activity}
                                                showResults={showResults}
                                                showAttendance={showAttendance}
                                                hasGroup={
                                                    attendanceScope.hasGroup
                                                }
                                            />
                                        )}
                                    </span>
                                )}
                            </div>
                        )
                    )}
                </div>
            </>
        );
    };

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center md:gap-3">
                {days.length > 1 && day && (
                    <SegmentedControl
                        label="Day"
                        value={day}
                        onValueChange={setChosenDay}
                        options={days.map((d) => ({
                            value: d,
                            label: formatCompetitionDay(d),
                        }))}
                    />
                )}
                {rooms.length > 1 && room && (
                    <SegmentedControl
                        label="Room"
                        value={room.key}
                        onValueChange={setChosenRoomKey}
                        options={rooms.map((r) => ({
                            value: r.key,
                            label: r.label,
                        }))}
                    />
                )}
            </div>
            {renderActivities()}
        </div>
    );
};

export default Schedule;
