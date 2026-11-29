import { UserMinus } from "lucide-react";

import NoShowsChecklist from "@/Components/IntegratedLive/NoShowsChecklist";
import { Alert, AlertDescription, AlertTitle } from "@/Components/ui/alert";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { activityCodeToName } from "@/lib/activities";
import { integratedLiveNoShowsQuery } from "@/lib/integratedLive";
import { IntegratedLiveNoShows } from "@/lib/interfaces";

const RoundNoShows = ({ round }: { round: IntegratedLiveNoShows }) => {
    const name = activityCodeToName(round.roundId);
    const count = round.competitors.length;

    return (
        <Alert variant="warning">
            <UserMinus />
            <AlertTitle>
                {count} {count === 1 ? "competitor" : "competitors"} didn't come
                to {name}
            </AlertTitle>
            <AlertDescription className="space-y-2">
                <p>
                    Until they're removed, WCA Integrated Live Results keeps the
                    next round from opening. Nobody moves up in their place: the
                    round is over.
                </p>
                <NoShowsChecklist round={round} />
            </AlertDescription>
        </Alert>
    );
};

/** Finished rounds with competitors who never came (SPEC-006 section 4) */
const NoShowsToRemove = () => {
    const { data: rounds } = useLiveQuery(integratedLiveNoShowsQuery);
    if (!rounds || rounds.length === 0) return null;
    return (
        <>
            {rounds.map((round) => (
                <RoundNoShows key={round.roundId} round={round} />
            ))}
        </>
    );
};

export default NoShowsToRemove;
