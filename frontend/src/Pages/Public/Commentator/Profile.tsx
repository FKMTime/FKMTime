import { ChevronDown } from "lucide-react";
import { RefObject, useId, useState } from "react";

import SegmentedControl from "@/Components/shared/SegmentedControl";
import { Button } from "@/Components/ui/button";
import {
    CommentaryRow,
    CommentaryView,
    isSingleFormat,
} from "@/lib/commentaryRound";
import { averageLabel, ordinal, resultText } from "@/lib/commentaryText";
import { getEventName } from "@/lib/events";
import { cn } from "@/lib/utils";

import { Flag, MainResult } from "./parts";
import Targets from "./Targets";

/** Room for the profile beside the table, so it starts open */
const WIDE = "(min-width: 1240px)";

const CareerTotals = ({
    career,
}: Pick<CommentaryRow["finalist"], "career">) => {
    if (!career) {
        return (
            <p className="mt-2 text-sm text-muted-foreground">
                Career totals unavailable
            </p>
        );
    }
    const { records, competitions, podiums } = career;
    const counts = [
        ["National", records.national],
        ["Continental", records.continental],
        ["World", records.world],
    ] as const;
    return (
        <>
            <dl className="my-3 grid grid-cols-3 divide-x text-center">
                {counts.map(([label, count]) => (
                    <div key={label} className="flex flex-col-reverse">
                        <dt className="text-xs text-muted-foreground">
                            {label}
                        </dt>
                        <dd className="text-xl font-bold tabular-nums">
                            {count}
                        </dd>
                    </div>
                ))}
            </dl>
            <p className="border-t pt-3 text-sm">
                {competitions}{" "}
                {competitions === 1 ? "competition" : "competitions"}, {podiums}{" "}
                {podiums === 1 ? "podium" : "podiums"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
                As of the start of this competition
            </p>
        </>
    );
};

interface ProfileProps {
    view: CommentaryView;
    row: CommentaryRow;
    /** Chosen in the table, so it no longer follows the live solve */
    isPicked: boolean;
    onReset: () => void;
    hasLiveSolve: boolean;
    panelRef: RefObject<HTMLElement | null>;
}

/** The live competitor's profile, or the chosen one's targets and profile */
const Profile = ({
    view,
    row,
    isPicked,
    onReset,
    hasLiveSolve,
    panelRef,
}: ProfileProps) => {
    const { finalist } = row;
    const { format, id } = view.round;
    const [isExpanded, setIsExpanded] = useState(
        () => window.matchMedia(WIDE).matches
    );
    const [tab, setTab] = useState<"targets" | "profile">("targets");
    const careerId = useId();
    const isOpen = isExpanded || isPicked;
    const hasTabs = isPicked && !row.isDone;
    const showTargets = hasTabs && tab === "targets";
    return (
        <section
            ref={panelRef}
            aria-label={isPicked ? finalist.name : "Competitor profile"}
            tabIndex={-1}
            className="scroll-mt-20 overflow-hidden rounded-mobile-card border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring md:rounded-2xl"
        >
            <div className="flex items-center justify-between gap-2 px-4 md:px-5">
                {isPicked ? (
                    <>
                        <h2 className="flex min-h-14 min-w-0 items-center gap-2 text-base font-bold [overflow-wrap:anywhere]">
                            <Flag country={finalist.countryIso2} />
                            {finalist.name}
                        </h2>
                        <Button
                            size="sm"
                            variant="outline"
                            className="shrink-0"
                            onClick={onReset}
                        >
                            {hasLiveSolve ? "Back to live" : "Close"}
                        </Button>
                    </>
                ) : (
                    <h2 className="w-full">
                        <button
                            type="button"
                            className="flex min-h-12 w-full items-center gap-2 rounded-md text-left font-bold focus-visible:outline-2 focus-visible:outline-ring"
                            aria-expanded={isOpen}
                            aria-controls={careerId}
                            onClick={() => setIsExpanded(!isOpen)}
                        >
                            <Flag country={finalist.countryIso2} />
                            <span className="min-w-0 flex-1 truncate">
                                {finalist.name}
                            </span>
                            <span className="text-sm font-normal text-muted-foreground">
                                Profile
                            </span>
                            <ChevronDown
                                aria-hidden
                                className={cn("size-4", isOpen && "rotate-180")}
                            />
                        </button>
                    </h2>
                )}
            </div>
            {hasTabs && (
                <div className="px-4 pb-3 md:px-5">
                    <SegmentedControl
                        label="Competitor details"
                        fullWidth
                        value={tab}
                        onValueChange={setTab}
                        options={[
                            { value: "targets", label: "Targets" },
                            { value: "profile", label: "Profile" },
                        ]}
                    />
                </div>
            )}
            {showTargets && <Targets row={row} format={format} />}
            {isPicked && row.isDone && (
                <p className="border-t bg-secondary/40 px-4 py-3 text-sm md:px-5">
                    Finished
                    {row.place !== null &&
                        `, ${ordinal(row.place)}${view.toGo === 0 ? "" : " for now"}`}{" "}
                    with{" "}
                    {isSingleFormat(format)
                        ? "best"
                        : averageLabel(format).toLowerCase()}{" "}
                    <b>
                        <MainResult row={row} format={format} />
                    </b>
                </p>
            )}
            <div
                id={careerId}
                hidden={!isOpen || showTargets}
                className="border-t px-4 py-3 md:px-5"
            >
                <h3 className="text-sm font-semibold">
                    Personal bests in {getEventName(id.split("-")[0])}
                </h3>
                <dl className="mt-1 flex gap-x-6 text-sm tabular-nums">
                    <div className="flex gap-2">
                        <dt className="text-muted-foreground">Single</dt>
                        <dd className="font-bold">
                            {resultText(finalist.personalBest.single)}
                        </dd>
                    </div>
                    {!isSingleFormat(format) && (
                        <div className="flex gap-2">
                            <dt className="text-muted-foreground">Average</dt>
                            <dd className="font-bold">
                                {resultText(finalist.personalBest.average)}
                            </dd>
                        </div>
                    )}
                </dl>
                <div className="mt-3 border-t pt-3">
                    <h3 className="text-sm font-semibold">
                        Records set across all events
                    </h3>
                    <CareerTotals career={finalist.career} />
                </div>
            </div>
        </section>
    );
};

export default Profile;
