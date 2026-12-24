import { useAtomValue } from "jotai";
import { ListChecks } from "lucide-react";

import EmptyState from "@/Components/shared/EmptyState";
import RequestError from "@/Components/shared/RequestError";
import SectionLoading from "@/Components/shared/SectionLoading";
import { useIntegratedLiveEnabled } from "@/hooks/useIntegratedLiveRound";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { competitionAtom } from "@/lib/atoms";
import {
    INTEGRATED_LIVE_REFRESH,
    integratedLiveNoShowsQuery,
    integratedLiveRoundsQuery,
} from "@/lib/integratedLive";

import IntegratedLiveConnectionAlert from "../Home/Components/IntegratedLiveConnectionAlert";
import RoundCard from "./Components/RoundCard";

/**
 * Every round in WCA Integrated Live Results at a glance: how far its results
 * are, opening and closing it, and removing its no-shows (SPEC-006 section 4)
 */
const Rounds = () => {
    const competition = useAtomValue(competitionAtom);
    const enabled = useIntegratedLiveEnabled();
    const {
        data: rounds,
        isError,
        refetch,
    } = useLiveQuery(integratedLiveRoundsQuery, {
        enabled,
        refetchInterval: enabled ? INTEGRATED_LIVE_REFRESH : undefined,
    });
    const { data: noShows } = useLiveQuery(integratedLiveNoShowsQuery, {
        enabled,
    });

    if (
        !enabled &&
        competition?.officialResultsDestination === "WCA_INTEGRATED_LIVE"
    ) {
        return (
            <div className="flex flex-col gap-4">
                <IntegratedLiveConnectionAlert competition={competition} />
                <EmptyState icon={<ListChecks />}>
                    Rounds are listed here once a WCA account is connected.
                </EmptyState>
            </div>
        );
    }
    if (!enabled) {
        return (
            <EmptyState icon={<ListChecks />}>
                Rounds are listed here while results go to WCA Integrated Live
                Results.
            </EmptyState>
        );
    }
    if (isError && !rounds) {
        return <RequestError onRetry={() => void refetch()} />;
    }
    if (!rounds) return <SectionLoading label="Loading rounds" />;
    if (rounds.length === 0) {
        return (
            <EmptyState icon={<ListChecks />}>
                WCA Integrated Live Results has no rounds for this competition.
            </EmptyState>
        );
    }

    return (
        <>
            {isError && <RequestError hasData onRetry={() => void refetch()} />}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {rounds.map((round) => (
                    <RoundCard
                        key={round.roundId}
                        round={round}
                        noShows={noShows?.find(
                            (n) => n.roundId === round.roundId
                        )}
                    />
                ))}
            </div>
        </>
    );
};

export default Rounds;
