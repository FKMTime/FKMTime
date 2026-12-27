import { ReactNode, useMemo } from "react";

import { RUNNING_TIME } from "@/Components/shared/status";
import { useLiveSolve } from "@/hooks/useLiveSolve";
import {
    CommentaryRow,
    CommentaryView,
    getPlaceTargets,
    getRecordHighlight,
    getRivals,
    getViewAfter,
    isSingleFormat,
    LiveTarget,
} from "@/lib/commentaryRound";
import {
    averageLabel,
    joinNames,
    needText,
    ordinal,
    recordText,
    shortNames,
} from "@/lib/commentaryText";
import { solveSlots } from "@/lib/liveForecast";
import { PublicRecords } from "@/lib/liveRecords";
import { StationInfo } from "@/lib/liveSolving";
import { cn } from "@/lib/utils";

import { Bounds, Flag, MainResult, Tagged } from "./parts";

const PLACE_GOALS = {
    1: { take: "to take the lead", win: "to win", sure: "the win" },
    2: { take: "for 2nd", win: "for 2nd", sure: "2nd or better" },
    3: { take: "for 3rd", win: "for the podium", sure: "the podium" },
};

interface TargetsProps {
    view: CommentaryView;
    row: CommentaryRow;
    elapsed: number;
}

/** The times this solve is up against, crossed out as the clock passes them */
const LiveTargets = ({ view, row, elapsed }: TargetsProps) => {
    const { round } = view;
    const { places, record } = useMemo(() => {
        const targets = getPlaceTargets(row);
        return {
            places: targets.map((target) => ({
                target,
                label: placeLabel(round, row, target),
            })),
            record: getRecordHighlight(row, targets.length > 0),
        };
    }, [round, row]);

    const item = (target: LiveTarget, label: string) => {
        const isGone =
            target.need.kind === "time" && elapsed > target.need.value;
        return (
            <li
                key={target.key}
                className={cn(
                    "flex items-baseline gap-3 py-1",
                    isGone && "text-muted-foreground"
                )}
            >
                <span
                    className={cn(
                        "w-24 shrink-0 text-right text-2xl font-bold tabular-nums max-md:w-20",
                        target.need.kind !== "time" && "text-base",
                        isGone && "font-medium line-through"
                    )}
                >
                    {needText(target.need, target.isProjected)}
                </span>
                <span
                    className={cn(
                        target.record
                            ? "text-sm text-muted-foreground"
                            : "text-[15px] font-semibold md:text-base"
                    )}
                >
                    {label}
                    {isGone && <span className="sr-only">, gone</span>}
                </span>
            </li>
        );
    };
    return (
        <>
            {places.length > 0 && (
                <ol
                    aria-label="Places this solve can bring"
                    className="border-t py-2"
                >
                    {places.map(({ target, label }) => item(target, label))}
                </ol>
            )}
            {record?.record && (
                <ul
                    aria-label="Record this solve can bring"
                    className="border-t py-2"
                >
                    {item(
                        record,
                        recordText(record.record.tag, record.record.type)
                    )}
                </ul>
            )}
        </>
    );
};

const placeLabel = (
    round: CommentaryView["round"],
    row: CommentaryRow,
    { place, need, isProjected, isForCertain }: LiveTarget
) => {
    if (!place) return "";
    const goal = PLACE_GOALS[place];
    if (isForCertain) return `to be sure of ${goal.sure}`;
    const rivals =
        need.kind === "time"
            ? getRivals(round, row.finalist.id, need.value)
            : [];
    if (rivals.length > 0) {
        return `${ordinal(place)} ahead of ${joinNames(shortNames(rivals, round.finalists))}`;
    }
    return isProjected ? goal.take : goal.win;
};

interface StoppedProps {
    view: CommentaryView;
    row: CommentaryRow;
    after: CommentaryRow;
}

/** What the stopped time would change, until the judge submits it */
const StoppedResult = ({ view, row, after }: StoppedProps) => {
    const { format } = view.round;
    const solve = after.finalist.results.length - 1;
    const records = after.set.filter(
        (r) => r.type === "average" || r.solve === solve
    );
    const isMoving = row.place !== null && row.place !== after.place;
    return (
        <div role="status" className="border-t py-4">
            <dl className="grid grid-cols-2 divide-x text-center">
                <div>
                    <dt className="text-sm text-muted-foreground">
                        {isSingleFormat(format)
                            ? "Best"
                            : after.isDone
                              ? averageLabel(format)
                              : `${averageLabel(format)} so far`}
                    </dt>
                    <dd className="mt-1 text-2xl font-bold">
                        <MainResult row={after} format={format} />
                    </dd>
                </div>
                <div>
                    <dt className="text-sm text-muted-foreground">
                        Projected place
                    </dt>
                    <dd className="mt-1 text-2xl font-bold">
                        {isMoving && row.place !== null && (
                            <span className="font-medium text-muted-foreground">
                                {ordinal(row.place)} <span aria-hidden>→</span>
                                <span className="sr-only">to</span>{" "}
                            </span>
                        )}
                        {after.place === null ? "–" : ordinal(after.place)}
                    </dd>
                </div>
            </dl>
            <Bounds
                row={after}
                format={format}
                className="mt-2 justify-center text-sm"
            />
            {records.map(({ tag, type }) => (
                <p
                    key={type}
                    className="mt-3 text-center text-sm font-semibold"
                >
                    {recordText(tag, type)}
                </p>
            ))}
            <p className="mt-2 text-center text-sm text-muted-foreground">
                Awaiting judge confirmation
            </p>
        </div>
    );
};

interface SolverProps {
    view: CommentaryView;
    row: CommentaryRow;
    station: StationInfo;
}

interface SolverCardProps extends SolverProps {
    records: PublicRecords | undefined;
    /** Who comes next, under the card */
    footer?: ReactNode;
}

/** The solve going on now, and what it can bring */
const SolverCard = ({
    view,
    row,
    station,
    records,
    footer,
}: SolverCardProps) => {
    const { phase, isRunning, elapsed, result, penalty, text } =
        useLiveSolve(station);
    const { finalist } = row;
    const { format } = view.round;
    const after = useMemo(
        () =>
            result === null
                ? null
                : (getViewAfter(view, finalist.id, result, records).rows.find(
                      (r) => r.finalist.id === finalist.id
                  ) ?? null),
        [view, finalist.id, result, records]
    );
    const solve = finalist.results.length;
    const earned = after?.set.find((r) => r.solve === solve)?.tag;
    const state =
        phase === "finished"
            ? "Stopped"
            : phase === "inspection"
              ? "Inspection"
              : "Solving";
    return (
        <section
            aria-label={`${finalist.name}, ${state.toLowerCase()}`}
            className="rounded-mobile-card border bg-card md:rounded-2xl"
        >
            <div className="px-4 md:px-5">
                <div className="flex items-center justify-between gap-3 pt-4">
                    <h2 className="flex min-w-0 items-center gap-2 text-xl font-bold leading-tight">
                        <Flag country={finalist.countryIso2} size={20} />
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                            {finalist.name}
                        </span>
                    </h2>
                    <span className="shrink-0 text-sm text-muted-foreground">
                        Solve {solve + 1}/{solveSlots(format)}
                    </span>
                </div>
                <div className="py-3 text-center">
                    <p
                        className={cn(
                            "mx-auto w-fit px-3 py-1 text-6xl font-bold tabular-nums",
                            isRunning && RUNNING_TIME,
                            phase === "inspection" && "text-warning"
                        )}
                    >
                        <Tagged tag={earned}>
                            {penalty?.isDnf ? "DNF" : text}
                        </Tagged>
                    </p>
                    {(phase === "inspection" || penalty) && (
                        <p className="text-sm text-muted-foreground">
                            {phase === "inspection"
                                ? "In inspection"
                                : penalty?.isDnf
                                  ? `Stopped at ${text}`
                                  : `Includes ${penalty?.label}`}
                        </p>
                    )}
                </div>
                {after ? (
                    <StoppedResult view={view} row={row} after={after} />
                ) : (
                    <>
                        <Bounds
                            row={row}
                            format={format}
                            className="mb-3 justify-center gap-x-6 text-sm"
                        />
                        <LiveTargets view={view} row={row} elapsed={elapsed} />
                    </>
                )}
            </div>
            {footer}
        </section>
    );
};

/** A solve beyond the two that get a card: the name, first target and clock */
export const SolverLine = ({
    row,
    station,
}: Pick<SolverProps, "row" | "station">) => {
    const { phase, isRunning, elapsed, penalty, text } = useLiveSolve(station);
    const next = getPlaceTargets(row).find(
        ({ need }) => need.kind === "time" && need.value >= elapsed
    );
    return (
        <li className="flex min-h-11 items-center gap-2 px-4 py-2 text-sm md:px-5">
            <Flag country={row.finalist.countryIso2} />
            <span
                title={row.finalist.name}
                className="min-w-0 flex-1 truncate font-semibold"
            >
                {row.finalist.name}
            </span>
            {phase === "solving" && next?.place && (
                <span className="whitespace-nowrap text-muted-foreground">
                    {needText(next.need, next.isProjected)}{" "}
                    {PLACE_GOALS[next.place].win}
                </span>
            )}
            <span
                className={cn(
                    "text-base font-bold tabular-nums",
                    isRunning && [RUNNING_TIME, "px-1.5"]
                )}
            >
                {penalty?.isDnf ? "DNF" : text}
            </span>
        </li>
    );
};

/** The people in inspection, on one line under the card */
export const UpNext = ({ rows }: { rows: CommentaryRow[] }) => {
    const [first] = rows;
    if (!first) return null;
    return (
        <p className="flex items-center gap-2 rounded-b-[inherit] border-t bg-secondary/40 px-4 py-3 text-sm md:px-5">
            <span className="shrink-0 text-muted-foreground">Up next</span>
            <Flag country={first.finalist.countryIso2} />
            <span
                title={joinNames(rows.map((r) => r.finalist.name))}
                className="truncate font-semibold"
            >
                {first.finalist.name}
                {rows.length > 1 && ` and ${rows.length - 1} more`}
            </span>
        </p>
    );
};

export default SolverCard;
