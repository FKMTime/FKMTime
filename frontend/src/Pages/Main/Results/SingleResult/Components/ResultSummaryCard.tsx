import { CircleCheck } from "lucide-react";
import { getCutoffByRoundId, TimeLimit } from "wcif-helpers";

import { StatusBadge } from "@/Components/shared/StatusBadge";
import { average, formattedBest } from "@/lib/average";
import {
    Attempt,
    Competition,
    RemainingAndUsedCumulativeLimit,
    Result,
} from "@/lib/interfaces";
import {
    centisecondsToClockFormat,
    resultToString,
} from "@/lib/resultFormatters";
import { cumulativeRoundsToString } from "@/lib/utils";

interface ResultSummaryCardProps {
    competition: Competition;
    result: Result;
    /** The attempts that count, in order */
    submittedAttempts: Attempt[];
    maxAttempts: number;
    limit: TimeLimit | null;
    remainingAndUsedCumulativeLimit: RemainingAndUsedCumulativeLimit | null;
}

const Fact = ({ name, value }: { name: string; value: string }) => (
    <span>
        {name} <b className="font-semibold text-foreground">{value}</b>
    </span>
);

const Figure = ({ name, value }: { name: string; value: string }) => (
    <div>
        <p className="text-xs font-semibold text-faint">{name}</p>
        <p className="font-mono text-2xl font-bold">{value}</p>
    </div>
);

/** Average and best, the round's limits, and what needs a second look */
const ResultSummaryCard = ({
    competition,
    result,
    submittedAttempts,
    maxAttempts,
    limit,
    remainingAndUsedCumulativeLimit,
}: ResultSummaryCardProps) => {
    const hasAverage = maxAttempts === 3 || maxAttempts === 5;
    const resultAverage =
        submittedAttempts.length === maxAttempts
            ? average(submittedAttempts)
            : undefined;
    const cutoff = getCutoffByRoundId(result.roundId, competition.wcif);
    const isCumulative = !!limit && limit.cumulativeRoundIds.length > 0;
    const isStaffedBeforeCompeting = result.attempts.some(
        (attempt) => attempt.staffingWarnings?.length
    );
    const isDoubleChecked = result.isDoubleChecked && result.doubleCheckedAt;

    return (
        <section
            aria-label="Summary"
            className="flex flex-col gap-3 rounded-mobile-card border bg-card px-5 py-4 @xl:flex-row @xl:items-center @xl:gap-8 @xl:rounded-2xl"
        >
            <div className="flex gap-8">
                {hasAverage && (
                    <Figure
                        name={maxAttempts === 3 ? "Mean" : "Average"}
                        value={
                            resultAverage ? resultToString(resultAverage) : "—"
                        }
                    />
                )}
                <Figure
                    name="Best"
                    value={formattedBest(submittedAttempts) || "—"}
                />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-[13px] text-muted-foreground">
                <p className="flex flex-wrap gap-x-3.5 gap-y-0.5">
                    <span
                        title={
                            isCumulative
                                ? `Cumulative for ${cumulativeRoundsToString(limit.cumulativeRoundIds)}`
                                : undefined
                        }
                    >
                        <Fact
                            name="Time limit"
                            value={
                                limit
                                    ? `${resultToString(limit.centiseconds)}${isCumulative ? " cumulative" : ""}`
                                    : "None"
                            }
                        />
                    </span>
                    {isCumulative && remainingAndUsedCumulativeLimit && (
                        <>
                            <Fact
                                name="Used"
                                value={centisecondsToClockFormat(
                                    remainingAndUsedCumulativeLimit.used
                                )}
                            />
                            <Fact
                                name="Remaining"
                                value={centisecondsToClockFormat(
                                    remainingAndUsedCumulativeLimit.remaining
                                )}
                            />
                        </>
                    )}
                    {cutoff && (
                        <Fact
                            name="Cutoff"
                            value={`${resultToString(cutoff.resultValue)} in ${cutoff.numberOfAttempts}`}
                        />
                    )}
                </p>
                {(isDoubleChecked || isStaffedBeforeCompeting) && (
                    <div className="flex flex-wrap gap-1.5">
                        {isDoubleChecked && (
                            <span
                                title={`${new Date(
                                    result.doubleCheckedAt ?? ""
                                ).toLocaleString()}${
                                    result.doubleCheckedBy?.fullName
                                        ? `, ${result.doubleCheckedBy.fullName}`
                                        : ""
                                }`}
                            >
                                <StatusBadge tone="success">
                                    <CircleCheck />
                                    Double checked
                                </StatusBadge>
                            </span>
                        )}
                        {isStaffedBeforeCompeting && (
                            <span title="Recorded as judging or scrambling before a later solve in the same group. Groups are inferred from competitor attendance; see the attempt's details.">
                                <StatusBadge tone="warning">
                                    Staffed before competing
                                </StatusBadge>
                            </span>
                        )}
                    </div>
                )}
            </div>
        </section>
    );
};

export default ResultSummaryCard;
