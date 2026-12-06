import {
    Ban,
    Eraser,
    MessageSquarePlus,
    OctagonX,
    Plus,
    Repeat,
    Send,
    Trash2,
    UserMinus,
    UserX,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import FlagIcon from "@/Components/Icons/FlagIcon";
import QuitCompetitorsModal from "@/Components/IntegratedLive/QuitCompetitorsModal";
import RowActions from "@/Components/shared/RowActions";
import { Button } from "@/Components/ui/button";
import { useConfirm } from "@/hooks/useConfirm";
import { useIntegratedLiveRound } from "@/hooks/useIntegratedLiveRound";
import { useSubmissionPlatformName } from "@/hooks/useSubmissionPlatformName";
import { useToast } from "@/hooks/useToast";
import { activityCodeToName } from "@/lib/activities";
import {
    ExtraGrantState,
    reapplyExtraGrant,
    restoreExtraGrant,
} from "@/lib/attempt";
import {
    clearIntegratedLiveResult,
    invalidateIntegratedLiveRounds,
} from "@/lib/integratedLive";
import { Attempt, Result } from "@/lib/interfaces";
import { WCA_ORIGIN } from "@/lib/request";
import {
    assignDnsOnRemainingSolves,
    deleteResultById,
    invalidateRoundResults,
    reSubmitScorecardToWcaLive,
} from "@/lib/results";

interface SingleResultHeaderProps {
    result: Result;
    fetchData: () => void;
    /** Hidden without; a user with delegate access may lack it (SPEC-013) */
    onEnterAttempt?: () => void;
    /** Resubmit, assign DNS, delete: delegates only */
    canManageResult?: boolean;
    standardAttempts: Attempt[];
    maxAttempts: number;
    /** Left out when extras can't be given for this result */
    onGiveExtras?: () => void;
    /** Left out when no attempt can be set to DNF */
    onDnfAll?: () => void;
    /** Left out for a first round or a result already removed */
    onRemove?: () => void;
    /** Removed under Regulation 9t: nothing more is entered */
    isRemoved?: boolean;
    /** The extras given for several attempts at once, to switch back from */
    grant?: ExtraGrantState | null;
}

const SingleResultHeader = ({
    result,
    fetchData,
    onEnterAttempt,
    canManageResult = true,
    standardAttempts,
    maxAttempts,
    onGiveExtras,
    onDnfAll,
    onRemove,
    isRemoved = false,
    grant,
}: SingleResultHeaderProps) => {
    const navigate = useNavigate();
    const confirm = useConfirm();
    const { toast } = useToast();
    const platform = useSubmissionPlatformName()(result.eventId || "");
    const { details: live, byResultId } = useIntegratedLiveRound(
        result.roundId
    );
    const view = byResultId.get(result.id);
    const registrationId = view?.registrationId ?? null;
    const canClear = registrationId !== null && !!view?.wcaAttempts?.length;
    // A competitor who hasn't competed quits the round (9p3), as the round's
    // table offers too
    const registrantId = result.person.registrantId ?? null;
    const canQuit =
        registrantId !== null &&
        live?.state === "open" &&
        !!view &&
        view.wcaAttempts !== null &&
        view.wcaAttempts.length === 0;
    const [isQuitOpen, setIsQuitOpen] = useState(false);

    const report = (ok: boolean, success: string) =>
        toast(
            ok
                ? { title: success, variant: "success" }
                : {
                      title: "Error",
                      description: "Something went wrong",
                      variant: "destructive",
                  }
        );

    const handleResubmit = async () => {
        const response = await reSubmitScorecardToWcaLive(result.id);
        report(response.status === 200, `Scorecard resubmitted to ${platform}`);
    };

    const handleAssignDns = () =>
        confirm({
            title: "Assign DNS on the remaining attempts?",
            confirmLabel: "Assign DNS",
            onConfirm: async () => {
                const response = await assignDnsOnRemainingSolves(result.id);
                if (response.status === 200) {
                    toast({ title: "DNS assigned", variant: "success" });
                    fetchData();
                } else {
                    toast({
                        title: "Error",
                        description:
                            response.data?.message || "Something went wrong",
                        variant: "destructive",
                    });
                }
            },
        }).catch(() => undefined);

    const handleDelete = () =>
        confirm({
            title: `Delete the result of ${result.person.name}?`,
            description: "This deletes every attempt in this result.",
            confirmLabel: "Delete result",
            onConfirm: async () => {
                const status = await deleteResultById(result.id);
                report(status === 204, "Successfully deleted result.");
                if (status !== 204) return;
                // From the round's side panel this stays on the round, so
                // its table has to drop the row itself
                void invalidateRoundResults(result.roundId);
                navigate(`/results/round/${result.roundId}`);
            },
        }).catch(() => undefined);

    const handleClear = () =>
        confirm({
            title: `Clear ${result.person.name} in WCA live results?`,
            description:
                "FKMTime sends its result again right after, so WCA live results ends up matching it.",
            confirmLabel: "Clear",
            onConfirm: async () => {
                if (registrationId === null) return;
                const { ok, message } = await clearIntegratedLiveResult(
                    result.roundId,
                    registrationId
                );
                toast(
                    ok
                        ? { title: message, variant: "success" }
                        : {
                              title: "Error",
                              description: message,
                              variant: "destructive",
                          }
                );
                void invalidateIntegratedLiveRounds();
            },
        }).catch(() => undefined);

    // Voided attempts come back only through the grant they were voided by
    const handleSwitchGrant = async () => {
        if (!grant) return;
        const toOriginals = !grant.usingOriginals;
        const { status, message } = toOriginals
            ? await restoreExtraGrant(grant.id)
            : await reapplyExtraGrant(grant.id);
        if (status === 200) {
            toast({
                title: toOriginals
                    ? "Now counting the original attempts"
                    : "Now counting the extras",
                variant: "success",
            });
            fetchData();
        } else {
            toast({
                title: "Error",
                description: message ?? "Something went wrong",
                variant: "destructive",
            });
        }
    };

    const groupNumber = result.groupId?.split("-g")[1];

    return (
        <>
            <header className="flex flex-wrap items-start gap-x-3 gap-y-3">
                <div className="flex min-w-0 flex-[1_1_320px] items-center gap-3">
                    {result.person.countryIso2 && (
                        <FlagIcon
                            country={result.person.countryIso2}
                            size={28}
                        />
                    )}
                    <div className="min-w-0">
                        <h2 className="truncate text-xl font-bold">
                            <Link
                                to={`/persons/${result.person.id}`}
                                className="hover:underline"
                            >
                                {result.person.name}
                            </Link>
                            {result.person.registrantId && (
                                <span className="font-normal text-muted-foreground">
                                    {" "}
                                    ({result.person.registrantId})
                                </span>
                            )}
                        </h2>
                        <p className="text-sm text-muted-foreground">
                            {activityCodeToName(result.roundId).replace(
                                ", ",
                                " · "
                            )}
                            {groupNumber && ` · Group ${groupNumber}`}
                            {" · "}
                            {result.person.wcaId ? (
                                <a
                                    href={`${WCA_ORIGIN}/persons/${result.person.wcaId}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-primary hover:underline"
                                >
                                    {result.person.wcaId}
                                </a>
                            ) : (
                                "Newcomer"
                            )}
                        </p>
                    </div>
                </div>
                {/* On a phone the actions take a line of their own, Resubmit
                stretching across it */}
                <div className="flex w-full items-center gap-1.5 @xl:w-auto">
                    {platform && canManageResult && (
                        // A phone has no room for the platform's name: the
                        // full label would push the page wider than the screen
                        <Button
                            variant="outline"
                            className="flex-1 @xl:flex-none"
                            aria-label={`Resubmit to ${platform}`}
                            title={`Resubmit to ${platform}`}
                            onClick={handleResubmit}
                        >
                            <Send />
                            Resubmit
                            <span className="hidden @xl:inline">
                                to {platform}
                            </span>
                        </Button>
                    )}
                    {!isRemoved && onEnterAttempt && (
                        <Button
                            size="icon"
                            aria-label="Enter attempt"
                            title="Enter attempt"
                            onClick={onEnterAttempt}
                        >
                            <Plus />
                        </Button>
                    )}
                    <RowActions
                        subject={result.person.name}
                        items={[
                            {
                                label: "DNF all attempts",
                                icon: Ban,
                                hidden: !onDnfAll,
                                onSelect: () => onDnfAll?.(),
                            },
                            {
                                label: "Give extras for several attempts",
                                icon: MessageSquarePlus,
                                hidden: !onGiveExtras,
                                onSelect: () => onGiveExtras?.(),
                            },
                            {
                                label: "Clear in WCA live results",
                                icon: Eraser,
                                hidden: !canClear,
                                onSelect: handleClear,
                            },
                            {
                                label: "Count the original attempts",
                                icon: Repeat,
                                hidden: !grant || grant.usingOriginals,
                                onSelect: handleSwitchGrant,
                            },
                            {
                                label: "Count the extras again",
                                icon: Repeat,
                                hidden: !grant?.usingOriginals,
                                onSelect: handleSwitchGrant,
                            },
                            {
                                label: "Assign DNS on remaining attempts",
                                icon: OctagonX,
                                hidden:
                                    isRemoved ||
                                    !canManageResult ||
                                    standardAttempts.length >= maxAttempts,
                                onSelect: handleAssignDns,
                            },
                            {
                                label: "Quit from round",
                                icon: UserMinus,
                                destructive: true,
                                hidden: !canQuit,
                                onSelect: () => setIsQuitOpen(true),
                            },
                            {
                                label: "Remove from this round (Regulation 9t)",
                                icon: UserX,
                                destructive: true,
                                hidden: !onRemove,
                                onSelect: () => onRemove?.(),
                            },
                            {
                                label: "Delete result",
                                icon: Trash2,
                                destructive: true,
                                hidden: !canManageResult,
                                onSelect: handleDelete,
                            },
                        ]}
                    />
                </div>
            </header>
            {isQuitOpen && registrantId !== null && (
                <QuitCompetitorsModal
                    isOpen
                    onClose={() => {
                        setIsQuitOpen(false);
                        void fetchData();
                    }}
                    roundId={result.roundId}
                    initialIds={[registrantId]}
                />
            )}
        </>
    );
};

export default SingleResultHeader;
