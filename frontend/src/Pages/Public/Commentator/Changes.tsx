import { memo, useMemo } from "react";

import {
    EnteredResult,
    Finalist,
    getChanges,
    ResultChange,
} from "@/lib/commentary";
import { CommentaryView } from "@/lib/commentaryRound";
import { joinNames, ordinal, resultText } from "@/lib/commentaryText";
import { cn } from "@/lib/utils";

import { Panel, Tagged } from "./parts";

const moveText = ({ from, to }: ResultChange) => {
    if (to === null) return "";
    if (from === null) return `starts ${ordinal(to)}`;
    if (from === to) return `stays ${ordinal(to)}`;
    return `${from > to ? "up" : "down"} from ${ordinal(from)} to ${ordinal(to)}`;
};

const settledNotes = ({ settled }: ResultChange) => {
    const note = (people: Finalist[], text: string) =>
        people.length > 0
            ? [`${joinNames(people.map((p) => p.name))} ${text}`]
            : [];
    return [
        ...note(
            settled.sureToWin,
            settled.sureToWin.length === 1
                ? "is sure of the win"
                : "are sure of the win"
        ),
        ...note(
            settled.surePodium,
            settled.surePodium.length === 1
                ? "is sure of the podium"
                : "are sure of the podium"
        ),
        ...note(settled.outOfWin, "can no longer win"),
        ...note(settled.outOfPodium, "can no longer reach the podium"),
    ];
};

interface ChangesProps {
    view: CommentaryView;
    entries: EnteredResult[];
    count: number;
}

/** What each of the latest results changed, newest first */
const Changes = memo(({ view, entries, count }: ChangesProps) => {
    const { round, rows } = view;
    const changes = useMemo(
        () => getChanges(round, entries, count),
        [round, entries, count]
    );
    return (
        <Panel title="What changed" note="Newest first">
            {changes.length === 0 ? (
                <p className="border-t px-4 py-4 text-sm text-muted-foreground md:px-5">
                    Nothing yet. The first result shows here.
                </p>
            ) : (
                <ol aria-live="polite" className="divide-y border-t">
                    {changes.map((change, index) => {
                        const { finalist, solve, entry } = change;
                        const set = rows.find(
                            (row) => row.finalist.id === finalist.id
                        )?.set;
                        const tag = set?.find(
                            (r) => r.solve === solve - 1
                        )?.tag;
                        const isLast =
                            solve ===
                            round.finalists.find((f) => f.id === finalist.id)
                                ?.results.length;
                        const averageTag = isLast
                            ? set?.find((r) => r.type === "average")?.tag
                            : undefined;
                        return (
                            <li
                                key={entries.length - index}
                                className="flex gap-8 px-4 py-2.5 md:px-5"
                            >
                                <span
                                    className={cn(
                                        "w-14 shrink-0 text-right text-base font-bold",
                                        entry.result < 0 && "text-destructive"
                                    )}
                                >
                                    <Tagged tag={tag}>
                                        {resultText(entry.result)}
                                    </Tagged>
                                </span>
                                <div className="min-w-0 flex-1 text-sm">
                                    <p className="leading-6">
                                        <span className="font-semibold">
                                            {finalist.name}
                                        </span>{" "}
                                        <span className="text-muted-foreground">
                                            {moveText(change)}
                                        </span>
                                        {averageTag && (
                                            <span className="ml-2 whitespace-nowrap">
                                                Avg{" "}
                                                <b>
                                                    <Tagged tag={averageTag}>
                                                        {resultText(
                                                            change.average
                                                        )}
                                                    </Tagged>
                                                </b>
                                            </span>
                                        )}
                                    </p>
                                    {settledNotes(change).map((note) => (
                                        <p
                                            key={note}
                                            className="text-[13px] text-muted-foreground"
                                        >
                                            {note}.
                                        </p>
                                    ))}
                                </div>
                            </li>
                        );
                    })}
                </ol>
            )}
        </Panel>
    );
});

export default Changes;
