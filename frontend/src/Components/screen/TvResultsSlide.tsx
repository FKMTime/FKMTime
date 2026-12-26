import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Competition as WCIF, getRoundInfoFromWcif } from "wcif-helpers";

import RecordBadge from "@/Components/shared/RecordBadge";
import { Result } from "@/lib/interfaces";
import { droppedSolves, getForecast } from "@/lib/liveForecast";
import { RecordLookup, RecordTag } from "@/lib/liveRecords";
import { getNumberOfAttempts } from "@/lib/quickEntry";
import { attemptValue, rankResults } from "@/lib/ranking";
import {
    attemptWithPenaltyToString,
    resultToString,
} from "@/lib/resultFormatters";
import {
    createAdvancingCheck,
    TV_RESULTS_PER_PAGE,
    tvResultPages,
    wcaEncoded,
} from "@/lib/tvResults";
import { cn } from "@/lib/utils";

/** The attempt a resultEntered event was about */
export interface EnteredAttempt {
    resultId: string;
    attemptNumber: number;
}

interface TvResultsSlideProps {
    wcif: WCIF;
    roundId: string;
    /** null while this round's results load */
    results: Result[] | null;
    recordFor?: RecordLookup;
    /** The first page only, never the others */
    topOnly?: boolean;
    /** How long each page stays up */
    pageMs?: number;
    /** The attempt just entered, lit for a moment */
    entered?: EnteredAttempt | null;
}

const ROW_MOVE_MS = 600;

const prefersReducedMotion = () =>
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** A time with its record tag as a superscript, outside the text flow */
const Tagged = ({
    tag,
    children,
}: {
    tag: RecordTag | null;
    children: ReactNode;
}) => (
    <span className="relative">
        {children}
        {tag && (
            <RecordBadge
                tag={tag}
                className="absolute -top-2 left-full ml-0.5 px-1 py-0.5 text-[11px]"
            />
        )}
    </span>
);

/** A round's ranking like a live results page, sized for a TV (SPEC-022) */
const TvResultsSlide = ({
    wcif,
    roundId,
    results,
    recordFor,
    topOnly = false,
    pageMs = 15_000,
    entered = null,
}: TvResultsSlideProps) => {
    const format = getRoundInfoFromWcif(roundId, wcif)?.format ?? "a";
    const hasAverage = format === "a" || format === "m";
    const eventId = roundId.split("-r")[0];
    const maxAttempts = getNumberOfAttempts(roundId, wcif);
    const ranked = rankResults(results ?? [], maxAttempts, format);
    const isAdvancing = createAdvancingCheck(wcif, roundId, ranked, format);
    const pages = tvResultPages(ranked.length, topOnly);

    // Longer rounds page through the ranking on the slide timer
    const [page, setPage] = useState(0);
    useEffect(() => {
        if (pages < 2) return;
        const next = setInterval(() => setPage((p) => (p + 1) % pages), pageMs);
        return () => clearInterval(next);
    }, [pages, pageMs]);
    const shownPage = page < pages ? page : 0;
    const rows = ranked.slice(
        shownPage * TV_RESULTS_PER_PAGE,
        (shownPage + 1) * TV_RESULTS_PER_PAGE
    );

    // A row that moves in the ranking slides to its new place
    const rowElements = useRef(new Map<string, HTMLTableRowElement>());
    const lastTops = useRef(new Map<string, number>());
    const order = rows.map((row) => row.result.id).join();
    useLayoutEffect(() => {
        const reduce = prefersReducedMotion();
        const tops = new Map<string, number>();
        rowElements.current.forEach((element, id) => {
            const top = element.offsetTop;
            tops.set(id, top);
            const before = lastTops.current.get(id);
            if (reduce || before === undefined || before === top) return;
            element.animate?.(
                [
                    { transform: `translateY(${before - top}px)` },
                    { transform: "none" },
                ],
                { duration: ROW_MOVE_MS, easing: "ease-out" }
            );
        });
        lastTops.current = tops;
    }, [order]);

    if (rows.length === 0) {
        return (
            <p className="py-16 text-center text-2xl text-muted-foreground">
                {results ? "No results yet" : ""}
            </p>
        );
    }

    return (
        <section className="flex min-h-0 flex-1 flex-col">
            <table className="w-full table-fixed text-left text-xl tabular-nums">
                <thead>
                    <tr className="text-base text-muted-foreground">
                        <th className="w-16 py-1.5 font-semibold">#</th>
                        <th className="py-1.5 font-semibold">Name</th>
                        {Array.from({ length: maxAttempts }, (_, i) => (
                            <th
                                key={i}
                                className="w-24 px-2 py-1.5 text-right font-semibold"
                            >
                                {i + 1}
                            </th>
                        ))}
                        {hasAverage && (
                            <th className="w-40 py-1.5 pl-2 pr-8 text-right font-semibold">
                                Average
                            </th>
                        )}
                        <th className="w-28 py-1.5 pl-2 pr-8 text-right font-semibold">
                            Best
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => {
                        const { result } = row;
                        const country = result.person.countryIso2;
                        const encoded = row.submitted.map(wcaEncoded);
                        const dropped = droppedSolves(format, encoded);
                        const best = Math.min(
                            Infinity,
                            ...row.submitted.map(attemptValue)
                        );
                        const forecast =
                            row.average === null
                                ? getForecast(format, encoded)
                                : null;
                        return (
                            <tr
                                key={result.id}
                                ref={(element) => {
                                    if (element) {
                                        rowElements.current.set(
                                            result.id,
                                            element
                                        );
                                    } else {
                                        rowElements.current.delete(result.id);
                                    }
                                }}
                                className="border-t"
                            >
                                <td className="py-0.5">
                                    <span
                                        className={cn(
                                            "inline-flex size-7 items-center justify-center rounded text-base font-bold",
                                            isAdvancing(row)
                                                ? "bg-success text-success-foreground"
                                                : "text-muted-foreground"
                                        )}
                                    >
                                        {row.position ?? ""}
                                    </span>
                                </td>
                                <td className="truncate py-0.5 text-xl font-semibold">
                                    {result.person.name}
                                </td>
                                {Array.from({ length: maxAttempts }, (_, i) => {
                                    const attempt = row.submitted[i];
                                    const isNew =
                                        entered?.resultId === result.id &&
                                        entered.attemptNumber === i + 1;
                                    return (
                                        <td
                                            key={i}
                                            data-entered={isNew || undefined}
                                            className={cn(
                                                "rounded px-2 py-0.5 text-right text-muted-foreground motion-safe:transition-colors motion-safe:duration-700",
                                                isNew &&
                                                    "motion-safe:bg-primary-soft motion-safe:text-foreground"
                                            )}
                                        >
                                            {attempt
                                                ? dropped.includes(i)
                                                    ? `(${attemptWithPenaltyToString(attempt)})`
                                                    : attemptWithPenaltyToString(
                                                          attempt
                                                      )
                                                : ""}
                                        </td>
                                    );
                                })}
                                {hasAverage && (
                                    <td className="py-0.5 pl-2 pr-8 text-right">
                                        {row.average !== null ? (
                                            <span className="font-bold">
                                                <Tagged
                                                    tag={
                                                        recordFor?.(
                                                            eventId,
                                                            "average",
                                                            row.average,
                                                            country
                                                        ) ?? null
                                                    }
                                                >
                                                    {resultToString(
                                                        row.average
                                                    )}
                                                </Tagged>
                                            </span>
                                        ) : forecast?.kind === "projected" ? (
                                            <span className="font-normal text-muted-foreground">
                                                ~
                                                {resultToString(forecast.value)}
                                            </span>
                                        ) : forecast?.kind === "range" ? (
                                            <span className="text-lg font-normal text-muted-foreground">
                                                {resultToString(forecast.best)}–
                                                {resultToString(forecast.worst)}
                                            </span>
                                        ) : (
                                            ""
                                        )}
                                    </td>
                                )}
                                <td
                                    className={cn(
                                        "py-0.5 pl-2 pr-8 text-right",
                                        hasAverage ? "" : "font-bold"
                                    )}
                                >
                                    {row.submitted.length === 0 ? (
                                        ""
                                    ) : best === Infinity ? (
                                        "DNF"
                                    ) : (
                                        <Tagged
                                            tag={
                                                recordFor?.(
                                                    eventId,
                                                    "single",
                                                    best,
                                                    country
                                                ) ?? null
                                            }
                                        >
                                            {resultToString(best)}
                                        </Tagged>
                                    )}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            <footer className="mt-auto flex items-center gap-6 pt-2 text-base text-muted-foreground">
                {hasAverage && (
                    <span>
                        ~ projected average · a range is the best and worst
                        average still possible
                    </span>
                )}
                {pages > 1 && (
                    <span
                        className="ml-auto flex items-center gap-1.5"
                        aria-label={`Page ${shownPage + 1} of ${pages}`}
                    >
                        {Array.from({ length: pages }, (_, i) => (
                            <span
                                key={i}
                                className={cn(
                                    "size-2 rounded-full",
                                    i === shownPage
                                        ? "bg-primary-text"
                                        : "bg-border-strong"
                                )}
                            />
                        ))}
                    </span>
                )}
            </footer>
        </section>
    );
};

export default TvResultsSlide;
