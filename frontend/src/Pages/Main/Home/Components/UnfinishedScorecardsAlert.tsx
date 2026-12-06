import { ClipboardList } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router-dom";

import { Alert, AlertDescription, AlertTitle } from "@/Components/ui/alert";
import { Button } from "@/Components/ui/button";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { activityCodeToName } from "@/lib/activities";
import { roundsWithUnfinishedScorecardsQuery } from "@/lib/results";

const REFETCH_INTERVAL_MS = 60_000;

interface UnfinishedScorecardsAlertProps {
    /** Changes whenever a room's groups do: a round may just have ended */
    groupsKey: string;
}

/**
 * Rounds whose groups are all over that still have scorecards with attempts
 * missing (SPEC-020). They can't be fully double-checked until filled.
 */
const UnfinishedScorecardsAlert = ({
    groupsKey,
}: UnfinishedScorecardsAlertProps) => {
    // Home doesn't join a finished round's results room, so a fill made
    // elsewhere shows on the next refetch
    const { data: rounds, refetch } = useLiveQuery(
        roundsWithUnfinishedScorecardsQuery,
        { refetchInterval: REFETCH_INTERVAL_MS }
    );
    useEffect(() => {
        void refetch();
    }, [groupsKey, refetch]);

    if (!rounds || rounds.length === 0) return null;
    return (
        <>
            {rounds.map(({ roundId, count }) => (
                <Alert key={roundId} variant="warning">
                    <ClipboardList />
                    <AlertTitle>
                        {count} {count === 1 ? "scorecard" : "scorecards"} in{" "}
                        {activityCodeToName(roundId)}{" "}
                        {count === 1 ? "isn't" : "aren't"} finished
                    </AlertTitle>
                    <AlertDescription className="space-y-2">
                        <p>
                            The round is over, but{" "}
                            {count === 1
                                ? "this competitor"
                                : "these competitors"}{" "}
                            didn't do every attempt. Fill the rest with DNS in
                            double check once you're sure they won't continue.
                        </p>
                        <Button size="sm" asChild>
                            <Link to={`/results/round/${roundId}/double-check`}>
                                Open double check
                            </Link>
                        </Button>
                    </AlertDescription>
                </Alert>
            ))}
        </>
    );
};

export default UnfinishedScorecardsAlert;
