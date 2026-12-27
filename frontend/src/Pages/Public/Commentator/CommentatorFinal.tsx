import { WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Round as WcifRound } from "wcif-helpers";

import EmptyState from "@/Components/shared/EmptyState";
import RequestError from "@/Components/shared/RequestError";
import { useActiveSolves } from "@/hooks/useActiveSolves";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useLiveStations } from "@/hooks/useLiveStations";
import { useSocketEvents } from "@/hooks/useSocketEvents";
import { useSocketRoom } from "@/hooks/useSocketRoom";
import { useDisconnectedSince } from "@/hooks/useSocketStatus";
import {
    CommentaryRow,
    CommentaryView,
    getCommentaryRound,
    getCommentaryView,
    getEnteredResults,
    isSingleFormat,
    roundPersonalBestsQuery,
} from "@/lib/commentaryRound";
import { averageLabel, joinNames, resultText } from "@/lib/commentaryText";
import { solveSlots } from "@/lib/liveForecast";
import { publicRecordsQuery } from "@/lib/liveRecords";
import { queryClient } from "@/lib/queryClient";
import { publicRoundResultsQuery } from "@/lib/results";
import { formatTime, prettyRoundFormat } from "@/lib/utils";

import Changes from "./Changes";
import { Chance, Flag, LoadingRows, Panel } from "./parts";
import Profile from "./Profile";
import Ranking from "./Ranking";
import SolverCard, { SolverLine, UpNext } from "./SolverCard";

const COLUMNS =
    "grid items-start gap-4 min-[1240px]:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]";
/** Solves that get a whole card; the others get a line */
const MAX_CARDS = 2;
/** More people than this are counted instead of named */
const MAX_NAMES = 5;

/** Who can still win or reach the podium, by name once there are few enough */
const StillIn = ({ rows }: { rows: CommentaryRow[] }) => {
    const winners = rows.filter((row) => row.win !== "out");
    const podium = rows.filter(
        (row) => row.podium !== null && row.podium !== "out"
    );
    const names = (people: CommentaryRow[]) =>
        people.length <= MAX_NAMES
            ? joinNames(people.map((row) => row.finalist.name)) || "Nobody"
            : people.length === rows.length
              ? "everyone"
              : `${people.length} of ${rows.length}`;
    const hasPodium = rows.some((row) => row.podium !== null);
    const isSame = winners.length === podium.length;
    const lines = [
        {
            label:
                hasPodium && isSame
                    ? "Can still win or reach the podium"
                    : "Can still win",
            people: winners,
        },
        ...(hasPodium && !isSame
            ? [{ label: "Can still reach the podium", people: podium }]
            : []),
    ];
    return (
        <dl className="flex flex-col gap-1 text-[15px]">
            {lines.map(({ label, people }) => (
                <div key={label} className="flex flex-wrap gap-x-3">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-semibold">{names(people)}</dd>
                </div>
            ))}
        </dl>
    );
};

/** The final's outcome, once every solve is in */
const Outcome = ({ view: { rows, round } }: { view: CommentaryView }) => {
    const winners = rows.filter((row) => row.win === "sure");
    const others = rows.filter(
        (row) => row.podium === "sure" && row.win !== "sure"
    );
    const isSingle = isSingleFormat(round.format);
    const resultOf = (row: CommentaryRow) =>
        resultText(isSingle ? row.single : row.average);
    if (winners.length === 0) {
        return (
            <Panel title="Nobody wins">
                <p className="px-4 pb-4 text-[15px] md:px-5">
                    The final ended without a successful solve.
                </p>
            </Panel>
        );
    }
    return (
        <Panel
            title={
                winners.length === 1
                    ? `${winners[0].finalist.name} wins`
                    : `${joinNames(winners.map((r) => r.finalist.name))} share the win`
            }
        >
            <p className="px-4 pb-4 text-[15px] md:px-5">
                {isSingle ? "Best" : averageLabel(round.format)}{" "}
                {resultOf(winners[0])}
                {others.length > 0 &&
                    `, ahead of ${joinNames(others.map((r) => `${r.finalist.name} (${resultOf(r)})`))}`}
                .
            </p>
        </Panel>
    );
};

/** While nobody is at a station: whose solves are left and what they need */
const StillToSolve = ({ view: { rows, round } }: { view: CommentaryView }) => {
    const waiting = rows
        .filter((row) => !row.isDone)
        .sort(
            (a, b) =>
                a.finalist.results.length - b.finalist.results.length ||
                (b.place ?? Infinity) - (a.place ?? Infinity)
        );
    const slots = solveSlots(round.format);
    const isLastSolve = (row: CommentaryRow) =>
        row.finalist.results.length === slots - 1;
    if (waiting.length === 0) return null;
    return (
        <Panel
            title="Still to solve"
            note={
                waiting.some(isLastSolve)
                    ? undefined
                    : "Times needed start with the last solve"
            }
        >
            <ol className="divide-y border-t">
                {waiting.slice(0, MAX_NAMES).map((row) => (
                    <li
                        key={row.finalist.id}
                        className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] items-start gap-3 px-4 py-2.5 md:px-5"
                    >
                        <span className="flex min-w-0 items-center gap-2">
                            <Flag country={row.finalist.countryIso2} />
                            <span
                                title={row.finalist.name}
                                className="truncate font-semibold"
                            >
                                {row.finalist.name}
                            </span>
                        </span>
                        {isLastSolve(row) ? (
                            [
                                { label: "To win", target: row.first },
                                { label: "Podium", target: row.third },
                            ].map(({ label, target }) => (
                                <span key={label}>
                                    {target && (
                                        <>
                                            <span className="block text-right text-xs text-muted-foreground">
                                                {label}
                                            </span>
                                            <Chance
                                                row={row}
                                                target={target}
                                                align="right"
                                            />
                                        </>
                                    )}
                                </span>
                            ))
                        ) : (
                            <span className="col-span-2 text-right text-[13px] text-muted-foreground">
                                solve {row.finalist.results.length + 1} of{" "}
                                {slots}
                            </span>
                        )}
                    </li>
                ))}
            </ol>
            {waiting.length > MAX_NAMES && (
                <p className="border-t px-4 py-2.5 text-[13px] text-muted-foreground md:px-5">
                    and {waiting.length - MAX_NAMES} more
                </p>
            )}
        </Panel>
    );
};

const Loading = () => (
    <div role="status" aria-label="Loading the final" className={COLUMNS}>
        {[4, 8].map((rows) => (
            <div
                key={rows}
                className="rounded-mobile-card border bg-card md:rounded-2xl"
            >
                <LoadingRows rows={rows} />
            </div>
        ))}
    </div>
);

/** One final, followed live: who is solving, what they need, what changed */
const CommentatorFinal = ({ round: wcifRound }: { round: WcifRound }) => {
    const roundId = wcifRound.id;
    const resultsQuery = publicRoundResultsQuery(roundId);
    const bestsQuery = roundPersonalBestsQuery(roundId);
    const results = useLiveQuery(resultsQuery);
    const people = useLiveQuery(bestsQuery);
    const { data: records } = useLiveQuery(publicRecordsQuery);
    useSocketRoom("Results", {
        params: { roundId },
        invalidateOn: { resultEntered: [resultsQuery.key] },
    });
    // A removed result takes its person out of the final, and a record set
    // here is the next one to beat
    useSocketEvents({
        resultEntered: () => {
            for (const { key } of [bestsQuery, publicRecordsQuery]) {
                void queryClient.invalidateQueries({ queryKey: [key] });
            }
        },
    });
    const stations = useLiveStations();
    const disconnectedSince = useDisconnectedSince();

    const view = useMemo(
        () =>
            results.data && people.data
                ? getCommentaryView(
                      getCommentaryRound(wcifRound, people.data, results.data),
                      records
                  )
                : null,
        [wcifRound, people.data, results.data, records]
    );
    const entries = useMemo(
        () => getEnteredResults(results.data ?? []),
        [results.data]
    );
    const active = useActiveSolves(
        disconnectedSince ? NO_STATIONS : stations,
        roundId,
        view?.rows ?? NO_ROWS
    );

    // The next entered result takes the page back to the live competitor
    const [picked, setPicked] = useState<{ id: string; entries: number }>();
    const pickedId = picked?.entries === entries.length ? picked.id : undefined;
    const panelRef = useRef<HTMLElement>(null);
    const topRef = useRef<HTMLDivElement>(null);
    const openerRef = useRef<Element | null>(null);

    const select = useCallback(
        (id: string) => {
            openerRef.current = document.activeElement;
            setPicked({ id, entries: entries.length });
        },
        [entries.length]
    );
    useEffect(() => {
        if (!pickedId) return;
        // Below the live card on a phone, so it has to come into view
        panelRef.current?.focus({ preventScroll: true });
        panelRef.current?.scrollIntoView?.({
            block: window.matchMedia("(min-width: 1240px)").matches
                ? "nearest"
                : "start",
        });
    }, [pickedId]);
    const reset = useCallback(() => {
        setPicked(undefined);
        if (openerRef.current instanceof HTMLElement) {
            openerRef.current.focus({ preventScroll: true });
        }
        topRef.current?.scrollIntoView?.({ block: "start" });
    }, []);
    useEffect(() => {
        if (!pickedId) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !event.defaultPrevented) reset();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [pickedId, reset]);

    const hasFailed = results.isError || people.isError;
    const retry = () => {
        void results.refetch();
        void people.refetch();
    };
    if (!view) {
        return hasFailed ? <RequestError onRetry={retry} /> : <Loading />;
    }
    const { rows, toGo } = view;
    if (rows.length === 0) {
        return (
            <EmptyState>
                Nobody is in this final yet. The finalists show here once the
                round before it is over.
            </EmptyState>
        );
    }

    const isOver = toGo === 0;
    const solves = active.filter(({ phase }) => phase !== "inspection");
    const inspections = active.filter(({ phase }) => phase === "inspection");
    // With nobody solving, the person about to start is the one to talk about
    const main = solves.length > 0 ? solves : inspections;
    const cards = main.slice(0, MAX_CARDS);
    const lines = main.slice(MAX_CARDS);
    const upNext = solves.length > 0 ? inspections : [];
    const profile =
        rows.find((row) => row.finalist.id === pickedId) ??
        cards[0]?.row ??
        rows[0];
    const isPicked = profile.finalist.id === pickedId;

    return (
        <div ref={topRef} className="flex scroll-mt-40 flex-col gap-4">
            <p className="text-[13px] text-muted-foreground">
                {prettyRoundFormat(wcifRound.format)}, {rows.length}{" "}
                {rows.length === 1 ? "competitor" : "competitors"},{" "}
                {isOver
                    ? "all solves are in"
                    : `${toGo} ${toGo === 1 ? "solve" : "solves"} to go`}
            </p>
            {disconnectedSince && (
                <p
                    role="status"
                    className="flex items-start gap-2 rounded-xl border border-dashed px-4 py-2.5 text-sm text-muted-foreground"
                >
                    <WifiOff aria-hidden className="mt-0.5 size-4 shrink-0" />
                    <span>
                        No connection to the venue since{" "}
                        {formatTime(disconnectedSince.toISOString())}. The times
                        below don&apos;t include anything entered after that.
                    </span>
                </p>
            )}
            {hasFailed && !disconnectedSince && (
                <RequestError hasData onRetry={retry} />
            )}
            {!isOver && <StillIn rows={rows} />}
            <div className={COLUMNS}>
                <div className="flex min-w-0 flex-col gap-4">
                    {isOver && <Outcome view={view} />}
                    {cards.map(({ station, row }, index) => (
                        <SolverCard
                            // A new solve starts a new card
                            key={`${station.espId}-${row.finalist.id}-${row.finalist.results.length}`}
                            view={view}
                            row={row}
                            station={station}
                            records={records}
                            footer={
                                index === cards.length - 1 &&
                                lines.length === 0 && (
                                    <UpNext rows={upNext.map((s) => s.row)} />
                                )
                            }
                        />
                    ))}
                    {lines.length > 0 && (
                        <section
                            aria-label="Others at a station"
                            className="rounded-mobile-card border bg-card md:rounded-2xl"
                        >
                            <ul className="divide-y">
                                {lines.map(({ station, row }) => (
                                    <SolverLine
                                        key={station.espId}
                                        row={row}
                                        station={station}
                                    />
                                ))}
                            </ul>
                            <UpNext rows={upNext.map((s) => s.row)} />
                        </section>
                    )}
                    {cards.length === 0 && <StillToSolve view={view} />}
                    <Profile
                        // Opens on Targets for each person picked
                        key={isPicked ? pickedId : "live"}
                        view={view}
                        row={profile}
                        isPicked={isPicked}
                        onReset={reset}
                        hasLiveSolve={cards.length > 0}
                        panelRef={panelRef}
                    />
                </div>
                <div className="flex min-w-0 flex-col gap-4">
                    <Ranking
                        view={view}
                        solvingIds={solves
                            .map((s) => s.row.finalist.id)
                            .join(",")}
                        selectedId={pickedId}
                        onSelect={select}
                    />
                    <Changes
                        view={view}
                        entries={entries}
                        count={isOver ? 8 : 5}
                    />
                </div>
            </div>
        </div>
    );
};

const NO_STATIONS: ReturnType<typeof useLiveStations> = [];
const NO_ROWS: CommentaryRow[] = [];

export default CommentatorFinal;
