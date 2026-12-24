import {
    ChevronDown,
    History,
    MessageSquarePlus,
    Pencil,
    Trash2,
} from "lucide-react";
import { Fragment, ReactNode, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { StatusBadge } from "@/Components/shared/StatusBadge";
import { Button } from "@/Components/ui/button";
import { TableCell, TableRow } from "@/Components/ui/table";
import { useConfirm } from "@/hooks/useConfirm";
import { useDelegateAccess } from "@/hooks/useDelegateAccess";
import { useToast } from "@/hooks/useToast";
import { activityCodeToName } from "@/lib/activities";
import { deleteAttempt } from "@/lib/attempt";
import {
    attemptLabel,
    AttemptRowInfo,
    attemptShortLabel,
    attemptTimeText,
    isWaitingForExtra,
} from "@/lib/attemptChains";
import { DNF_VALUE, DNS_VALUE } from "@/lib/constants";
import { Attempt, AttemptStatus, Result } from "@/lib/interfaces";
import { getPersonNameAndRegistrantId } from "@/lib/persons";
import { milisecondsToClockFormat } from "@/lib/resultFormatters";
import { invalidateRoundResults } from "@/lib/results";
import { cn } from "@/lib/utils";

import QuickPenaltyButtons from "../../Components/QuickPenaltyButtons";
import AttemptEditHistoryModal from "./AttemptEditHistoryModal";
import EditAttemptModal from "./EditAttemptModal";
import GiveExtraAttemptModal from "./GiveExtraAttemptModal";
import UseForMenu, { UseForOption } from "./UseForMenu";

/** How far a redo is indented under what it redid */
export const INDENT = 16;
/** x of the line under a row's label at this level: under its first character */
const lineX = (level: number) => 22 + level * INDENT;

const isInspectionOver = (attempt: Attempt) =>
    !!attempt.inspectionTime && attempt.inspectionTime > 15000;

/** Short badges for the table; the details give the full text */
const Flags = ({ attempt }: { attempt: Attempt }) => (
    <>
        {attempt.status === AttemptStatus.UNRESOLVED && (
            <StatusBadge tone="warning">Open incident</StatusBadge>
        )}
        {attempt.status === AttemptStatus.SCRAMBLED && (
            <StatusBadge tone="neutral">Scrambled, not solved yet</StatusBadge>
        )}
        {attempt.penalty === DNS_VALUE && (
            <StatusBadge tone="neutral">DNS</StatusBadge>
        )}
        {isInspectionOver(attempt) && (
            <StatusBadge tone="destructive">
                Inspection{" "}
                {milisecondsToClockFormat(attempt.inspectionTime ?? 0)}
            </StatusBadge>
        )}
        {attempt.fastAttemptRatio !== undefined && (
            <span title="Much faster than this competitor's usual times. Check it with the judge.">
                <StatusBadge tone="warning">Fast</StatusBadge>
            </span>
        )}
    </>
);

/** Judge, station and the rest: what used to be eight table columns */
const Details = ({ attempt }: { attempt: Attempt }) => {
    const hasTime = attempt.status !== AttemptStatus.SCRAMBLED;
    const rows: [string, ReactNode][] = [
        ["Judge", attempt.judge && getPersonNameAndRegistrantId(attempt.judge)],
        [
            "Scrambler",
            attempt.scrambler &&
                getPersonNameAndRegistrantId(attempt.scrambler),
        ],
        ["Station", attempt.device?.name],
        ["Solved at", hasTime && new Date(attempt.solvedAt).toLocaleString()],
        [
            "Stackmat",
            !!attempt.originalTime &&
                milisecondsToClockFormat(attempt.originalTime),
        ],
        [
            "Inspection",
            !!attempt.inspectionTime &&
                milisecondsToClockFormat(attempt.inspectionTime),
        ],
        ["Edited by", attempt.updatedBy?.fullName],
        ["Comment", attempt.comment],
        ["Entered", !attempt.sessionId && hasTime && "Manually"],
        [
            "Fast",
            attempt.fastAttemptRatio !== undefined &&
                `${Math.round(attempt.fastAttemptRatio * 100)}% of this competitor's usual time`,
        ],
        ...(attempt.staffingWarnings ?? []).map(
            (warning): [string, ReactNode] => [
                "Staffing",
                <Link
                    key={`${warning.role}-${warning.staffedAttemptId}`}
                    to={`/results/${warning.staffedResultId}`}
                    className="text-primary hover:underline"
                >
                    {warning.role === "JUDGE" ? "Judged" : "Scrambled"}{" "}
                    {warning.staffedPersonName}&apos;s attempt before competing
                    in {activityCodeToName(warning.groupId)}
                </Link>,
            ]
        ),
    ];
    const present = rows.filter(([, value]) => !!value);
    if (present.length === 0) return null;
    return (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px] @xl:grid-cols-[auto_1fr_auto_1fr]">
            {present.map(([name, value], i) => (
                <div key={`${name}-${i}`} className="contents">
                    <dt className="text-muted-foreground">{name}</dt>
                    <dd className="min-w-0 break-words">{value}</dd>
                </div>
            ))}
        </dl>
    );
};

interface AttemptListRowProps {
    row: AttemptRowInfo;
    result: Result;
    isOpen: boolean;
    onToggle: () => void;
    /** WCA Live's time for this attempt, when it differs */
    wcaLiveTime?: string;
    /** Makes this solve count for its attempt; left out when it can't */
    onUse?: () => void;
    /** For an extra that counts for no attempt: the attempts it can count for */
    useFor?: {
        options: UseForOption[];
        onSelect: (position: number) => void;
    };
    fetchData: () => void;
}

/**
 * One attempt or extra in the result's table, nested under what it redid,
 * with its details and actions opening under it (SPEC-019)
 */
const AttemptListRow = ({
    row,
    result,
    isOpen,
    onToggle,
    wcaLiveTime,
    onUse,
    useFor,
    fetchData,
}: AttemptListRowProps) => {
    const { attempt, position, level, hasChild, counts } = row;
    const navigate = useNavigate();
    const { toast } = useToast();
    const confirm = useConfirm();
    const access = useDelegateAccess();
    const [modal, setModal] = useState<"edit" | "extra" | "history" | null>(
        null
    );
    // A removed result is kept as it was; only its history can be read
    const isRemoved = !!result.removedAt;
    const hasTime = attempt.status !== AttemptStatus.SCRAMBLED;
    const isStruck = !counts && hasTime;
    const name = attemptLabel(attempt);
    const time = attemptTimeText(attempt);

    const canEdit = !isRemoved && hasTime && access.can("EDIT_ATTEMPT");
    // A head-to-head point's extra covers both competitors, which stays
    // with delegates
    const canGiveExtra =
        !isRemoved &&
        hasTime &&
        !hasChild &&
        !isWaitingForExtra(attempt) &&
        attempt.status !== AttemptStatus.VOIDED &&
        access.can("GIVE_EXTRA") &&
        !attempt.h2hReplaced &&
        (!attempt.h2hPointId || access.isDelegate);
    const canDelete = !isRemoved && access.can("DELETE_ATTEMPT");

    const handleDelete = () =>
        confirm({
            title: `Delete ${name.toLowerCase()}?`,
            description: "This action cannot be undone.",
            confirmLabel: "Delete attempt",
        })
            .then(async () => {
                const response = await deleteAttempt(attempt.id);
                if (response.status === 200) {
                    if (response.data.resultDeleted) {
                        // The round's table beside the side panel too
                        void invalidateRoundResults(result.roundId);
                        navigate(`/results/round/${result.roundId}`);
                    } else {
                        fetchData();
                    }
                } else {
                    toast({
                        title: "Error",
                        description: "Something went wrong",
                        variant: "destructive",
                    });
                }
            })
            .catch(() => undefined);

    const closeModal = () => {
        setModal(null);
        fetchData();
    };

    const notes = (
        <>
            {isStruck && attempt.comment && (
                <span className="text-[13px] text-muted-foreground">
                    {attempt.comment}
                </span>
            )}
            {isWaitingForExtra(attempt) && (
                <StatusBadge tone="neutral">Waiting for the extra</StatusBadge>
            )}
            <Flags attempt={attempt} />
            {wcaLiveTime !== undefined && (
                <StatusBadge tone="warning">
                    WCA Live: {wcaLiveTime}
                </StatusBadge>
            )}
        </>
    );

    // A time that doesn't count is made to count from the same place a
    // counting one gets +2 and DNF
    const useButton = onUse ? (
        <Button
            size="sm"
            variant="outline"
            aria-label={`Use ${time} for attempt ${position}`}
            onClick={(event) => {
                event.stopPropagation();
                onUse();
            }}
        >
            Use this
        </Button>
    ) : (
        useFor &&
        useFor.options.length > 0 && (
            <UseForMenu
                name={name.toLowerCase()}
                options={useFor.options}
                onSelect={useFor.onSelect}
            />
        )
    );

    return (
        <Fragment>
            <TableRow
                onClick={onToggle}
                className={cn(
                    "cursor-pointer",
                    (hasChild || isOpen) && "border-b-0"
                )}
            >
                <TableCell className="relative w-20 pl-4 align-top">
                    {level > 0 && (
                        <span
                            aria-hidden
                            className="absolute top-0 h-[22px] w-2.5 rounded-bl-md border-b-2 border-l-2 border-border-strong"
                            style={{ left: lineX(level - 1) }}
                        />
                    )}
                    {hasChild && (
                        <span
                            aria-hidden
                            className="absolute bottom-0 top-[34px] w-0.5 bg-border-strong"
                            style={{ left: lineX(level) }}
                        />
                    )}
                    <span
                        className={cn(
                            "relative inline-flex h-6 items-center text-sm font-semibold",
                            level > 0
                                ? "text-muted-foreground"
                                : "text-foreground"
                        )}
                        style={{ marginLeft: level * INDENT }}
                    >
                        {attemptShortLabel(attempt)}
                    </span>
                </TableCell>
                <TableCell className="py-2 align-top">
                    <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-label={`${name} details`}
                        onClick={(event) => {
                            event.stopPropagation();
                            onToggle();
                        }}
                        className="-mx-1 block w-full rounded-md px-1 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40"
                    >
                        <span
                            className={cn(
                                "block whitespace-nowrap font-mono text-base font-semibold leading-6",
                                counts &&
                                    attempt.penalty === DNF_VALUE &&
                                    "text-destructive",
                                (isStruck || !hasTime) && "text-faint",
                                isStruck && "line-through"
                            )}
                        >
                            {time}
                        </span>
                    </button>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 empty:hidden @xl:hidden">
                        {notes}
                    </span>
                </TableCell>
                <TableCell className="hidden w-full align-top @xl:table-cell">
                    <span className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
                        {notes}
                    </span>
                </TableCell>
                <TableCell className="w-px py-1.5 pr-4 align-top @xl:pr-3">
                    {counts && canEdit ? (
                        <QuickPenaltyButtons
                            attempt={attempt}
                            onChanged={fetchData}
                            label={name.toLowerCase()}
                            className="gap-1.5"
                        />
                    ) : (
                        useButton
                    )}
                </TableCell>
                <TableCell className="hidden w-px pr-3 align-top @xl:table-cell">
                    <ChevronDown
                        aria-hidden
                        className={cn(
                            "mt-1 size-4 text-faint transition-transform",
                            isOpen && "rotate-180"
                        )}
                    />
                </TableCell>
            </TableRow>
            {isOpen && (
                <TableRow
                    className={cn(
                        "hover:bg-transparent",
                        hasChild && "border-b-0"
                    )}
                >
                    <TableCell
                        colSpan={5}
                        className="relative pb-4 pl-4 pr-4 pt-0 @xl:pl-20 @xl:pr-5"
                    >
                        {hasChild && (
                            <span
                                aria-hidden
                                className="absolute inset-y-0 w-0.5 bg-border-strong"
                                style={{ left: lineX(level) }}
                            />
                        )}
                        <div className="flex flex-col gap-3 rounded-lg bg-secondary/60 p-3">
                            <Details attempt={attempt} />
                            <div className="flex flex-wrap gap-1.5">
                                {canEdit && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => setModal("edit")}
                                    >
                                        <Pencil />
                                        Edit
                                    </Button>
                                )}
                                {canGiveExtra && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => setModal("extra")}
                                    >
                                        <MessageSquarePlus />
                                        Give extra
                                    </Button>
                                )}
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setModal("history")}
                                >
                                    <History />
                                    History
                                </Button>
                                {canDelete && (
                                    <Button
                                        size="sm"
                                        variant="destructive-ghost"
                                        className="ml-auto"
                                        onClick={handleDelete}
                                    >
                                        <Trash2 />
                                        Delete
                                    </Button>
                                )}
                            </div>
                        </div>
                    </TableCell>
                </TableRow>
            )}
            {modal === "history" && (
                <AttemptEditHistoryModal
                    isOpen
                    onClose={() => setModal(null)}
                    attemptId={attempt.id}
                />
            )}
            {modal === "edit" && (
                <EditAttemptModal
                    isOpen
                    onClose={closeModal}
                    attempt={attempt}
                    result={result}
                    canGiveExtra={access.can("GIVE_EXTRA")}
                    canReorder={access.can("REORDER_ATTEMPTS")}
                />
            )}
            {modal === "extra" && (
                <GiveExtraAttemptModal
                    isOpen
                    onClose={closeModal}
                    attempt={attempt}
                    roundId={result.roundId}
                />
            )}
        </Fragment>
    );
};

export default AttemptListRow;
