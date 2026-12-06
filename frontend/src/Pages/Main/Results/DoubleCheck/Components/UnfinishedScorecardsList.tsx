import { Link } from "react-router-dom";

import { Button } from "@/Components/ui/button";
import { UnfinishedScorecard } from "@/lib/interfaces";

import { isFillable, progressLabel, REASON_LABELS } from "./unfinishedLabels";

interface UnfinishedScorecardsListProps {
    scorecards: UnfinishedScorecard[];
    /** Opens the bulk confirmation; left out, the list is read-only */
    onFillAll?: () => void;
}

/** Scorecards with attempts still missing, and why (SPEC-020) */
const UnfinishedScorecardsList = ({
    scorecards,
    onFillAll,
}: UnfinishedScorecardsListProps) => {
    if (scorecards.length === 0) return null;
    const anyFillable = scorecards.some((s) => isFillable(s.reason));
    return (
        <section
            aria-label="Not finished"
            className="flex flex-col gap-1.5 text-left text-sm"
        >
            <h4 className="font-semibold">Not finished</h4>
            <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto">
                {scorecards.map((scorecard) => (
                    <li key={scorecard.id}>
                        <Link
                            to={`/results/${scorecard.id}`}
                            className="hover:underline"
                        >
                            {scorecard.person.registrantId}{" "}
                            {scorecard.person.name}
                        </Link>{" "}
                        <span className="text-muted-foreground">
                            · {progressLabel(scorecard)} ·{" "}
                            {REASON_LABELS[scorecard.reason]}
                        </span>
                    </li>
                ))}
            </ul>
            {onFillAll && anyFillable && (
                <Button
                    size="sm"
                    variant="outline"
                    className="w-fit"
                    onClick={onFillAll}
                >
                    DNS the rest…
                </Button>
            )}
        </section>
    );
};

export default UnfinishedScorecardsList;
