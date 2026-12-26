import { ArrowDown, ArrowUp } from "lucide-react";
import { ReactNode, useMemo, useState } from "react";

import EmptyState from "@/Components/shared/EmptyState";
import SearchInput from "@/Components/shared/SearchInput";
import SectionLoading from "@/Components/shared/SectionLoading";
import SegmentedControl from "@/Components/shared/SegmentedControl";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/Components/ui/table";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { activityCodeToName } from "@/lib/activities";
import { attendanceStatisticsQuery } from "@/lib/attendance";
import {
    AttendanceHelper,
    AttendanceSummary,
    CoveredShare,
    DayAttendance,
    PersonAttendance,
    RoundAttendance,
    StaffActivityStatus,
    StaffingRole,
    WorkMismatch,
} from "@/lib/interfaces";
import { LIVE_MAX_AGE } from "@/lib/queryCache";
import { formatCompetitionDay } from "@/lib/schedule";
import { cn } from "@/lib/utils";

import AttendanceTabs from "../Components/AttendanceTabs";

const ROLE_LABELS: Record<StaffingRole, string> = {
    JUDGE: "Judge",
    SCRAMBLER: "Scrambler",
    RUNNER: "Runner",
    DELEGATE: "Delegate",
    STAFF_OTHER: "Other staff",
};

type RoleFilter = "all" | StaffingRole;

type SortKey = Exclude<keyof PersonAttendance, "personId" | "roles">;

const COLUMNS: {
    key: SortKey;
    label: string;
    numeric?: boolean;
    /** Minutes; shown only when anyone in the view has some */
    minutes?: boolean;
}[] = [
    { key: "personName", label: "Name" },
    { key: "attendancePct", label: "Attendance", numeric: true },
    { key: "assigned", label: "Assigned", numeric: true },
    { key: "present", label: "Present", numeric: true },
    { key: "late", label: "Late", numeric: true },
    { key: "absent", label: "Absent", numeric: true },
    { key: "replaced", label: "Replaced", numeric: true },
    { key: "leftEarly", label: "Left early", numeric: true },
    { key: "noShow", label: "No-show", numeric: true },
    { key: "extraHelp", label: "Extra help", numeric: true },
    { key: "judgingMinutes", label: "Judging", numeric: true, minutes: true },
    {
        key: "scramblingMinutes",
        label: "Scrambling",
        numeric: true,
        minutes: true,
    },
];

/** primary from 90%, warning from 70%, below that destructive */
const attendanceTone = (percentage: number) =>
    percentage >= 90
        ? "bg-primary-text"
        : percentage >= 70
          ? "bg-warning"
          : "bg-destructive";

const formatPct = (percentage: number | null) =>
    percentage === null ? "—" : `${Math.round(percentage)}%`;

/** Thin bar against a same-track background; the figure beside it carries the value */
const Meter = ({
    percentage,
    className,
}: {
    percentage: number | null;
    className?: string;
}) => (
    <span
        aria-hidden
        className={cn(
            "block h-1.5 overflow-hidden rounded-full bg-track",
            className
        )}
    >
        {percentage !== null && (
            <span
                className={cn(
                    "block h-full rounded-full",
                    attendanceTone(percentage)
                )}
                style={{ width: `${Math.min(100, percentage)}%` }}
            />
        )}
    </span>
);

const StatTile = ({
    label,
    value,
    detail,
    children,
}: {
    label: string;
    value: ReactNode;
    detail?: ReactNode;
    children?: ReactNode;
}) => (
    <div className="flex flex-col gap-1 rounded-mobile-card border bg-card p-3.5 md:rounded-2xl md:p-4">
        <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
        <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
        {detail && <dd className="text-xs text-muted-foreground">{detail}</dd>}
        {children}
    </div>
);

const SummaryTiles = ({ summary }: { summary: AttendanceSummary }) => (
    <dl
        aria-label="Summary"
        className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6"
    >
        <StatTile
            label="Attendance"
            value={formatPct(summary.attendancePct)}
            detail={`${summary.covered} of ${summary.expected} assignments covered`}
        >
            <Meter percentage={summary.attendancePct} className="mt-1" />
        </StatTile>
        <StatTile
            label="Late"
            value={summary.late}
            detail="Counted as attended"
        />
        <StatTile
            label="Absent"
            value={summary.absent}
            detail={`${summary.noShows} not coming for the day`}
        />
        <StatTile
            label="Replaced"
            value={summary.replaced}
            detail="Came, someone else did it"
        />
        <StatTile
            label="Left early"
            value={summary.leftEarly}
            detail="Before the group ended"
        />
        <StatTile
            label="Extra help"
            value={summary.extraHelp}
            detail="Helped without an assignment"
        />
    </dl>
);

const Card = ({
    id,
    title,
    description,
    children,
}: {
    id: string;
    title: string;
    description?: string;
    children: ReactNode;
}) => (
    <section
        aria-labelledby={id}
        className="flex flex-col gap-3 rounded-mobile-card border bg-card p-4 md:rounded-2xl md:p-5"
    >
        <div className="flex flex-col gap-0.5">
            <h2 id={id} className="text-sm font-semibold">
                {title}
            </h2>
            {description && (
                <p className="text-xs text-muted-foreground">{description}</p>
            )}
        </div>
        {children}
    </section>
);

/** One label, a meter and the figures: a round or a day */
const ShareRow = ({
    label,
    share,
    note,
}: {
    label: string;
    share: CoveredShare;
    note?: string;
}) => (
    <li
        aria-label={`${label}: ${formatPct(share.attendancePct)}, ${share.covered} of ${share.expected} covered${note ? `. ${note}` : ""}`}
        className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 text-sm sm:grid-cols-[10rem_1fr_7rem]"
    >
        <span className="truncate font-medium">{label}</span>
        <Meter
            percentage={share.attendancePct}
            className="col-span-2 row-start-2 sm:col-span-1 sm:col-start-2 sm:row-start-1"
        />
        <span className="text-right tabular-nums text-muted-foreground">
            <b className="font-semibold text-foreground">
                {formatPct(share.attendancePct)}
            </b>{" "}
            {share.covered}/{share.expected}
        </span>
        {note && (
            <span className="col-span-2 text-xs text-muted-foreground sm:col-span-2 sm:col-start-2">
                {note}
            </span>
        )}
    </li>
);

const RoundBreakdown = ({ rounds }: { rounds: RoundAttendance[] }) => (
    <Card id="attendance-by-round" title="By round">
        <ol className="flex flex-col gap-3 sm:gap-2">
            {rounds.map((round) => (
                <ShareRow
                    key={round.roundId}
                    label={round.roundName}
                    share={round}
                />
            ))}
        </ol>
    </Card>
);

const DayBreakdown = ({ days }: { days: DayAttendance[] }) => (
    <Card
        id="attendance-by-day"
        title="By day"
        description="The first group of the day is each room's first staffed group."
    >
        <ol className="flex flex-col gap-3">
            {days.map((day) => (
                <ShareRow
                    key={day.date}
                    label={formatCompetitionDay(day.date)}
                    share={day}
                    note={`First group of the day: ${formatPct(day.firstGroups.attendancePct)} (${day.firstGroups.covered}/${day.firstGroups.expected})`}
                />
            ))}
        </ol>
    </Card>
);

const ShowAllButton = ({
    showAll,
    total,
    onToggle,
}: {
    showAll: boolean;
    total: number;
    onToggle: () => void;
}) => (
    <button
        type="button"
        onClick={onToggle}
        className="min-h-11 self-start text-sm font-medium text-muted-foreground hover:text-foreground md:min-h-0"
    >
        {showAll ? "Show fewer" : `Show all ${total}`}
    </button>
);

const HELPERS_SHOWN = 5;

const people = (count: number) =>
    `${count} ${count === 1 ? "person" : "people"}`;

/** "Cy: stepped in 3 times for 2 people, 2 extra help" */
const describeHelper = (helper: AttendanceHelper) => {
    const times = helper.steppedIn === 1 ? "once" : `${helper.steppedIn} times`;
    const steppedIn =
        helper.steppedIn > 0
            ? `stepped in ${times} for ${people(helper.steppedInFor)}, `
            : "";
    return `${helper.personName}: ${steppedIn}${helper.extraHelp} extra help`;
};

const Helpers = ({ helpers }: { helpers: AttendanceHelper[] }) => {
    const [showAll, setShowAll] = useState(false);
    const shown = showAll ? helpers : helpers.slice(0, HELPERS_SHOWN);
    return (
        <Card
            id="attendance-helpers"
            title="Helping out"
            description="Stepped in for someone assigned, or helped without an assignment. Stepping in usually counts as extra help too."
        >
            <ol className="flex flex-col divide-y text-sm">
                <li
                    aria-hidden
                    className="grid grid-cols-[1fr_5rem_5rem] gap-3 pb-1.5 text-xs text-muted-foreground"
                >
                    <span>Name</span>
                    <span className="text-right">Stepped in</span>
                    <span className="text-right">Extra help</span>
                </li>
                {shown.map((helper) => (
                    <li
                        key={helper.personId}
                        aria-label={describeHelper(helper)}
                        className="grid grid-cols-[1fr_5rem_5rem] items-center gap-3 py-1.5"
                    >
                        <span className="min-w-0">
                            <span className="block truncate font-medium">
                                {helper.personName}
                            </span>
                            {helper.steppedInFor > 0 && (
                                <span className="block text-xs text-muted-foreground">
                                    For {people(helper.steppedInFor)}
                                </span>
                            )}
                        </span>
                        <span
                            className={cn(
                                "text-right font-semibold tabular-nums",
                                helper.steppedIn === 0 && "text-faint"
                            )}
                        >
                            {helper.steppedIn}
                        </span>
                        <span
                            className={cn(
                                "text-right tabular-nums",
                                helper.extraHelp === 0 && "text-faint"
                            )}
                        >
                            {helper.extraHelp}
                        </span>
                    </li>
                ))}
            </ol>
            {helpers.length > HELPERS_SHOWN && (
                <ShowAllButton
                    showAll={showAll}
                    total={helpers.length}
                    onToggle={() => setShowAll((current) => !current)}
                />
            )}
        </Card>
    );
};

const ROLE_VERBS = {
    JUDGE: { past: "judged", noun: "judge" },
    SCRAMBLER: { past: "scrambled", noun: "scrambler" },
};

const attemptsOver = (mismatch: WorkMismatch) =>
    `${mismatch.entries} ${mismatch.entries === 1 ? "attempt" : "attempts"}${mismatch.minutes > 0 ? ` over ${mismatch.minutes} min` : ""}`;

/** "Marked absent, but judged 4 attempts over 12 min" */
const describeMismatch = (mismatch: WorkMismatch) => {
    const verb = ROLE_VERBS[mismatch.role];
    switch (mismatch.kind) {
        case "absentButWorked":
            return `Marked ${mismatch.status === StaffActivityStatus.REPLACED ? "replaced" : "absent"}, but ${verb.past} ${attemptsOver(mismatch)}`;
        case "presentWithoutEntries":
            return `Marked present as ${verb.noun}, but ${verb.past} no attempts`;
        case "notOnList":
            return `${verb.past[0].toUpperCase()}${verb.past.slice(1)} ${attemptsOver(mismatch)}, but isn't on the attendance list`;
    }
};

const MISMATCHES_SHOWN = 5;

const Mismatches = ({ mismatches }: { mismatches: WorkMismatch[] }) => {
    const [showAll, setShowAll] = useState(false);
    const shown = showAll ? mismatches : mismatches.slice(0, MISMATCHES_SHOWN);
    return (
        <Card
            id="attendance-vs-attempts"
            title="Attendance vs attempts"
            description="Where attendance doesn't match who judged or scrambled. Judges are marked present when they judge on a station, so most of these are statuses changed by hand, or scramblers nobody marked."
        >
            <ul className="flex flex-col divide-y text-sm">
                {shown.map((mismatch) => {
                    const group = activityCodeToName(
                        mismatch.groupId,
                        true,
                        true,
                        true
                    );
                    const text = describeMismatch(mismatch);
                    return (
                        <li
                            key={`${mismatch.kind}|${mismatch.personId}|${mismatch.groupId}|${mismatch.role}`}
                            aria-label={`${mismatch.personName}, ${group}: ${text}`}
                            className="flex flex-col gap-0.5 py-1.5"
                        >
                            <span>
                                <span className="font-medium">
                                    {mismatch.personName}
                                </span>{" "}
                                <span className="text-muted-foreground">
                                    · {group}
                                </span>
                            </span>
                            <span className="text-xs text-muted-foreground">
                                {text}
                            </span>
                        </li>
                    );
                })}
            </ul>
            {mismatches.length > MISMATCHES_SHOWN && (
                <ShowAllButton
                    showAll={showAll}
                    total={mismatches.length}
                    onToggle={() => setShowAll((current) => !current)}
                />
            )}
        </Card>
    );
};

const comparePersons = (
    a: PersonAttendance,
    b: PersonAttendance,
    key: SortKey
) =>
    key === "personName"
        ? a.personName.localeCompare(b.personName)
        : (a[key] ?? 0) - (b[key] ?? 0);

const AttendanceStatistics = () => {
    const { data: statistics } = useLiveQuery(attendanceStatisticsQuery, {
        maxAge: LIVE_MAX_AGE,
    });
    const [search, setSearch] = useState("");
    const [role, setRole] = useState<RoleFilter>("all");
    const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({
        key: "attendancePct",
        descending: false,
    });

    const roles = (Object.keys(ROLE_LABELS) as StaffingRole[]).filter(
        (key) => statistics?.byRole[key]
    );
    // A role that no longer has anyone falls back to everyone
    const view =
        role !== "all" && statistics?.byRole[role]
            ? statistics.byRole[role]
            : statistics;

    const rows = useMemo(() => {
        const query = search.trim().toLowerCase();
        const filtered = (view?.persons ?? []).filter((row) =>
            row.personName.toLowerCase().includes(query)
        );
        const sorted = [...filtered].sort((a, b) =>
            comparePersons(a, b, sort.key)
        );
        if (sort.descending) sorted.reverse();
        // No percentage (extra help only) is no rank: last either way
        return sort.key === "attendancePct"
            ? [
                  ...sorted.filter((row) => row.attendancePct !== null),
                  ...sorted.filter((row) => row.attendancePct === null),
              ]
            : sorted;
    }, [view, search, sort]);

    // The tabs stay put while the statistics load
    if (!statistics || !view)
        return (
            <div className="flex flex-col gap-4">
                <AttendanceTabs value="statistics" />
                <SectionLoading label="Loading attendance statistics" />
            </div>
        );

    const toggleSort = (key: SortKey) =>
        setSort((current) => ({
            key,
            descending: current.key === key ? !current.descending : false,
        }));

    const columns = COLUMNS.filter(
        (column) =>
            !column.minutes ||
            view.persons.some((person) => (person[column.key] as number) > 0)
    );
    const lastColumn = columns[columns.length - 1].key;

    if (statistics.persons.length === 0)
        return (
            <div className="flex flex-col gap-4">
                <AttendanceTabs value="statistics" />
                <EmptyState>
                    No staffing in groups that have started yet.
                </EmptyState>
            </div>
        );

    return (
        <div className="flex flex-col gap-4">
            <AttendanceTabs value="statistics" />
            {roles.length > 1 && (
                <SegmentedControl
                    label="Role"
                    value={role}
                    onValueChange={setRole}
                    options={[
                        { value: "all" as RoleFilter, label: "All roles" },
                        ...roles.map((key) => ({
                            value: key as RoleFilter,
                            label: ROLE_LABELS[key],
                        })),
                    ]}
                />
            )}
            <SummaryTiles summary={view.summary} />
            {(view.days.length > 0 || view.helpers.length > 0) && (
                <div className="grid items-start gap-4 lg:grid-cols-2">
                    {view.days.length > 0 && <DayBreakdown days={view.days} />}
                    {view.helpers.length > 0 && (
                        <Helpers helpers={view.helpers} />
                    )}
                </div>
            )}
            {view.mismatches.length > 0 && (
                <Mismatches mismatches={view.mismatches} />
            )}
            {view.rounds.length > 0 && <RoundBreakdown rounds={view.rounds} />}

            <SearchInput
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                label="Search staff"
            />
            {rows.length === 0 ? (
                <EmptyState>Nobody matches this search.</EmptyState>
            ) : (
                <div className="overflow-x-auto rounded-mobile-card border bg-card md:rounded-2xl">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                {columns.map((column) => (
                                    <TableHead
                                        key={column.key}
                                        aria-sort={
                                            sort.key === column.key
                                                ? sort.descending
                                                    ? "descending"
                                                    : "ascending"
                                                : undefined
                                        }
                                        className={cn(
                                            "whitespace-nowrap",
                                            column.key === "personName" &&
                                                "pl-4 md:pl-5",
                                            column.numeric && "text-right",
                                            column.key === lastColumn && "pr-4"
                                        )}
                                    >
                                        <button
                                            type="button"
                                            onClick={() =>
                                                toggleSort(column.key)
                                            }
                                            className="inline-flex min-h-11 items-center gap-1 hover:text-foreground md:min-h-0"
                                        >
                                            {column.label}
                                            {sort.key === column.key &&
                                                (sort.descending ? (
                                                    <ArrowDown className="size-3.5" />
                                                ) : (
                                                    <ArrowUp className="size-3.5" />
                                                ))}
                                        </button>
                                    </TableHead>
                                ))}
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {rows.map((row) => (
                                <TableRow key={row.personId}>
                                    <TableCell className="pl-4 md:pl-5">
                                        <span className="block font-medium">
                                            {row.personName}
                                        </span>
                                        <span className="block text-xs text-muted-foreground">
                                            {row.roles
                                                .map((key) => ROLE_LABELS[key])
                                                .join(", ")}
                                        </span>
                                    </TableCell>
                                    <TableCell className="text-right">
                                        <span className="inline-flex items-center gap-2.5">
                                            <Meter
                                                percentage={row.attendancePct}
                                                className="hidden w-20 sm:block"
                                            />
                                            <b className="w-11 font-semibold tabular-nums">
                                                {formatPct(row.attendancePct)}
                                            </b>
                                        </span>
                                    </TableCell>
                                    {columns.slice(2).map((column) => (
                                        <TableCell
                                            key={column.key}
                                            className={cn(
                                                "whitespace-nowrap text-right tabular-nums",
                                                column.key === lastColumn &&
                                                    "pr-4",
                                                row[column.key] === 0 &&
                                                    "text-faint"
                                            )}
                                        >
                                            {row[column.key]}
                                            {column.minutes && " min"}
                                        </TableCell>
                                    ))}
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>
            )}
        </div>
    );
};

export default AttendanceStatistics;
