import { memo, useState } from "react";

import SegmentedControl from "@/Components/shared/SegmentedControl";
import { StatusBadge } from "@/Components/shared/StatusBadge";
import {
    CommentaryRow,
    CommentaryView,
    isSingleFormat,
} from "@/lib/commentaryRound";
import { averageLabel, ordinal, resultText } from "@/lib/commentaryText";
import { DNF_VALUE } from "@/lib/constants";
import { droppedSolves, solveSlots } from "@/lib/liveForecast";
import { cn } from "@/lib/utils";

import {
    Bounds,
    Flag,
    MainResult,
    Move,
    Panel,
    ResultValue,
    Tagged,
} from "./parts";

interface RankingProps {
    view: CommentaryView;
    /** Ids of the people solving now, as one string so memo can compare it */
    solvingIds: string;
    selectedId?: string;
    onSelect: (id: string) => void;
}

const isOnPodium = (place: number | null | undefined) =>
    place != null && place <= 3;

/** The whole results table, or a list where the card is too narrow for one */
const Ranking = memo(
    ({ view, solvingIds, selectedId, onSelect }: RankingProps) => {
        const { rows, round, toGo } = view;
        const { format } = round;
        const isSingle = isSingleFormat(format);
        const slots = Array.from({ length: solveSlots(format) }, (_, i) => i);
        const [shown, setShown] = useState<"times" | "places">("times");
        const solving = solvingIds.split(",");

        const solveCell = (row: CommentaryRow, solve: number) => {
            const { results } = row.finalist;
            if (shown === "places") {
                const place = row.placesBySolve[solve];
                return {
                    content: place == null ? "–" : ordinal(place),
                    className: cn(
                        place == null && "text-faint",
                        isOnPodium(place) && "font-bold"
                    ),
                };
            }
            const result = results[solve];
            if (result === undefined) {
                return { content: "–", className: "text-faint" };
            }
            const text = resultText(result);
            return {
                content: (
                    <Tagged tag={row.set.find((r) => r.solve === solve)?.tag}>
                        {droppedSolves(format, results).includes(solve)
                            ? `(${text})`
                            : text}
                    </Tagged>
                ),
                className: cn(result === DNF_VALUE && "text-destructive"),
            };
        };
        const tone = (row: CommentaryRow) => {
            const { id } = row.finalist;
            return cn(
                "relative cursor-pointer focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring hover:bg-hover",
                (row.third ?? row.first)?.chance === "out" &&
                    "text-muted-foreground",
                solving.includes(id) && "bg-primary-soft",
                selectedId === id && "bg-secondary"
            );
        };
        const name = (row: CommentaryRow, className: string) => (
            <button
                type="button"
                // Covers its row, so a tap anywhere on it counts
                className={cn(
                    "truncate text-left font-semibold after:absolute after:inset-0 focus-visible:outline-none",
                    className
                )}
                title={row.finalist.name}
                aria-pressed={selectedId === row.finalist.id}
                onClick={() => onSelect(row.finalist.id)}
            >
                {row.finalist.name}
            </button>
        );
        const settled = (row: CommentaryRow) =>
            toGo > 0 && (row.win === "sure" || row.podium === "sure") ? (
                <StatusBadge tone="success">
                    {row.win === "sure" ? "Wins" : "Podium"}
                </StatusBadge>
            ) : null;

        return (
            <Panel
                title={toGo === 0 ? "Final results" : "Results"}
                note="Select a name for targets and profile"
                action={
                    <SegmentedControl
                        label="Show for each solve"
                        value={shown}
                        onValueChange={setShown}
                        options={[
                            { value: "times", label: "Times" },
                            { value: "places", label: "Places" },
                        ]}
                    />
                }
            >
                <table className="hidden w-full table-fixed text-left text-sm @min-[770px]:table">
                    <thead>
                        <tr className="border-t text-xs text-muted-foreground [&>th]:py-2 [&>th]:font-semibold">
                            <th scope="col" className="w-13 pl-5">
                                #
                            </th>
                            <th scope="col" className="w-10">
                                <span className="sr-only">Moved</span>
                            </th>
                            <th scope="col" className="px-2">
                                Name
                            </th>
                            {slots.map((solve) => (
                                <th
                                    key={solve}
                                    scope="col"
                                    className="w-17 pl-1 pr-3 text-right @min-[880px]:w-19"
                                >
                                    <span className="sr-only">
                                        {shown === "places"
                                            ? "Place after solve "
                                            : "Solve "}
                                    </span>
                                    {solve + 1}
                                </th>
                            ))}
                            {!isSingle && (
                                <th
                                    scope="col"
                                    className="w-24 pl-1 pr-8 text-right"
                                >
                                    {averageLabel(format)}
                                </th>
                            )}
                            <th
                                scope="col"
                                className="w-22 pl-1 pr-8 text-right"
                            >
                                Best
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => (
                            <tr
                                key={row.finalist.id}
                                className={cn("h-11 border-t", tone(row))}
                            >
                                <td
                                    className={cn(
                                        "pl-5",
                                        isOnPodium(row.place) && "font-bold"
                                    )}
                                >
                                    {row.place ?? "–"}
                                </td>
                                <td>
                                    <Move moved={row.moved} />
                                </td>
                                <th
                                    scope="row"
                                    className="px-2 py-1 font-[inherit]"
                                >
                                    <span className="flex items-center gap-2">
                                        <Flag
                                            country={row.finalist.countryIso2}
                                        />
                                        {name(row, "min-w-0")}
                                        {settled(row)}
                                    </span>
                                    <Bounds
                                        row={row}
                                        format={format}
                                        className="mt-0.5 pl-6"
                                    />
                                </th>
                                {slots.map((solve) => {
                                    const cell = solveCell(row, solve);
                                    return (
                                        <td
                                            key={solve}
                                            className={cn(
                                                "whitespace-nowrap pl-1 pr-3 text-right tabular-nums",
                                                cell.className
                                            )}
                                        >
                                            {cell.content}
                                        </td>
                                    );
                                })}
                                {!isSingle && (
                                    <td className="pl-1 pr-8 text-right text-[15px] font-bold">
                                        <ResultValue row={row} type="average" />
                                    </td>
                                )}
                                <td
                                    className={cn(
                                        "pl-1 pr-8 text-right",
                                        isSingle && "text-[15px] font-bold"
                                    )}
                                >
                                    <ResultValue row={row} type="single" />
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <ol className="divide-y border-t @min-[770px]:hidden">
                    {rows.map((row) => (
                        <li
                            key={row.finalist.id}
                            className={cn("px-4 py-2", tone(row))}
                        >
                            <div className="flex items-center gap-2">
                                <span
                                    className={cn(
                                        "w-5 shrink-0",
                                        isOnPodium(row.place) && "font-bold"
                                    )}
                                >
                                    {row.place ?? "–"}
                                </span>
                                <Move
                                    moved={row.moved}
                                    className="w-7 shrink-0"
                                />
                                <Flag country={row.finalist.countryIso2} />
                                {name(row, "-my-3 min-h-11 min-w-0 flex-1")}
                                {settled(row)}
                                <span className="shrink-0 pr-6 text-right text-[15px] font-bold">
                                    <MainResult row={row} format={format} />
                                </span>
                            </div>
                            <Bounds
                                row={row}
                                format={format}
                                className="mt-1 pl-16"
                            />
                            <p className="mt-2 flex text-[13px] tabular-nums">
                                {slots.map((solve) => {
                                    const cell = solveCell(row, solve);
                                    return (
                                        <span
                                            key={solve}
                                            className={cn(
                                                "min-w-0 flex-1",
                                                cell.className
                                            )}
                                        >
                                            <span className="sr-only">
                                                {shown === "places"
                                                    ? "Place after solve "
                                                    : "Solve "}
                                                {solve + 1}:{" "}
                                            </span>
                                            {cell.content}
                                        </span>
                                    );
                                })}
                            </p>
                        </li>
                    ))}
                </ol>
                {toGo > 0 && !isSingle && (
                    <p className="border-t px-4 py-2 text-xs text-muted-foreground md:px-5">
                        ~ is the average so far. A time needed with ~ counts on
                        the others keeping theirs.
                    </p>
                )}
                {toGo > 0 && isSingle && (
                    <p className="border-t px-4 py-2 text-xs text-muted-foreground md:px-5">
                        A time needed with ~ counts on the others not improving.
                    </p>
                )}
            </Panel>
        );
    }
);

export default Ranking;
