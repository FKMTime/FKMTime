import { Link } from "react-router-dom";

import { Button } from "@/Components/ui/button";
import { UnfinishedScorecard } from "@/lib/interfaces";

import { isFillable, progressLabel, REASON_LABELS } from "./unfinishedLabels";

interface UnfinishedScorecardsListProps {
    scorecards: UnfinishedScorecard[];
    /** Opens the bulk confirmation */
    onFillAll: () => void;
}

/**
 * Scorecards with attempts but not finished, why, and "DNS the rest…" for
 * them (SPEC-020). Competitors with no attempts are in Missing competitors.
 */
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
            {anyFillable && (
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
