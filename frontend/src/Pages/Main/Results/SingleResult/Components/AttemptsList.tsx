import { ArrowUpDown, Plus } from "lucide-react";
import { useState } from "react";

import EmptyState from "@/Components/shared/EmptyState";
import { Button } from "@/Components/ui/button";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/Components/ui/table";
import { useIntegratedLiveRound } from "@/hooks/useIntegratedLiveRound";
import { useToast } from "@/hooks/useToast";
import { arrangeAttempts } from "@/lib/attempt";
import {
    arrangementUsing,
    arrangementUsingFor,
    AttemptRowInfo,
    attemptRowsOf,
    attemptTimeText,
    chainOf,
    isWaitingForExtra,
    standardAttemptsOf,
} from "@/lib/attemptChains";
import { isUnofficialEvent } from "@/lib/events";
import { Attempt, AttemptStatus, Competition, Result } from "@/lib/interfaces";
import {
    attemptWithPenaltyToString,
    resultToString,
} from "@/lib/resultFormatters";
import {
    getSubmittedAttempts,
    isThereADifferenceBetweenResults,
} from "@/lib/utils";

import AttemptListRow from "./AttemptListRow";
import ReorderView from "./ReorderView";
import SubmittedHeading from "./SubmittedHeading";

/** Statuses only an incident, a station or the cutoff may change */
const FIXED_STATUSES = [
    AttemptStatus.UNRESOLVED,
    AttemptStatus.SCRAMBLED,
    AttemptStatus.VOIDED,
];

const isFixed = (attempt: Attempt) => FIXED_STATUSES.includes(attempt.status);

/** The WCIF's attempts for this result, as WCA Live had them at the last sync */
const wcifAttemptsOf = (result: Result, competition: Competition) =>
    competition.wcif.events
        .find((event) => event.id === result.eventId)
        ?.rounds.find((round) => round.id === result.roundId)
        ?.results.find(
            (wcifResult) => wcifResult.personId === result.person.registrantId
        )
        ?.attempts.map((attempt) => attempt.value);

interface AttemptsListProps {
    result: Result;
    competition: Competition;
    maxAttempts: number;
    /** Where the results go, e.g. WCA Live */
    platform: string | null;
    /** Reorder and Use this; left out when the user can't rearrange */
    canArrange: boolean;
    /** Hidden without; a user with delegate access may lack it (SPEC-013) */
    onEnterAttempt?: () => void;
    fetchData: () => void;
}

/**
 * Every attempt and extra of the result in one table, each extra nested
 * under what it redid, with Reorder switching it to a view for moving them
 * (SPEC-019)
 */
const AttemptsList = ({
    result,
    competition,
    maxAttempts,
    platform,
    canArrange,
    onEnterAttempt,
    fetchData,
}: AttemptsListProps) => {
    const { toast } = useToast();
    const { byResultId } = useIntegratedLiveRound(result.roundId);
    const [openId, setOpenId] = useState<string | null>(null);
    const [isArranging, setIsArranging] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const attempts = result.attempts;
    const view = byResultId.get(result.id);
    const submitted = getSubmittedAttempts(attempts);
    const differs =
        !view &&
        !isUnofficialEvent(result.eventId) &&
        isThereADifferenceBetweenResults(result, submitted, competition.wcif);
    const liveValues: number[] | undefined = view
        ? view.differs
            ? (view.wcaAttempts ?? undefined)
            : undefined
        : differs
          ? wcifAttemptsOf(result, competition)
          : undefined;

    /** WCA Live's time for a counted attempt, when it isn't FKMTime's */
    const wcaLiveTimeOf = (attempt: Attempt) => {
        if (!liveValues) return undefined;
        const index = submitted.findIndex((other) => other.id === attempt.id);
        if (index === -1) return undefined;
        const theirs =
            liveValues[index] === undefined
                ? "—"
                : resultToString(liveValues[index]);
        return theirs === attemptWithPenaltyToString(attempt)
            ? undefined
            : theirs;
    };

    const countSolve = async (
        attempt: Attempt,
        position: number,
        arrangement = arrangementUsing(attempts, attempt.id)
    ) => {
        if (isSaving) return;
        setIsSaving(true);
        const { status, message } = await arrangeAttempts({
            resultId: result.id,
            ...arrangement,
        });
        setIsSaving(false);
        if (status === 200) {
            toast({
                title: `${attemptTimeText(attempt)} now counts for attempt ${position}`,
                variant: "success",
            });
            fetchData();
        } else {
            toast({
                title: "Error",
                description: message ?? "Something went wrong",
                variant: "destructive",
            });
        }
    };

    /** Use this on a time that doesn't count, when its attempt can change */
    const onUseFor = (row: AttemptRowInfo) => {
        const { attempt, position, counts } = row;
        if (!canArrange || counts || isFixed(attempt)) return undefined;
        if (position === null) return undefined;
        const standard = standardAttemptsOf(attempts).find(
            (other) => other.attemptNumber === position
        );
        if (!standard || chainOf(attempts, standard).some(isFixed)) {
            return undefined;
        }
        return () => countSolve(attempt, position);
    };

    /** An extra that counts for no attempt: the attempts it can count for */
    const extraTargetsOf = (row: AttemptRowInfo) => {
        const { attempt, position } = row;
        if (!canArrange || position !== null || isFixed(attempt)) {
            return undefined;
        }
        const options = standardAttemptsOf(attempts)
            .filter((standard) => !chainOf(attempts, standard).some(isFixed))
            .map((standard) => {
                const chain = chainOf(attempts, standard);
                const last = chain[chain.length - 1];
                return {
                    position: standard.attemptNumber,
                    countingTime: isWaitingForExtra(last)
                        ? null
                        : attemptTimeText(last),
                };
            });
        return {
            options,
            onSelect: (to: number) =>
                countSolve(
                    attempt,
                    to,
                    arrangementUsingFor(attempts, attempt.id, to)
                ),
        };
    };

    if (isArranging) {
        return (
            <ReorderView
                resultId={result.id}
                attempts={attempts}
                maxAttempts={maxAttempts}
                onClose={(saved) => {
                    setIsArranging(false);
                    if (saved) fetchData();
                }}
            />
        );
    }

    const rows = attemptRowsOf(attempts, maxAttempts);

    return (
        <section
            aria-label="Attempts"
            className="overflow-hidden rounded-mobile-card border bg-card @xl:rounded-2xl"
        >
            <div className="flex items-start gap-2 px-4 py-3 @xl:px-5">
                <div className="min-w-0 flex-1">
                    <SubmittedHeading
                        platform={platform}
                        view={view}
                        differs={differs}
                    />
                </div>
                {canArrange && attempts.length > 1 && (
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                            setOpenId(null);
                            setIsArranging(true);
                        }}
                    >
                        <ArrowUpDown />
                        Reorder
                    </Button>
                )}
            </div>
            {attempts.length === 0 ? (
                <EmptyState className="border-0 border-t">
                    <span className="flex flex-col items-center gap-3">
                        No attempts yet.
                        {onEnterAttempt && !result.removedAt && (
                            <Button size="sm" onClick={onEnterAttempt}>
                                <Plus />
                                Enter attempt 1
                            </Button>
                        )}
                    </span>
                </EmptyState>
            ) : (
                <Table>
                    <TableHeader>
                        <TableRow className="hover:bg-transparent">
                            <TableHead className="pl-4">#</TableHead>
                            <TableHead>Time</TableHead>
                            <TableHead className="hidden @xl:table-cell">
                                <span className="sr-only">Notes</span>
                            </TableHead>
                            <TableHead>
                                <span className="sr-only">Penalty</span>
                            </TableHead>
                            <TableHead className="hidden @xl:table-cell">
                                <span className="sr-only">Details</span>
                            </TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {rows.map((row) =>
                            row.attempt ? (
                                <AttemptListRow
                                    key={row.attempt.id}
                                    row={row}
                                    result={result}
                                    isOpen={openId === row.attempt.id}
                                    onToggle={() =>
                                        setOpenId((current) =>
                                            current === row.attempt.id
                                                ? null
                                                : row.attempt.id
                                        )
                                    }
                                    wcaLiveTime={
                                        row.counts
                                            ? wcaLiveTimeOf(row.attempt)
                                            : undefined
                                    }
                                    onUse={onUseFor(row)}
                                    useFor={extraTargetsOf(row)}
                                    fetchData={fetchData}
                                />
                            ) : (
                                <TableRow
                                    key={`not-done-${row.position}`}
                                    className="hover:bg-transparent"
                                >
                                    <TableCell className="pl-4 text-sm font-semibold text-muted-foreground">
                                        {row.position}
                                    </TableCell>
                                    <TableCell className="py-2 font-mono text-base text-faint">
                                        —
                                    </TableCell>
                                    <TableCell className="hidden @xl:table-cell" />
                                    <TableCell />
                                    <TableCell className="hidden @xl:table-cell" />
                                </TableRow>
                            )
                        )}
                    </TableBody>
                </Table>
            )}
        </section>
    );
};

export default AttemptsList;
