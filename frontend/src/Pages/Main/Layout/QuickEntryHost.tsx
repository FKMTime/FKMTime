import { useAtom } from "jotai";
import { useMemo } from "react";

import { useDelegateAccess } from "@/hooks/useDelegateAccess";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { quickEntryAtom } from "@/lib/atoms";
import { getGrantScopes, getQuickEntryRounds } from "@/lib/quickEntry";
import { roomsQuery } from "@/lib/rooms";

import QuickEnterAttemptModal, {
    QuickEntryRound,
} from "./QuickEnterAttemptModal";

/** Mounts the quick entry modal once for the header button and the FAB */
const QuickEntryHost = () => {
    const [quickEntry, setQuickEntry] = useAtom(quickEntryAtom);
    const access = useDelegateAccess();
    // A grantee enters only within their access; a delegate anywhere
    const scopes = useMemo(
        () => (access.isDelegate ? undefined : getGrantScopes(access.grants)),
        [access.isDelegate, access.grants]
    );
    // A round page outside the grantee's access falls back to their rounds
    const roundId =
        quickEntry.roundId && (!scopes || scopes.has(quickEntry.roundId))
            ? quickEntry.roundId
            : undefined;
    // The rounds running now, when entering without a round chosen
    const { data: rooms } = useLiveQuery(roomsQuery, {
        enabled: quickEntry.isOpen && !roundId,
    });
    const currentRounds: QuickEntryRound[] = useMemo(
        () =>
            getQuickEntryRounds(rooms ?? []).filter(
                (round) => !scopes || scopes.has(round.roundId)
            ),
        [rooms, scopes]
    );

    return (
        <QuickEnterAttemptModal
            // Remount per round so the form starts clean
            key={roundId ?? "current"}
            isOpen={quickEntry.isOpen}
            onClose={() => setQuickEntry({ isOpen: false })}
            roundId={roundId}
            roundOptions={currentRounds}
            scopes={scopes}
        />
    );
};

export default QuickEntryHost;
