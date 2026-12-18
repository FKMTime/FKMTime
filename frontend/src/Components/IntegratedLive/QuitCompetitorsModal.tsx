import { useEffect, useState } from "react";

import CompetitorPicker, {
    PickableCompetitor,
} from "@/Components/IntegratedLive/CompetitorPicker";
import GroupPlacement from "@/Components/IntegratedLive/GroupPlacement";
import { Modal } from "@/Components/Modal";
import ModalActions from "@/Components/ModalActions";
import { Button } from "@/Components/ui/button";
import { useDialogError } from "@/hooks/useDialogError";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useToast } from "@/hooks/useToast";
import { activityCodeToName } from "@/lib/activities";
import {
    integratedLiveRosterQuery,
    integratedLiveRoundsQuery,
    invalidateIntegratedLiveRounds,
    openIntegratedLiveRound,
    previewWithdrawal,
    quitIntegratedLiveCompetitors,
    rosterStatus,
    withdrawFromRound,
} from "@/lib/integratedLive";
import {
    IntegratedLiveNextInLine,
    IntegratedLiveWithdrawalPreview,
    IntegratedLiveWithdrawalResult,
} from "@/lib/interfaces";

interface QuitCompetitorsModalProps {
    isOpen: boolean;
    onClose: () => void;
    roundId: string;
    /** Registrant IDs already on the list when it opens */
    initialIds?: number[];
}

const PROBLEMS = {
    quit: "Already quit",
    toCheck: "Has attempts",
    checked: "Has attempts",
    noAttempts: null,
} as const;

const names = (people: IntegratedLiveNextInLine[]) =>
    people
        .map((p) => p.name ?? `registration ${p.registrationId}`)
        .join(" and ");

/**
 * Quits competitors from a round in WCA Integrated Live Results: everyone
 * picked at once, nobody moving up. One competitor quitting a later round is
 * the exception (Regulation 9p3): the WCA says who is next in line, and the
 * person chooses whether they advance. FKMTime never picks for them.
 */
const QuitCompetitorsModal = ({
    isOpen,
    onClose,
    roundId,
    initialIds = [],
}: QuitCompetitorsModalProps) => {
    const [error, setError] = useDialogError(isOpen);
    const { toast } = useToast();
    // Only opened where results go to the WCA, so no gate of its own
    const { data: rounds } = useLiveQuery(integratedLiveRoundsQuery, {
        enabled: isOpen,
    });
    const state = rounds?.find((r) => r.roundId === roundId)?.state;
    const isRoundOpen = state === "open";
    const { data: roster } = useLiveQuery(integratedLiveRosterQuery(roundId), {
        enabled: isOpen && isRoundOpen,
    });
    const [picked, setPicked] = useState<number[]>(initialIds);
    const [wasOpen, setWasOpen] = useState(isOpen);
    const [preview, setPreview] =
        useState<IntegratedLiveWithdrawalPreview | null>(null);
    const [done, setDone] = useState<IntegratedLiveWithdrawalResult | null>(
        null
    );
    const [isBusy, setIsBusy] = useState(false);
    const name = activityCodeToName(roundId);
    const isFirstRound = roundId.endsWith("-r1");

    // Each opening starts from the list it was opened with
    if (isOpen !== wasOpen) {
        setWasOpen(isOpen);
        if (isOpen) {
            setPicked(initialIds);
            setDone(null);
        }
    }

    const competitors: PickableCompetitor[] = (roster ?? []).flatMap((entry) =>
        entry.registrantId === null
            ? []
            : [
                  {
                      registrantId: entry.registrantId,
                      name: entry.name,
                      problem: PROBLEMS[rosterStatus(entry)],
                  },
              ]
    );
    const pickedCompetitors = picked.map((id) =>
        competitors.find((c) => c.registrantId === id)
    );
    const canQuit =
        !!roster &&
        picked.length > 0 &&
        pickedCompetitors.every((c) => c && !c.problem);

    // One competitor leaving a later round may free a place (9p3)
    const singlePersonId =
        !isFirstRound && picked.length === 1 && canQuit
            ? (roster?.find((e) => e.registrantId === picked[0])?.personId ??
              null)
            : null;
    useEffect(() => {
        if (!singlePersonId) return;
        let cancelled = false;
        previewWithdrawal(roundId, singlePersonId).then((loaded) => {
            if (!cancelled) setPreview(loaded);
        });
        return () => {
            cancelled = true;
            setPreview(null);
        };
    }, [roundId, singlePersonId]);
    const next = singlePersonId && preview?.ok ? (preview.next ?? []) : [];

    const finish = (message: string) => {
        void invalidateIntegratedLiveRounds();
        toast({ title: message, variant: "success" });
        onClose();
    };

    const quitAll = async () => {
        setIsBusy(true);
        const result = await quitIntegratedLiveCompetitors(roundId, picked);
        setIsBusy(false);
        if (!result.ok) {
            void invalidateIntegratedLiveRounds();
            setError(
                [
                    result.message,
                    ...result.refused.map(
                        (r) => `${r.registrantId}: ${r.reason}`
                    ),
                ].join(". ")
            );
            return;
        }
        finish(result.message);
    };

    const quitOne = async (advancing: IntegratedLiveNextInLine[]) => {
        if (!singlePersonId) return;
        setIsBusy(true);
        const result = await withdrawFromRound(
            roundId,
            singlePersonId,
            advancing.map((p) => p.registrationId)
        );
        setIsBusy(false);
        if (result.changed && preview) {
            // Never send a replacement the person didn't see
            setPreview({ ...preview, next: result.next ?? [] });
            setError("Who is next in line changed. Choose again.");
            return;
        }
        if (!result.ok) {
            setError(result.message);
            return;
        }
        if ((result.replacements ?? []).length === 0) {
            finish(result.message);
            return;
        }
        void invalidateIntegratedLiveRounds();
        setDone(result);
    };

    const openRound = async () => {
        setIsBusy(true);
        const { ok, message } = await openIntegratedLiveRound(roundId);
        setIsBusy(false);
        if (!ok) setError(message);
        void invalidateIntegratedLiveRounds();
    };

    const quitLabel =
        picked.length > 1 ? `Quit ${picked.length} competitors` : "Quit";

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={`Quit competitors from ${name}`}
            error={error}
        >
            <div className="flex flex-col gap-3 text-sm">
                {done ? (
                    <>
                        <p>{done.message}.</p>
                        {(done.replacements ?? []).map((replacement) => (
                            <GroupPlacement
                                key={replacement.personId}
                                roundId={roundId}
                                personId={replacement.personId}
                                name={replacement.name}
                                suggestedGroupId={replacement.suggestedGroupId}
                            />
                        ))}
                        <ModalActions>
                            <Button variant="outline" onClick={onClose}>
                                Done
                            </Button>
                        </ModalActions>
                    </>
                ) : !isRoundOpen ? (
                    <>
                        <p>
                            {name} isn't open in WCA Integrated Live Results
                            yet, and the WCA only knows who is in it once it is
                            open.
                        </p>
                        {state === "ready" && (
                            <>
                                <p className="text-muted-foreground">
                                    {isFirstRound
                                        ? "Opening a first round changes no other round."
                                        : "Opening it locks the round before it: corrections there will no longer change who advances."}
                                </p>
                                <ModalActions>
                                    <Button
                                        onClick={openRound}
                                        disabled={isBusy}
                                    >
                                        Open {name} first
                                    </Button>
                                </ModalActions>
                            </>
                        )}
                    </>
                ) : (
                    <>
                        <CompetitorPicker
                            competitors={competitors}
                            value={picked}
                            onChange={(ids) => {
                                setPicked(ids);
                                setError("");
                            }}
                            autoFocus
                        />
                        {!roster && (
                            <p className="text-muted-foreground">
                                Reading the round from the WCA…
                            </p>
                        )}
                        {canQuit && singlePersonId ? (
                            !preview ? (
                                <p className="text-muted-foreground">
                                    Asking the WCA who is next in line…
                                </p>
                            ) : !preview.ok ? (
                                <p className="text-destructive">
                                    {preview.message}
                                </p>
                            ) : (
                                <>
                                    <p>
                                        {next.length > 0
                                            ? `Next in line: ${names(next)}.`
                                            : "Nobody is next in line."}
                                    </p>
                                    {next.length === 0 &&
                                        preview.nobodyReason && (
                                            <p className="text-muted-foreground">
                                                {preview.nobodyReason}
                                            </p>
                                        )}
                                    {next.length > 1 && (
                                        <p className="text-muted-foreground">
                                            The WCA only accepts everyone it
                                            names or nobody, so they can't be
                                            split.
                                        </p>
                                    )}
                                    <ModalActions>
                                        {next.length > 0 && (
                                            <Button
                                                variant="destructive"
                                                onClick={() => quitOne(next)}
                                                disabled={isBusy}
                                            >
                                                Quit,{" "}
                                                {next.length === 1
                                                    ? `${names(next)} advances`
                                                    : next.length === 2
                                                      ? "both advance"
                                                      : "all of them advance"}
                                            </Button>
                                        )}
                                        <Button
                                            variant={
                                                next.length > 0
                                                    ? "outline"
                                                    : "destructive"
                                            }
                                            onClick={() => quitOne([])}
                                            disabled={isBusy}
                                        >
                                            {next.length > 0
                                                ? "Quit, nobody advances"
                                                : "Quit"}
                                        </Button>
                                    </ModalActions>
                                </>
                            )
                        ) : (
                            <>
                                {picked.length > 0 && (
                                    <p className="text-muted-foreground">
                                        Nobody moves up in their place.
                                        {!isFirstRound &&
                                            " To let the next in line advance, quit one competitor at a time."}
                                    </p>
                                )}
                                <ModalActions>
                                    <Button
                                        variant="destructive"
                                        onClick={quitAll}
                                        disabled={!canQuit || isBusy}
                                    >
                                        {quitLabel}
                                    </Button>
                                </ModalActions>
                            </>
                        )}
                    </>
                )}
            </div>
        </Modal>
    );
};

export default QuitCompetitorsModal;
