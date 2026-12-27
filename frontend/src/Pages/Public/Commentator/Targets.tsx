import { StatusBadge } from "@/Components/shared/StatusBadge";
import { Need, needsPersonalBest } from "@/lib/commentary";
import { CommentaryRow, isSingleFormat } from "@/lib/commentaryRound";
import { needText, RECORD_NAMES } from "@/lib/commentaryText";
import { solveSlots } from "@/lib/liveForecast";

import { Chance } from "./parts";

const RecordTime = ({ need }: { need: Need | null }) => {
    if (!need) {
        return (
            <span className="text-muted-foreground">
                <span aria-hidden>–</span>
                <span className="sr-only">Unavailable</span>
            </span>
        );
    }
    if (need.kind === "none") {
        return <span className="text-muted-foreground">Out</span>;
    }
    if (need.kind === "sure") {
        return <StatusBadge tone="success">Sure</StatusBadge>;
    }
    return (
        <b className="whitespace-nowrap font-semibold">
            {need.kind === "time" && "≤ "}
            {needText(need, false)}
        </b>
    );
};

/** Everything the selected competitor's next solve can bring */
const Targets = ({ row, format }: { row: CommentaryRow; format: string }) => {
    const { finalist, first, second, third, records } = row;
    const slots = solveSlots(format);
    const next = finalist.results.length + 1;
    const isLastSolve = next === slots;
    const showAverage = isLastSolve && !isSingleFormat(format);
    const places = [
        { label: "1st", target: first },
        { label: "Top 2", target: second },
        { label: "Top 3", target: third },
    ].flatMap(({ label, target }) => (target ? [{ label, target }] : []));
    const allNeedPersonalBest =
        places.length > 1 &&
        places.every(
            ({ target: { chance, need } }) =>
                chance === "open" &&
                need !== null &&
                needsPersonalBest(finalist, need)
        );
    const dependsOnOthers = places.some(
        ({ target: { chance, need, isProjected } }) =>
            chance === "open" && need?.kind === "time" && isProjected
    );
    return (
        <div className="px-4 pb-3 md:px-5">
            <h3 className="mb-2 text-sm font-semibold">
                Place targets on solve {next} of {slots}
            </h3>
            <dl className="flex divide-x tabular-nums">
                {places.map(({ label, target }) => (
                    <div
                        key={label}
                        className="flex flex-1 flex-col items-center text-center"
                    >
                        <dt className="text-xs text-muted-foreground">
                            {label}
                        </dt>
                        <dd className="mt-1">
                            <Chance
                                row={row}
                                target={target}
                                showPersonalBest={!allNeedPersonalBest}
                            />
                        </dd>
                    </div>
                ))}
            </dl>
            {allNeedPersonalBest && (
                <p className="mt-2 text-xs text-muted-foreground">
                    {places.length === 3 ? "All three" : "Both"} places require
                    a PR single.
                </p>
            )}
            {dependsOnOthers && (
                <p className="mt-2 text-xs text-muted-foreground">
                    ~ depends on the other results.
                </p>
            )}
            {!isLastSolve && (
                <p className="mt-2 text-xs text-muted-foreground">
                    Place {isSingleFormat(format) ? "" : "and average "}targets
                    appear before the last solve.
                </p>
            )}
            <table className="mt-3 w-full text-right text-sm tabular-nums">
                <caption className="border-t pt-2 text-left font-semibold">
                    Time needed on this solve for a record
                </caption>
                <thead className="text-xs text-muted-foreground">
                    <tr>
                        <th
                            scope="col"
                            className="py-2 text-left font-semibold"
                        >
                            Record
                        </th>
                        <th scope="col" className="font-semibold">
                            For single
                        </th>
                        {showAverage && (
                            <th scope="col" className="font-semibold">
                                For average
                            </th>
                        )}
                    </tr>
                </thead>
                <tbody>
                    {[...records].reverse().map(({ tag, single, average }) => (
                        <tr key={tag} className="border-t border-border/60">
                            <th
                                scope="row"
                                className="py-1 text-left font-medium"
                            >
                                <span className="inline-block w-9 font-bold">
                                    {tag}
                                </span>
                                <span className="text-muted-foreground">
                                    {RECORD_NAMES[tag]}
                                </span>
                            </th>
                            <td>
                                <RecordTime need={single} />
                            </td>
                            {showAverage && (
                                <td>
                                    <RecordTime need={average} />
                                </td>
                            )}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
};

export default Targets;
