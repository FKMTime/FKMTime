import { useAtomValue } from "jotai";
import {
    ArrowLeftRight,
    CalendarCheck,
    CalendarX,
    Check,
    CheckCheck,
    ClockAlert,
    DoorOpen,
    LucideIcon,
    MessageSquareText,
    Replace,
    ShieldAlert,
    UserMinus,
    UserPlus,
    UserSearch,
    X,
} from "lucide-react";
import { ReactNode, useState } from "react";
import { Competition as WCIF } from "wcif-helpers";

import QuitCompetitorsModal from "@/Components/IntegratedLive/QuitCompetitorsModal";
import RowActions, { RowAction } from "@/Components/shared/RowActions";
import { StatusBadge } from "@/Components/shared/StatusBadge";
import { Button } from "@/Components/ui/button";
import { competitionAtom } from "@/lib/atoms";
import { firstNeedingCover, GroupPhase } from "@/lib/attendance";
import { StaffActivity, StaffActivityStatus } from "@/lib/interfaces";
import { isDelegate, isOrganizerOrDelegate } from "@/lib/permissions";
import { getRankingFromPreviousRound } from "@/lib/results";
import { cn } from "@/lib/utils";
import IssueWarningModal from "@/Pages/Main/Persons/Components/IssueWarningModal";

import ChangeCompetingGroupModal from "./AbsentCompetitors/ChangeCompetingGroupModal";
import AddNotAssignedPersonModal from "./AddNotAssignedPersonModal";
import DetailsModal from "./DetailsModal";
import FindReplacementModal from "./FindReplacementModal";
import ReplacedModal from "./ReplacedModal";

export interface AttendanceHandlers {
    onMarkPresent: (id: string) => void;
    onMarkAbsent: (id: string) => void;
    onMarkAllPresent: (ids: string[]) => void;
    onMarkLate: (id: string) => void;
    onMarkReplaced: (
        id: string,
        wasPresent: boolean,
        replacedById?: string
    ) => void;
    onSetLeftEarly: (id: string, leftEarly: boolean) => void;
    /**
     * Not coming, or coming after all: staff for the rest of the day, a
     * competitor to this group
     */
    onSetNoShow: (activity: StaffActivity, noShow: boolean) => void;
}

interface RoleCardProps extends AttendanceHandlers {
    role: "COMPETITOR" | "SCRAMBLER" | "RUNNER" | "JUDGE";
    title: string;
    icon: LucideIcon;
    attendance: StaffActivity[];
    groupId: string;
    /** Undefined until the rooms load; replacements wait for it */
    phase?: GroupPhase;
    /** Judges only: stations once runners are assigned for the round */
    showStations?: boolean;
    /** For competitors' rankings in the previous round */
    wcif?: WCIF;
    onChanged: () => void;
}

const PRESENT_STATUSES = [
    StaffActivityStatus.PRESENT,
    StaffActivityStatus.REPLACED,
    StaffActivityStatus.LATE,
];

type Dialog =
    | {
          type: "comment" | "warning" | "group" | "replaced" | "quit";
          activity: StaffActivity;
      }
    /** Without an activity, for whoever needs cover first */
    | { type: "find"; activity?: StaffActivity }
    | { type: "add" };

const DID_THE_JOB = [StaffActivityStatus.PRESENT, StaffActivityStatus.LATE];

/** One role in a group: who is absent, who is present, and what to do about it */
const RoleCard = ({
    role,
    title,
    icon: Icon,
    attendance,
    groupId,
    phase,
    showStations,
    wcif,
    onChanged,
    onMarkPresent,
    onMarkAbsent,
    onMarkAllPresent,
    onMarkLate,
    onMarkReplaced,
    onSetLeftEarly,
    onSetNoShow,
}: RoleCardProps) => {
    const [dialog, setDialog] = useState<Dialog | null>(null);
    const isCompetitor = role === "COMPETITOR";
    const people = attendance.filter((a) => a.role === role);
    const present = people.filter((a) => PRESENT_STATUSES.includes(a.status));
    // People still expected first, those not coming today last
    const absent = people
        .filter((a) => a.status === StaffActivityStatus.ABSENT)
        .sort((a, b) => Number(a.noShow) - Number(b.noShow));

    const roundId = groupId.split("-g")[0];
    // Anyone free can run, so there is nothing to choose by (SPEC-024)
    const replacementRole =
        role === "SCRAMBLER" || role === "JUDGE" ? role : null;
    const canFind =
        !!replacementRole && phase !== undefined && phase !== "over";
    // Fewest Moves has no scramblers (Regulation 1f)
    const isMissingAll =
        people.length === 0 &&
        !(role === "SCRAMBLER" && roundId.startsWith("333fm-"));
    const showFind =
        canFind && (isMissingAll || !!firstNeedingCover(people, phase));
    const isLaterRound = Number(roundId.split("-r")[1]) > 1;
    const competition = useAtomValue(competitionAtom);
    // Quitting the round; in a later round with the WCA's next in line (9p3)
    const canQuit =
        isCompetitor &&
        isOrganizerOrDelegate() &&
        competition?.officialResultsDestination === "WCA_INTEGRATED_LIVE" &&
        competition.integratedLiveConnection === "CONNECTED";
    const previousRanking = (activity: StaffActivity) => {
        if (!isCompetitor || !isLaterRound || !activity.person.registrantId)
            return null;
        const ranking = getRankingFromPreviousRound(
            roundId,
            activity.person.registrantId,
            wcif
        );
        return (
            ranking !== null && (
                <span
                    className="text-muted-foreground"
                    title="Place in the previous round"
                >
                    {` (${ranking})`}
                </span>
            )
        );
    };

    /** Who this person is covering for in this role */
    const coveringFor = (activity: StaffActivity) =>
        people
            .filter((other) => other.replacedById === activity.person.id)
            .map((other) => other.person.name);

    const closeDialog = () => {
        setDialog(null);
        onChanged();
    };

    const commentAndWarning = (activity: StaffActivity): RowAction[] => [
        {
            label: "Comment",
            icon: MessageSquareText,
            onSelect: () => setDialog({ type: "comment", activity }),
        },
        {
            label: "Issue warning",
            icon: ShieldAlert,
            hidden: !isDelegate(),
            onSelect: () => setDialog({ type: "warning", activity }),
        },
    ];

    // Moving a competitor rewrites the WCIF on the WCA website with the
    // user's own WCA token, which only organizers and delegates hold
    const canChangeGroup = isOrganizerOrDelegate();

    const noShowAction = (activity: StaffActivity): RowAction =>
        activity.noShow
            ? {
                  label: "Coming after all",
                  icon: CalendarCheck,
                  onSelect: () => onSetNoShow(activity, false),
              }
            : {
                  label: "Not coming",
                  icon: CalendarX,
                  onSelect: () => onSetNoShow(activity, true),
              };

    const absentActions = (activity: StaffActivity) =>
        isCompetitor ? (
            <RowActions
                subject={activity.person.name}
                primary={
                    canChangeGroup
                        ? {
                              label: "Change group",
                              icon: ArrowLeftRight,
                              onSelect: () =>
                                  setDialog({ type: "group", activity }),
                          }
                        : noShowAction(activity)
                }
                items={[
                    ...(canChangeGroup ? [noShowAction(activity)] : []),
                    {
                        label: "Quit from round",
                        icon: UserMinus,
                        hidden: !canQuit || !activity.person.registrantId,
                        onSelect: () => setDialog({ type: "quit", activity }),
                    },
                ]}
            />
        ) : (
            <RowActions
                subject={activity.person.name}
                primary={{
                    label: "Mark present",
                    icon: Check,
                    onSelect: () => onMarkPresent(activity.id),
                }}
                items={[
                    {
                        label: "Mark late",
                        icon: ClockAlert,
                        onSelect: () => onMarkLate(activity.id),
                    },
                    {
                        label: "Replaced…",
                        icon: Replace,
                        hidden: !activity.isAssigned,
                        onSelect: () =>
                            setDialog({ type: "replaced", activity }),
                    },
                    {
                        label: "Find a replacement…",
                        icon: UserSearch,
                        hidden:
                            !canFind ||
                            !activity.isAssigned ||
                            !!activity.replacedById,
                        onSelect: () => setDialog({ type: "find", activity }),
                    },
                    {
                        ...(activity.noShow
                            ? {
                                  label: "Coming after all",
                                  icon: CalendarCheck,
                              }
                            : { label: "Not coming today", icon: CalendarX }),
                        hidden: !activity.isAssigned,
                        onSelect: () => onSetNoShow(activity, !activity.noShow),
                    },
                    ...commentAndWarning(activity),
                    {
                        label: "Remove from group",
                        icon: X,
                        destructive: true,
                        hidden: activity.isAssigned,
                        onSelect: () => onMarkAbsent(activity.id),
                    },
                ]}
            />
        );

    /** What someone not on the plan is here for */
    const helpTags = (activity: StaffActivity) => {
        const covering = coveringFor(activity);
        return (
            <>
                {covering.length > 0 && (
                    <StatusBadge tone="primary">
                        Covering for {covering.join(", ")}
                    </StatusBadge>
                )}
                {!activity.isAssigned && covering.length === 0 && (
                    <StatusBadge tone="primary">Unassigned</StatusBadge>
                )}
            </>
        );
    };

    const absentTags = (activity: StaffActivity) => (
        <>
            {activity.noShow && (
                <StatusBadge tone="destructive">Not coming</StatusBadge>
            )}
            {activity.replacedBy && (
                <StatusBadge tone="neutral">
                    Covered by {activity.replacedBy.name}
                </StatusBadge>
            )}
            {!isCompetitor && helpTags(activity)}
        </>
    );

    const presentTags = (activity: StaffActivity) => (
        <>
            {activity.status === StaffActivityStatus.LATE && (
                <StatusBadge tone="warning">Late</StatusBadge>
            )}
            {activity.leftEarly && (
                <StatusBadge tone="warning">Left early</StatusBadge>
            )}
            {activity.status === StaffActivityStatus.REPLACED && (
                <StatusBadge tone="neutral">
                    {activity.replacedBy
                        ? `Replaced by ${activity.replacedBy.name}`
                        : "Replaced"}
                </StatusBadge>
            )}
            {helpTags(activity)}
        </>
    );

    const findButton = showFind && (
        <Button
            variant="outline"
            size="sm"
            className="mx-4 my-2"
            onClick={() => setDialog({ type: "find" })}
        >
            <UserSearch />
            Find replacements
        </Button>
    );

    const presentActions = (activity: StaffActivity) => (
        <RowActions
            subject={activity.person.name}
            items={[
                {
                    label: activity.leftEarly
                        ? "Didn't leave early"
                        : "Left early",
                    icon: DoorOpen,
                    hidden: !DID_THE_JOB.includes(activity.status),
                    onSelect: () =>
                        onSetLeftEarly(activity.id, !activity.leftEarly),
                },
                ...commentAndWarning(activity),
                {
                    label: "Mark absent",
                    icon: X,
                    destructive: true,
                    onSelect: () => onMarkAbsent(activity.id),
                },
            ]}
        />
    );

    return (
        <section
            aria-label={title}
            className="flex flex-col rounded-mobile-card border bg-card md:rounded-2xl"
        >
            <header className="flex items-center gap-2.5 border-b py-2.5 pl-4 pr-2">
                <Icon className="size-5 text-muted-foreground" />
                <h3 className="flex-1 font-semibold">{title}</h3>
                <span className="text-sm text-muted-foreground">
                    <b className="font-semibold text-foreground">
                        {present.length}
                    </b>
                    /{people.length}
                </span>
                {!isCompetitor && (
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Add a ${title.toLowerCase().replace(/s$/, "")} who is not assigned`}
                        onClick={() => setDialog({ type: "add" })}
                    >
                        <UserPlus />
                    </Button>
                )}
            </header>

            {people.length === 0 ? (
                <div className="flex flex-col py-1">
                    <p className="px-4 py-4 text-sm text-muted-foreground">
                        Nobody assigned
                    </p>
                    {findButton}
                </div>
            ) : (
                <div className="flex flex-col py-1">
                    {absent.length > 0 && (
                        <PeopleSection
                            title="Absent"
                            tone="destructive"
                            action={
                                !isCompetitor &&
                                absent.length > 1 && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 px-2 text-xs md:h-7"
                                        onClick={() =>
                                            onMarkAllPresent(
                                                absent.map((a) => a.id)
                                            )
                                        }
                                    >
                                        <CheckCheck />
                                        Mark all present
                                    </Button>
                                )
                            }
                        >
                            {absent.map((activity) => (
                                <li
                                    key={activity.id}
                                    className="flex min-h-11 items-center gap-2 py-1 pl-4 pr-2"
                                >
                                    {/* The tags go under a name they don't fit next to */}
                                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                                        <span className="min-w-0 flex-1 basis-32 truncate text-sm">
                                            {activity.person.name}
                                            {previousRanking(activity)}
                                        </span>
                                        {absentTags(activity)}
                                    </span>
                                    {absentActions(activity)}
                                </li>
                            ))}
                        </PeopleSection>
                    )}
                    {findButton}
                    {present.length > 0 && (
                        <PeopleSection title="Present" tone="success">
                            {present.map((activity) => (
                                <li
                                    key={activity.id}
                                    className="flex min-h-11 items-center gap-2 py-1 pl-4 pr-2"
                                >
                                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                                        <span className="min-w-0 flex-1 basis-32 truncate text-sm">
                                            {activity.person.name}
                                            {previousRanking(activity)}
                                            {showStations &&
                                                activity.device && (
                                                    <span className="text-muted-foreground">
                                                        {" "}
                                                        · Station{" "}
                                                        {activity.device.name}
                                                    </span>
                                                )}
                                        </span>
                                        {presentTags(activity)}
                                    </span>
                                    {!isCompetitor && presentActions(activity)}
                                </li>
                            ))}
                        </PeopleSection>
                    )}
                </div>
            )}

            {dialog?.type === "add" && (
                <AddNotAssignedPersonModal
                    isOpen
                    onClose={closeDialog}
                    role={role}
                    groupId={groupId}
                    groupAttendance={attendance}
                />
            )}
            {dialog?.type === "find" && replacementRole && phase && (
                <FindReplacementModal
                    groupId={groupId}
                    role={replacementRole}
                    phase={phase}
                    coverFor={
                        dialog.activity ?? firstNeedingCover(people, phase)
                    }
                    wcif={wcif}
                    onClose={closeDialog}
                    onAddUnassigned={() => setDialog({ type: "add" })}
                />
            )}
            {dialog?.type === "comment" && (
                <DetailsModal
                    isOpen
                    onClose={closeDialog}
                    staffActivity={dialog.activity}
                />
            )}
            {dialog?.type === "warning" && (
                <IssueWarningModal
                    isOpen
                    onClose={closeDialog}
                    person={dialog.activity.person}
                />
            )}
            {dialog?.type === "replaced" && (
                <ReplacedModal
                    isOpen
                    onClose={() => setDialog(null)}
                    activity={dialog.activity}
                    onConfirm={(wasPresent, replacedById) =>
                        onMarkReplaced(
                            dialog.activity.id,
                            wasPresent,
                            replacedById
                        )
                    }
                />
            )}
            {dialog?.type === "group" && (
                <ChangeCompetingGroupModal
                    isOpen
                    onClose={closeDialog}
                    activity={dialog.activity}
                />
            )}
            {dialog?.type === "quit" && (
                <QuitCompetitorsModal
                    isOpen
                    onClose={closeDialog}
                    roundId={roundId}
                    initialIds={
                        dialog.activity.person.registrantId
                            ? [dialog.activity.person.registrantId]
                            : []
                    }
                />
            )}
        </section>
    );
};

interface PeopleSectionProps {
    title: string;
    tone: "destructive" | "success";
    action?: ReactNode;
    children: ReactNode;
}

const PeopleSection = ({
    title,
    tone,
    action,
    children,
}: PeopleSectionProps) => (
    <div className="flex flex-col">
        <div className="flex items-center justify-between gap-2 pr-2">
            <p
                className={cn(
                    "px-4 pb-0.5 pt-2.5 text-2xs font-bold uppercase",
                    tone === "destructive" ? "text-destructive" : "text-success"
                )}
            >
                {title}
            </p>
            {action}
        </div>
        <ul>{children}</ul>
    </div>
);

export default RoleCard;
