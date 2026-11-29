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
import NoShowsChecklist from "@/Components/IntegratedLive/NoShowsChecklist";
import WithdrawFromRoundModal from "@/Components/IntegratedLive/WithdrawFromRoundModal";
import { Modal } from "@/Components/Modal";
import RowActions from "@/Components/shared/RowActions";
import { StatusTone } from "@/Components/shared/status";
import { StatusBadge } from "@/Components/shared/StatusBadge";
import { Button } from "@/Components/ui/button";
import { Card } from "@/Components/ui/card";
import { useIntegratedLiveRoundActions } from "@/hooks/useIntegratedLiveRoundActions";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { activityCodeToName } from "@/lib/activities";
import { competitionAtom } from "@/lib/atoms";
import { getEventIconClass } from "@/lib/events";
import { integratedLiveBlockersQuery } from "@/lib/integratedLive";
import { IntegratedLiveNoShows, IntegratedLiveRound } from "@/lib/interfaces";
import { isDelegate } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import AddCompetitorToRoundModal from "@/Pages/Main/Results/Components/AddCompetitorToRoundModal";

import ChooseWithdrawingModal from "./ChooseWithdrawingModal";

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
    const [isNoShowsOpen, setIsNoShowsOpen] = useState(false);
    const [isChoosingWithdrawing, setIsChoosingWithdrawing] = useState(false);
    const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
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
                ? blockers ?? []
                : [];
    const noShowCount = noShows?.competitors.length ?? 0;
    // A later round's competitor gives up their place (Regulation 9p3)
    const canWithdraw =
        !isFirstRound(roundId) && (state === "ready" || state === "open");
    const showResultsLink = !!competition?.useFkmTimeDevices && isDelegate();
    // Open and close have their own buttons
    const menuItems = actions.items.filter(
        (item) =>
            item.onSelect !== actions.open && item.onSelect !== actions.close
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
                {noShowCount > 0 && (
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setIsNoShowsOpen(true)}
                    >
                        <UserMinus />
                        Remove no-shows ({noShowCount})
                    </Button>
                )}
                {canWithdraw && (
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setIsChoosingWithdrawing(true)}
                    >
                        <UserX />
                        Withdraw competitor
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

            {noShows && (
                <Modal
                    isOpen={isNoShowsOpen}
                    onClose={() => setIsNoShowsOpen(false)}
                    title={`Who didn't come to ${name}?`}
                >
                    <div className="space-y-3 text-sm">
                        <p>
                            Untick anyone allowed to compete late. Nobody moves
                            up in their place: the round is over.
                        </p>
                        <NoShowsChecklist
                            // A fresh list brings everyone ticked again
                            key={noShows.competitors
                                .map((c) => c.registrationId)
                                .join()}
                            round={noShows}
                            onRemoved={() => setIsNoShowsOpen(false)}
                        />
                    </div>
                </Modal>
            )}
            <ChooseWithdrawingModal
                isOpen={isChoosingWithdrawing}
                onClose={() => setIsChoosingWithdrawing(false)}
                roundId={roundId}
                onChosen={(personId) => {
                    setIsChoosingWithdrawing(false);
                    setWithdrawingId(personId);
                }}
            />
            {withdrawingId && (
                <WithdrawFromRoundModal
                    key={withdrawingId}
                    isOpen
                    onClose={() => setWithdrawingId(null)}
                    roundId={roundId}
                    personId={withdrawingId}
                />
            )}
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
        </Card>
    );
};

export default RoundCard;
