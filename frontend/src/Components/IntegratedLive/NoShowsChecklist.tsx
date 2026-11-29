import { useState } from "react";

import { Button } from "@/Components/ui/button";
import { Checkbox } from "@/Components/ui/checkbox";
import { useToast } from "@/hooks/useToast";
import { activityCodeToName } from "@/lib/activities";
import {
    invalidateIntegratedLiveRounds,
    removeNoShows,
} from "@/lib/integratedLive";
import { IntegratedLiveNoShows } from "@/lib/interfaces";

interface NoShowsChecklistProps {
    round: IntegratedLiveNoShows;
    /** After they were removed */
    onRemoved?: () => void;
}

/**
 * A finished round's no-shows, everyone ticked: untick anyone allowed to
 * compete late, then remove the rest from the WCA's round (SPEC-006 section 4)
 */
const NoShowsChecklist = ({ round, onRemoved }: NoShowsChecklistProps) => {
    const { toast } = useToast();
    const [ticked, setTicked] = useState(
        () => new Set(round.competitors.map((c) => c.registrationId))
    );
    const [isRemoving, setIsRemoving] = useState(false);
    const name = activityCodeToName(round.roundId);

    const toggle = (registrationId: number) =>
        setTicked((previous) => {
            const next = new Set(previous);
            if (next.has(registrationId)) next.delete(registrationId);
            else next.add(registrationId);
            return next;
        });

    const remove = async () => {
        setIsRemoving(true);
        const { ok, message } = await removeNoShows(round.roundId, [...ticked]);
        setIsRemoving(false);
        toast(
            ok
                ? { title: message, variant: "success" }
                : {
                      title: `Couldn't remove them from ${name}`,
                      description: message,
                      variant: "destructive",
                  }
        );
        void invalidateIntegratedLiveRounds();
        if (ok) onRemoved?.();
    };

    return (
        <div className="space-y-2">
            <ul className="space-y-1">
                {round.competitors.map((competitor) => (
                    <li key={competitor.registrationId}>
                        <label className="flex items-center gap-2">
                            <Checkbox
                                checked={ticked.has(competitor.registrationId)}
                                onCheckedChange={() =>
                                    toggle(competitor.registrationId)
                                }
                            />
                            {competitor.name}
                        </label>
                    </li>
                ))}
            </ul>
            <Button
                size="sm"
                onClick={remove}
                disabled={ticked.size === 0 || isRemoving}
            >
                Remove from {name} in WCA Integrated Live Results
            </Button>
        </div>
    );
};

export default NoShowsChecklist;
