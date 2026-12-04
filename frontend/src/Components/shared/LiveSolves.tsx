import { DNF_VALUE } from "@/lib/constants";
import { droppedSolves, getForecast, solveSlots } from "@/lib/liveForecast";
import { averageToBeat, RecordLookup, singleToBeat } from "@/lib/liveRecords";
import { LiveRound } from "@/lib/liveSolving";
import { resultToString } from "@/lib/resultFormatters";
import { cn } from "@/lib/utils";

import RecordBadge from "./RecordBadge";

interface Props {
    round: LiveRound;
    countryIso2?: string | null;
    recordFor: RecordLookup;
}

/**
 * A competitor's solves in the round as plain figures, a dash for each to
 * come: the running time above is the "now" (SPEC-017). A record solve's
 * badge sits on the line above it; an Ao5's best and worst go in brackets.
 */
export const LiveSolves = ({ round, countryIso2, recordFor }: Props) => {
    const slots = solveSlots(round.format);
    const dropped = droppedSolves(round.format, round.attempts);
    return (
        <ol
            aria-label="Solves"
            className="grid border-t pt-2.5"
            style={{ gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))` }}
        >
            {Array.from({ length: slots }, (_, index) => {
                const value = round.attempts[index];
                const tag =
                    value != null
                        ? recordFor(
                              round.eventId,
                              "single",
                              value,
                              countryIso2,
                              singleToBeat(round, index)
                          )
                        : null;
                const isDropped = dropped.includes(index);
                return (
                    <li
                        key={index}
                        className="relative text-center text-sm tabular-nums"
                    >
                        {value == null ? (
                            <span
                                className="text-faint"
                                aria-label={`Solve ${index + 1} not yet`}
                            >
                                –
                            </span>
                        ) : (
                            <span
                                className={cn(
                                    "font-semibold",
                                    value < 0 && "text-destructive",
                                    isDropped &&
                                        "font-normal text-muted-foreground"
                                )}
                            >
                                {isDropped
                                    ? `(${resultToString(value)})`
                                    : resultToString(value)}
                            </span>
                        )}
                        {tag && (
                            <RecordBadge
                                tag={tag}
                                className="absolute left-1/2 top-[-19px] h-[18px] -translate-x-1/2 px-1 text-[10px]"
                            />
                        )}
                    </li>
                );
            })}
        </ol>
    );
};

/**
 * BPA and WPA spelled out after four solves, the projected average after
 * three (the projected mean after two of a Mo3), the average or mean once
 * final; nothing before that
 */
export const LiveForecast = ({ round, countryIso2, recordFor }: Props) => {
    const forecast = getForecast(round.format, round.attempts);
    if (forecast.kind === "none") return null;
    const items: [string, number][] =
        forecast.kind === "range"
            ? [
                  ["BPA", forecast.best],
                  ["WPA", forecast.worst],
              ]
            : forecast.kind === "projected"
              ? [
                    [
                        round.format === "m"
                            ? "Projected mean"
                            : "Projected avg",
                        forecast.value,
                    ],
                ]
              : [[round.format === "m" ? "Mean" : "Average", forecast.value]];
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {items.map(([label, value]) => {
                const tag = recordFor(
                    round.eventId,
                    "average",
                    value,
                    countryIso2,
                    averageToBeat(round)
                );
                return (
                    <span
                        key={label}
                        className="inline-flex items-center gap-1 whitespace-nowrap"
                    >
                        <span className="text-muted-foreground">{label}</span>
                        <b
                            className={cn(
                                "font-semibold tabular-nums",
                                value === DNF_VALUE
                                    ? "text-destructive"
                                    : "text-foreground"
                            )}
                        >
                            {resultToString(value)}
                        </b>
                        {tag && (
                            <RecordBadge
                                tag={tag}
                                pace={forecast.kind !== "final"}
                                className={
                                    forecast.kind === "final"
                                        ? "h-[18px] px-1 text-[10px]"
                                        : "text-[10px]"
                                }
                            />
                        )}
                    </span>
                );
            })}
        </div>
    );
};
