import { ChevronRight } from "lucide-react";
import { ReactNode, useId } from "react";
import { useNavigate } from "react-router-dom";

import { Button } from "@/Components/ui/button";
import { getLastAttempt, getLastEnteredAttempt } from "@/lib/attempt";
import { formattedBest } from "@/lib/average";
import { DNF_VALUE } from "@/lib/constants";
import { Attempt } from "@/lib/interfaces";
import { droppedSolves } from "@/lib/liveForecast";
import { attemptValue, RankedResult } from "@/lib/ranking";
import {
    attemptDetailToString,
    attemptWithPenaltyToString,
    resultToString,
} from "@/lib/resultFormatters";
import { formatElapsed } from "@/lib/time";
import { cn } from "@/lib/utils";

import QuickPenaltyButtons from "./QuickPenaltyButtons";

interface MobileResultRowProps {
    row: RankedResult;
    maxAttempts: number;
    /** The round's WCIF format, for the brackets around an Ao5's best and worst */
    format: string;
    isExpanded: boolean;
    /** May add or take off a +2 or DNF */
    canEdit: boolean;
    onToggle: () => void;
    onChanged: () => void;
    /** Live results badges, after the name */
    badges: ReactNode;
    /** The row's ⋮ menu, shown once the row is open */
    actions: ReactNode;
    /** Latest order: the line under the name says what was entered and when */
    now?: Date;
}

const toResultValue = (attempt: Attempt) => {
    const value = attemptValue(attempt);
    return Number.isFinite(value) ? value : DNF_VALUE;
};

/**
 * A competitor on the phone results list: position, name, average and best.
 * Tapping the row opens their attempts under it, with +2 and DNF on the last
 * one; the chevron goes to the result page.
 */
const MobileResultRow = ({
    row,
    maxAttempts,
    format,
    isExpanded,
    canEdit,
    onToggle,
    onChanged,
    badges,
    actions,
    now,
}: MobileResultRowProps) => {
    const navigate = useNavigate();
    const panelId = useId();
    const { result, submitted } = row;
    const lastEntered = now ? getLastEnteredAttempt(result.attempts) : null;
    const meta = lastEntered
        ? (() => {
              const elapsed = formatElapsed(
                  lastEntered.createdAt ?? lastEntered.solvedAt,
                  now
              );
              return `Attempt ${lastEntered.attemptNumber}, ${elapsed === "now" ? "just now" : `${elapsed} ago`}`;
          })()
        : submitted.length > 0 && submitted.length < maxAttempts
          ? `${submitted.length} of ${maxAttempts}`
          : null;

    return (
        <li className={cn(isExpanded && "bg-muted/50")}>
            <div className="flex items-center gap-1 pl-4 pr-1.5">
                <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 py-3 text-left"
                    aria-expanded={isExpanded}
                    aria-controls={panelId}
                    onClick={onToggle}
                >
                    <span className="w-6 shrink-0 text-sm text-faint">
                        {row.position}
                    </span>
                    <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm font-semibold leading-snug">
                            {result.person.name}
                        </span>
                        {(meta || badges) && (
                            <span className="flex flex-wrap items-center gap-x-2 text-xs text-faint">
                                {meta}
                                {badges}
                            </span>
                        )}
                    </span>
                    <span
                        className={cn(
                            "w-16 shrink-0 text-right font-mono text-sm font-bold",
                            row.average === DNF_VALUE && "text-destructive"
                        )}
                    >
                        {row.average === null
                            ? ""
                            : resultToString(row.average)}
                    </span>
                    <span className="w-14 shrink-0 text-right font-mono text-[13px] text-muted-foreground">
                        {formattedBest(submitted)}
                    </span>
                </button>
                <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`All attempts of ${result.person.name}`}
                    title="All attempts"
                    onClick={() => navigate(`/results/${result.id}`)}
                >
                    <ChevronRight />
                </Button>
            </div>
            {isExpanded && (
                <AttemptsPanel
                    id={panelId}
                    row={row}
                    maxAttempts={maxAttempts}
                    format={format}
                    canEdit={canEdit}
                    onChanged={onChanged}
                    actions={actions}
                />
            )}
        </li>
    );
};

interface AttemptsPanelProps {
    id: string;
    row: RankedResult;
    maxAttempts: number;
    format: string;
    canEdit: boolean;
    onChanged: () => void;
    actions: ReactNode;
}

/** The attempts in a strip, the last one outlined, and its +2 and DNF */
const AttemptsPanel = ({
    id,
    row,
    maxAttempts,
    format,
    canEdit,
    onChanged,
    actions,
}: AttemptsPanelProps) => {
    const { result, submitted } = row;
    const lastAttempt = getLastAttempt(result.attempts);
    const dropped = droppedSolves(format, submitted.map(toResultValue));
    const slots = Math.max(maxAttempts, submitted.length);

    return (
        <div id={id} className="flex flex-col gap-2.5 px-4 pb-3">
            <ol
                className="grid gap-1.5"
                style={{
                    gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))`,
                }}
                aria-label={`Attempts of ${result.person.name}`}
            >
                {Array.from({ length: slots }, (_, i) => {
                    const attempt = submitted[i];
                    const text = attempt
                        ? attemptWithPenaltyToString(attempt)
                        : "—";
                    return (
                        <li
                            key={i}
                            className={cn(
                                "flex flex-col items-center rounded-md border bg-card px-0.5 py-1.5",
                                attempt?.id === lastAttempt?.id &&
                                    "border-primary"
                            )}
                        >
                            <span className="text-[11px] text-faint">
                                {i + 1}
                            </span>
                            <span
                                className={cn(
                                    "font-mono text-[13px]",
                                    !attempt && "text-faint",
                                    dropped.includes(i) &&
                                        "text-muted-foreground",
                                    attempt?.penalty === DNF_VALUE &&
                                        "text-destructive"
                                )}
                            >
                                {dropped.includes(i) ? `(${text})` : text}
                            </span>
                        </li>
                    );
                })}
            </ol>
            <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                    {lastAttempt
                        ? `Last attempt: ${attemptDetailToString(lastAttempt) || "—"}`
                        : "No attempts yet"}
                </span>
                {lastAttempt && canEdit && (
                    <QuickPenaltyButtons
                        attempt={lastAttempt}
                        onChanged={onChanged}
                    />
                )}
                {actions}
            </div>
        </div>
    );
};

export default MobileResultRow;
