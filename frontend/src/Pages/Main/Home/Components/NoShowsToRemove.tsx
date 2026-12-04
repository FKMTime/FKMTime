import { UserMinus } from "lucide-react";
import { useState } from "react";

import QuitCompetitorsModal from "@/Components/IntegratedLive/QuitCompetitorsModal";
import { Alert, AlertDescription, AlertTitle } from "@/Components/ui/alert";
import { Button } from "@/Components/ui/button";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { activityCodeToName } from "@/lib/activities";
import { integratedLiveNoShowsQuery } from "@/lib/integratedLive";
import { IntegratedLiveNoShows } from "@/lib/interfaces";

const RoundNoShows = ({ round }: { round: IntegratedLiveNoShows }) => {
    const name = activityCodeToName(round.roundId);
    const count = round.competitors.length;
    const [isQuitOpen, setIsQuitOpen] = useState(false);
    const ids = round.competitors.flatMap((c) =>
        c.registrantId === null ? [] : [c.registrantId]
    );

    return (
        <Alert variant="warning">
            <UserMinus />
            <AlertTitle>
                {count} {count === 1 ? "competitor" : "competitors"} didn't come
                to {name}
            </AlertTitle>
            <AlertDescription className="space-y-2">
                <p>
                    Until they quit, WCA Integrated Live Results keeps the next
                    round from opening. Nobody moves up in their place: the
                    round is over.
                </p>
                <Button size="sm" onClick={() => setIsQuitOpen(true)}>
                    Quit no-shows
                </Button>
            </AlertDescription>
            <QuitCompetitorsModal
                isOpen={isQuitOpen}
                onClose={() => setIsQuitOpen(false)}
                roundId={round.roundId}
                initialIds={ids}
            />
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
