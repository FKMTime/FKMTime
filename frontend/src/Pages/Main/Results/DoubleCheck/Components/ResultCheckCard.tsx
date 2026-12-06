import { Check, Loader2, TriangleAlert } from "lucide-react";
import { Link } from "react-router-dom";
import {
    getCutoffByRoundId,
    getLimitByRoundId,
    getNumberOfAttemptsForRound,
    getRoundInfoFromWcif,
} from "wcif-helpers";

import { Button } from "@/Components/ui/button";
import { average, formattedBest } from "@/lib/average";
import {
    Attempt,
    AttemptStatus,
    Competition,
    RemainingAndUsedCumulativeLimit,
    ResultToDoubleCheck,
} from "@/lib/interfaces";
import {
    centisecondsToClockFormat,
    resultToString,
} from "@/lib/resultFormatters";
import { getSubmittedAttempts } from "@/lib/utils";

import AttemptsList from "./AttemptsList";
import { isFillable } from "./unfinishedLabels";

interface ResultCheckCardProps {
    result: ResultToDoubleCheck;
    competition: Competition;
    cumulativeLimit: RemainingAndUsedCumulativeLimit | null;
    isSubmitting: boolean;
    updateAttempt: (attempt: Attempt) => void;
    onConfirm: () => void;
    onSkip: () => void;
}

/** The scorecard being checked: summary, editable attempts, Confirm / Skip */
const ResultCheckCard = ({
    result,
    competition,
    cumulativeLimit,
    isSubmitting,
    updateAttempt,
    onConfirm,
    onSkip,
}: ResultCheckCardProps) => {
    const { wcif } = competition;
    const submitted = getSubmittedAttempts(result.attempts);
    const format = getRoundInfoFromWcif(result.roundId, wcif)?.format;
    const maxAttempts = getNumberOfAttemptsForRound(result.roundId, wcif);
    const cutoff = getCutoffByRoundId(result.roundId, wcif);
    const limit = getLimitByRoundId(result.roundId, wcif);
    const isCumulative = !!limit && limit.cumulativeRoundIds.length > 0;
    const { unfinished } = result;
    // An incident's page is its unresolved attempt's
    const incidentId = result.attempts.find(
        (a) => a.status === AttemptStatus.UNRESOLVED
    )?.id;
    const openLink =
        unfinished?.reason === "unresolved" && incidentId
            ? `/incidents/${incidentId}`
            : `/results/${result.id}`;

    const averageValue =
        (format === "a" || format === "m") && submitted.length === maxAttempts
            ? average(submitted)
            : undefined;
    const summary = [
        averageValue !== undefined &&
            `${format === "m" ? "Mean" : "Average"} ${resultToString(averageValue)}`,
        `Best ${formattedBest(submitted) || "—"}`,
    ]
        .filter(Boolean)
        .join(" · ");
    const limits = [
        cutoff &&
            `Cutoff ${resultToString(cutoff.resultValue)} (${cutoff.numberOfAttempts} att.)`,
        limit &&
            `Limit ${resultToString(limit.centiseconds)}${isCumulative ? " cumulative" : ""}`,
        isCumulative &&
            cumulativeLimit &&
            `Used ${centisecondsToClockFormat(cumulativeLimit.used)} · Remaining ${centisecondsToClockFormat(cumulativeLimit.remaining)}`,
    ]
        .filter(Boolean)
        .join(" · ");

    return (
        <section className="flex flex-col gap-3 rounded-mobile-card border bg-card p-3 md:gap-4 md:rounded-2xl md:p-[22px]">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h3 className="text-lg font-bold">
                        {result.person.name}{" "}
                        <span className="font-medium text-faint">
                            ({result.person.registrantId})
                        </span>
                    </h3>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">
                        {summary}
                    </p>
                    {limits && (
                        <p className="mt-0.5 text-xs text-faint">{limits}</p>
                    )}
                </div>
                <Button
                    variant="link"
                    size="sm"
                    className="shrink-0 px-2.5 hover:no-underline"
                    asChild
                >
                    <Link to={`/results/${result.id}`}>Details</Link>
                </Button>
            </div>
            <AttemptsList
                result={result}
                competition={competition}
                updateAttempt={updateAttempt}
            />
            {unfinished?.reason === "groupRunning" && (
                <p className="flex items-start gap-1.5 rounded-chip bg-warning-soft px-3 py-2.5 text-sm font-semibold text-warning">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                    Their group is still solving. Fill only if they won't start
                    another attempt.
                </p>
            )}
            <div className="flex gap-2">
                {unfinished && !isFillable(unfinished.reason) ? (
                    <Button
                        variant="outline"
                        className="h-11 flex-1 rounded-chip md:h-11"
                        asChild
                    >
                        <Link to={openLink}>
                            {unfinished.reason === "unresolved" && incidentId
                                ? "Open the incident"
                                : "Open the result"}
                        </Link>
                    </Button>
                ) : (
                    <Button
                        variant={
                            unfinished?.reason === "groupRunning"
                                ? "outline"
                                : "success"
                        }
                        className="h-11 flex-1 rounded-chip text-[15px] md:h-11 [&_svg]:size-5"
                        onClick={onConfirm}
                        disabled={isSubmitting}
                    >
                        {isSubmitting ? (
                            <Loader2 className="animate-spin" />
                        ) : (
                            <Check />
                        )}
                        {unfinished ? "DNS the rest and confirm" : "Confirm"}
                    </Button>
                )}
                <Button
                    variant="ghost"
                    className="h-11 rounded-chip md:h-11"
                    onClick={onSkip}
                >
                    Skip
                </Button>
            </div>
        </section>
    );
};

export default ResultCheckCard;
