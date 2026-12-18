import { useAtomValue } from "jotai";
import {
    Lock,
    LockOpen,
    Timer,
    TriangleAlert,
    UserMinus,
    UserX,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import ClearRoundModal from "@/Components/IntegratedLive/ClearRoundModal";
import QuitCompetitorsModal from "@/Components/IntegratedLive/QuitCompetitorsModal";
import RowActions from "@/Components/shared/RowActions";
import { StatusTone } from "@/Components/shared/status";
import { StatusBadge } from "@/Components/shared/StatusBadge";
import { Button } from "@/Components/ui/button";
import { Card } from "@/Components/ui/card";
import {
    QUIT_LABEL,
    useIntegratedLiveRoundActions,
} from "@/hooks/useIntegratedLiveRoundActions";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { activityCodeToName } from "@/lib/activities";
import { competitionAtom } from "@/lib/atoms";
import { getEventIconClass } from "@/lib/events";
import { integratedLiveBlockersQuery } from "@/lib/integratedLive";
import { IntegratedLiveNoShows, IntegratedLiveRound } from "@/lib/interfaces";
import { isDelegate } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import AddCompetitorToRoundModal from "@/Pages/Main/Results/Components/AddCompetitorToRoundModal";

const STATES: Record<string, { label: string; tone: StatusTone }> = {
    pending: { label: "Not open yet", tone: "neutral" },
    blocked: { label: "Too few competitors", tone: "warning" },
    ready: { label: "Ready to open", tone: "neutral" },
    open: { label: "Open", tone: "primary" },
    locked: { label: "Done", tone: "success" },
};

const isFirstRound = (roundId: string) => roundId.endsWith("-r1");

interface RoundCardProps {
    round: IntegratedLiveRound;
    /** Competitors who never came, once the round's groups have all run */
    noShows?: IntegratedLiveNoShows;
}

/** One round in WCA Integrated Live Results, with what can be done to it */
const RoundCard = ({ round, noShows }: RoundCardProps) => {
    const competition = useAtomValue(competitionAtom);
    const actions = useIntegratedLiveRoundActions(round.roundId);
    // Who the quit list starts with: no-shows, or nobody
    const [quitIds, setQuitIds] = useState<number[] | null>(null);
    const { roundId, state } = round;
    const name = activityCodeToName(roundId);
    const eventId = roundId.split("-")[0];
    const status = STATES[state] ?? { label: state, tone: "neutral" };
    const completed = round.completedCompetitors ?? 0;
    const total = round.totalCompetitors;
    const canClose = state === "open" && completed === 0;
    const { data: blockers } = useLiveQuery(
        integratedLiveBlockersQuery(roundId),
        { enabled: state === "ready" && !isFirstRound(roundId) }
    );
    const reasons =
        state === "pending"
            ? ["The WCA is waiting for the previous round to be complete"]
            : state === "blocked"
              ? [
                    `Too few competitors for this round (regulation 9m)${round.competitorCountNeeded ? `: needs ${round.competitorCountNeeded}` : ""}`,
                ]
              : state === "ready"
                ? (blockers ?? [])
                : [];
    const noShowIds = (noShows?.competitors ?? []).flatMap((c) =>
        c.registrantId === null ? [] : [c.registrantId]
    );
    const canQuit = state === "ready" || state === "open";
    const showResultsLink = !!competition?.useFkmTimeDevices && isDelegate();
    // Open, close and quit have their own buttons
    const menuItems = actions.items.filter(
        (item) =>
            item.onSelect !== actions.open &&
            item.onSelect !== actions.close &&
            item.label !== QUIT_LABEL
    );

    return (
        <Card className="flex flex-col gap-3 p-4 md:p-5">
            <div className="flex items-start gap-2">
                <span
                    aria-hidden
                    className={cn(
                        "cubing-icon mt-0.5 text-[17px]",
                        getEventIconClass(eventId)
                    )}
                />
                <h2 className="min-w-0 flex-1 font-semibold leading-tight">
                    {name}
                </h2>
                <StatusBadge tone={status.tone} withDot>
                    {status.label}
                </StatusBadge>
                <RowActions subject={name} items={menuItems} />
            </div>

            <div className="space-y-1 text-sm">
                {total !== undefined ? (
                    <p>
                        <span className="font-semibold tabular-nums">
                            {completed} of {total}
                        </span>{" "}
                        results entered
                    </p>
                ) : (
                    <p className="text-muted-foreground">No results yet</p>
                )}
                {(round.needsAttention ?? 0) > 0 && (
                    <p className="flex items-center gap-1.5 text-warning">
                        <TriangleAlert className="size-4" aria-hidden />
                        {round.needsAttention}{" "}
                        {round.needsAttention === 1
                            ? "result needs"
                            : "results need"}{" "}
                        attention
                    </p>
                )}
                {reasons.length > 0 && (
                    <ul className="list-disc pl-5 text-muted-foreground">
                        {reasons.map((reason) => (
                            <li key={reason}>{reason}</li>
                        ))}
                    </ul>
                )}
            </div>

            <div className="mt-auto flex flex-wrap gap-2">
                {state === "ready" && (
                    <Button size="sm" onClick={actions.open}>
                        <LockOpen />
                        {reasons.length > 0 ? "Open anyway" : "Open"}
                    </Button>
                )}
                {canClose && (
                    <Button size="sm" variant="outline" onClick={actions.close}>
                        <Lock />
                        Close
                    </Button>
                )}
                {noShowIds.length > 0 && (
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setQuitIds(noShowIds)}
                    >
                        <UserMinus />
                        Quit no-shows ({noShowIds.length})
                    </Button>
                )}
                {canQuit && (
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setQuitIds([])}
                    >
                        <UserX />
                        {QUIT_LABEL}
                    </Button>
                )}
                {showResultsLink && (
                    <Button size="sm" variant="ghost" asChild>
                        <Link to={`/results/round/${roundId}`}>
                            <Timer />
                            Results
                        </Link>
                    </Button>
                )}
            </div>

            <AddCompetitorToRoundModal
                isOpen={actions.isAddOpen}
                onClose={actions.closeAdd}
                roundId={roundId}
            />
            <ClearRoundModal
                isOpen={actions.isClearOpen}
                onClose={actions.closeClear}
                roundId={roundId}
            />
            <QuitCompetitorsModal
                isOpen={quitIds !== null}
                onClose={() => setQuitIds(null)}
                roundId={roundId}
                initialIds={quitIds ?? []}
            />
        </Card>
    );
};

export default RoundCard;
