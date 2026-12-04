import { useState } from "react";

import QuitCompetitorsModal from "@/Components/IntegratedLive/QuitCompetitorsModal";
import { Button } from "@/Components/ui/button";
import {
    useIntegratedLiveEnabled,
    useIntegratedLiveRounds,
} from "@/hooks/useIntegratedLiveRound";
import { QUIT_LABEL } from "@/hooks/useIntegratedLiveRoundActions";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { activityCodeToName } from "@/lib/activities";
import { integratedLiveRosterQuery, rosterStatus } from "@/lib/integratedLive";
import { IntegratedLiveRosterEntry } from "@/lib/interfaces";

interface RoundRosterProps {
    roundId: string;
}

const label = (entry: IntegratedLiveRosterEntry) =>
    entry.registrantId === null
        ? entry.name
        : `${entry.registrantId} ${entry.name}`;

/**
 * Everyone in the round as WCA Integrated Live Results has it: who isn't
 * double-checked yet, who has no attempts and can quit, and who has quit.
 * Empty unless results go there.
 */
const RoundRoster = ({ roundId }: RoundRosterProps) => {
    const enabled = useIntegratedLiveEnabled();
    const rounds = useIntegratedLiveRounds();
    const { data: roster } = useLiveQuery(integratedLiveRosterQuery(roundId), {
        enabled,
    });
    const [isQuitOpen, setIsQuitOpen] = useState(false);

    if (!enabled || !roster) return null;

    const isOpen = rounds?.find((r) => r.roundId === roundId)?.state === "open";
    const by = (status: ReturnType<typeof rosterStatus>) =>
        roster.filter((entry) => rosterStatus(entry) === status);
    const toCheck = by("toCheck");
    const noAttempts = by("noAttempts");
    const quit = by("quit");
    const checked = by("checked");

    const noAttemptIds = noAttempts.flatMap((e) =>
        e.registrantId === null ? [] : [e.registrantId]
    );

    return (
        <section
            aria-label={`Who's left in ${activityCodeToName(roundId)}`}
            className="flex flex-col gap-4 rounded-mobile-card border bg-card p-4 text-left text-sm md:rounded-2xl"
        >
            <p className="text-muted-foreground">
                {checked.length} double-checked · {toCheck.length} not
                double-checked · {noAttempts.length} without attempts ·{" "}
                {quit.length} quit
            </p>

            {toCheck.length > 0 && (
                <div className="flex flex-col gap-1.5">
                    <h4 className="font-semibold">Not double-checked yet</h4>
                    <ul className="flex flex-col gap-1">
                        {toCheck.map((entry) => (
                            <li key={entry.personId ?? entry.name}>
                                {label(entry)}{" "}
                                <span className="text-muted-foreground">
                                    ·{" "}
                                    {Math.max(
                                        entry.attempts,
                                        entry.wcaAttempts
                                    )}{" "}
                                    {Math.max(
                                        entry.attempts,
                                        entry.wcaAttempts
                                    ) === 1
                                        ? "attempt"
                                        : "attempts"}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {noAttempts.length > 0 && (
                <div className="flex flex-col gap-1.5">
                    <h4 className="font-semibold">No attempts</h4>
                    <p>{noAttempts.map(label).join(", ")}</p>
                    {isOpen && (
                        <Button
                            size="sm"
                            variant="outline"
                            className="w-fit"
                            onClick={() => setIsQuitOpen(true)}
                        >
                            {QUIT_LABEL}
                        </Button>
                    )}
                </div>
            )}

            {quit.length > 0 && (
                <div className="flex flex-col gap-1.5">
                    <h4 className="font-semibold">Quit</h4>
                    <p className="text-muted-foreground">
                        {quit.map(label).join(", ")}
                    </p>
                </div>
            )}
            <QuitCompetitorsModal
                isOpen={isQuitOpen}
                onClose={() => setIsQuitOpen(false)}
                roundId={roundId}
                initialIds={noAttemptIds}
            />
        </section>
    );
};

export default RoundRoster;
