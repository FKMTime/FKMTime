import { useAtom } from "jotai";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
    getLimitByRoundId,
    getNumberOfAttemptsForRound,
    getRoundInfoFromWcif,
} from "wcif-helpers";

import EmptyState from "@/Components/shared/EmptyState";
import SectionLoading from "@/Components/shared/SectionLoading";
import { useDelegateAccess } from "@/hooks/useDelegateAccess";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { usePageHeader } from "@/hooks/usePageHeader";
import { useSubmissionPlatformName } from "@/hooks/useSubmissionPlatformName";
import { useToast } from "@/hooks/useToast";
import { competitionAtom } from "@/lib/atoms";
import {
    dnfRulingQuery,
    ExtrasContext,
    extrasContextQuery,
    updateAttempt,
} from "@/lib/attempt";
import { getCompetitionInfo } from "@/lib/competition";
import { AttemptStatus, Result } from "@/lib/interfaces";
import { QueryError, toQueryOptions } from "@/lib/queryCache";
import { queryClient } from "@/lib/queryClient";
import {
    invalidateRoundResults,
    personResultsQuery,
    resultQuery,
} from "@/lib/results";
import {
    getAttemptsToDnf,
    getSubmittedAttempts,
    hasRemainingAttempts,
    shortRoundName,
} from "@/lib/utils";

import CreateAttemptModal from "../Components/CreateAttemptModal";
import AttemptsList from "./Components/AttemptsList";
import DnfAttemptsModal from "./Components/DnfAttemptsModal";
import DnfRulingCard from "./Components/DnfRulingCard";
import GiveExtrasModal from "./Components/GiveExtrasModal";
import RemovedResultBanner from "./Components/RemovedResultBanner";
import RemoveResultModal from "./Components/RemoveResultModal";
import ResultSummaryCard from "./Components/ResultSummaryCard";
import SingleResultHeader from "./Components/SingleResultHeader";

const roundNumber = (roundId: string) => +roundId.split("-r")[1];

interface ResultDetailProps {
    resultId: string;
    /**
     * Shown in the round's side panel rather than as a page: a result
     * that's gone closes the panel instead of leaving the round
     */
    onClose?: () => void;
}

/** One result: its header, summary and attempts, as a page or a panel */
export const ResultDetail = ({ resultId, onClose }: ResultDetailProps) => {
    // Users with delegate access for a group get only what it includes
    // (SPEC-013); the server checks it again for this competitor
    const access = useDelegateAccess();
    const navigate = useNavigate();
    const { toast } = useToast();
    const [competition, setCompetition] = useAtom(competitionAtom);
    const platformOf = useSubmissionPlatformName();
    const { data: resultData, error } = useLiveQuery(resultQuery(resultId), {
        enabled: !!resultId,
    });
    const result: Result | null = resultData ?? null;
    const remainingAndUsedCumulativeLimit =
        resultData?.remainingAndUsedCumulativeLimit ?? null;
    const { data: extrasContextData } = useLiveQuery(
        extrasContextQuery(resultId),
        { enabled: !!resultId }
    );
    const extrasContext: ExtrasContext | null = extrasContextData ?? null;
    const { data: dnfRuling } = useLiveQuery(dnfRulingQuery(resultId), {
        enabled: !!resultId,
    });
    const [isOpenCreateAttemptModal, setIsOpenCreateAttemptModal] =
        useState<boolean>(false);
    const [isOpenGiveExtrasModal, setIsOpenGiveExtrasModal] = useState(false);
    const [isOpenDnfModal, setIsOpenDnfModal] = useState(false);
    const [isOpenRemoveModal, setIsOpenRemoveModal] = useState(false);
    // The competitor's other rounds, for removing later ones (Regulation 9t)
    const { data: personResults } = useLiveQuery(
        personResultsQuery(resultData?.person.id ?? ""),
        { enabled: !!resultData && isOpenDnfModal }
    );
    const standardAttempts = useMemo(() => {
        if (!result) return [];
        return (
            result.attempts
                .filter((attempt) => attempt.type === "STANDARD_ATTEMPT")
                .sort((a, b) => a.attemptNumber - b.attemptNumber) || []
        );
    }, [result]);
    const submittedAttempts = useMemo(() => {
        if (!result) return [];
        return getSubmittedAttempts(result.attempts);
    }, [result]);

    const limit = useMemo(() => {
        if (!competition || !result) {
            return null;
        }
        return getLimitByRoundId(result.roundId, competition.wcif);
    }, [competition, result]);

    const maxAttempts = useMemo(() => {
        if (!competition || !result) {
            return 0;
        }
        return getNumberOfAttemptsForRound(result.roundId, competition.wcif);
    }, [competition, result]);

    // Opened from a link, the competition may not be loaded yet
    useEffect(() => {
        if (competition) return;
        getCompetitionInfo().then((response) => setCompetition(response.data));
    }, [competition, setCompetition]);

    useEffect(() => {
        if (error instanceof QueryError && error.status === 404) {
            toast({
                title: "Error",
                description: "Result not found",
                variant: "destructive",
            });
            if (onClose) onClose();
            else navigate("/results");
        }
    }, [error, navigate, toast, onClose]);

    const fetchData = () =>
        Promise.all([
            queryClient.invalidateQueries({
                queryKey: toQueryOptions(resultQuery(resultId)).queryKey,
            }),
            queryClient.invalidateQueries({
                queryKey: toQueryOptions(extrasContextQuery(resultId)).queryKey,
            }),
            queryClient.invalidateQueries({
                queryKey: toQueryOptions(dnfRulingQuery(resultId)).queryKey,
            }),
            // The round's table beside the side panel shows the change too
            ...(resultData ? [invalidateRoundResults(resultData.roundId)] : []),
            ...(resultData
                ? [
                      queryClient.invalidateQueries({
                          queryKey: toQueryOptions(
                              personResultsQuery(resultData.person.id)
                          ).queryKey,
                      }),
                  ]
                : []),
        ]);

    const handleCloseModal = () => {
        fetchData();
        setIsOpenCreateAttemptModal(false);
        setIsOpenGiveExtrasModal(false);
        setIsOpenDnfModal(false);
        setIsOpenRemoveModal(false);
    };

    // Delegate access for a group covers only that group's competitors
    // (SPEC-013); anyone else gets a refusal, not an endless loading page
    if (error instanceof QueryError && error.status === 403) {
        return (
            <EmptyState>
                This result isn't covered by your access. Delegate access for a
                group covers only the competitors solving in that group.
            </EmptyState>
        );
    }
    if (!result || !competition)
        return <SectionLoading label="Loading result" />;

    const isHeadToHead =
        getRoundInfoFromWcif(result.roundId, competition.wcif)?.format === "h";
    const canGiveExtras =
        submittedAttempts.length > 0 &&
        !isHeadToHead &&
        access.can("EXTRAS_FOR_SEVERAL");
    const isRemoved = !!result.removedAt;
    const canDnfAll =
        (getAttemptsToDnf(result.attempts).length > 0 ||
            hasRemainingAttempts(result.attempts, maxAttempts)) &&
        !isHeadToHead &&
        !isRemoved &&
        access.can("DNF_ALL");
    const canRemove =
        roundNumber(result.roundId) > 1 && !isRemoved && access.isDelegate;
    // Head-to-head points can't be rearranged (SPEC-001)
    const canArrange =
        !isRemoved && !isHeadToHead && access.can("REORDER_ATTEMPTS");
    const eventResults = (personResults ?? [])
        .filter((other) => other.eventId === result.eventId && !other.removedAt)
        .sort((a, b) => roundNumber(a.roundId) - roundNumber(b.roundId));
    const openIncidents = result.attempts.filter(
        (attempt) => attempt.status === AttemptStatus.UNRESOLVED
    );
    const [openIncident] = openIncidents;

    const handleGiveExtras = () => {
        if (openIncidents.length > 1) {
            toast({
                title: "Resolve the open incidents first",
                variant: "destructive",
            });
        } else {
            setIsOpenGiveExtrasModal(true);
        }
    };

    const handleDnfAll = () => {
        if (openIncidents.length > 0) {
            toast({
                title: "Resolve the open incident first",
                variant: "destructive",
            });
        } else {
            setIsOpenDnfModal(true);
        }
    };

    const saveIncidentBeforeExtras = async (comment: string) => {
        const { status, message } = await updateAttempt({
            ...openIncident,
            comment,
            status: AttemptStatus.EXTRA_GIVEN,
        });
        return status === 200
            ? undefined
            : (message ?? "An error occurred while updating the incident");
    };

    return (
        // Its parts follow its own width, not the screen's: the round's
        // side panel is as narrow as a phone on the widest screens
        <div className="@container flex w-full flex-col gap-5">
            <SingleResultHeader
                result={result}
                fetchData={fetchData}
                onEnterAttempt={
                    access.can("ADD_ATTEMPT")
                        ? () => setIsOpenCreateAttemptModal(true)
                        : undefined
                }
                canManageResult={access.isDelegate}
                standardAttempts={standardAttempts}
                maxAttempts={maxAttempts}
                onGiveExtras={
                    canGiveExtras && !isRemoved ? handleGiveExtras : undefined
                }
                onDnfAll={canDnfAll ? handleDnfAll : undefined}
                onRemove={
                    canRemove ? () => setIsOpenRemoveModal(true) : undefined
                }
                isRemoved={isRemoved}
                grant={extrasContext?.grant}
            />

            {isRemoved && (
                <RemovedResultBanner
                    result={result}
                    onBroughtBack={fetchData}
                />
            )}

            <ResultSummaryCard
                competition={competition}
                result={result}
                submittedAttempts={submittedAttempts}
                maxAttempts={maxAttempts}
                limit={limit}
                remainingAndUsedCumulativeLimit={
                    remainingAndUsedCumulativeLimit
                }
            />

            {dnfRuling &&
                (dnfRuling.attempts.length > 0 ||
                    dnfRuling.removedResults.length > 0) && (
                    <DnfRulingCard
                        resultId={result.id}
                        attempts={result.attempts}
                        ruling={dnfRuling}
                        onRestored={fetchData}
                    />
                )}

            <AttemptsList
                result={result}
                competition={competition}
                maxAttempts={maxAttempts}
                platform={platformOf(result.eventId || "")}
                canArrange={canArrange}
                onEnterAttempt={
                    access.can("ADD_ATTEMPT")
                        ? () => setIsOpenCreateAttemptModal(true)
                        : undefined
                }
                fetchData={fetchData}
            />

            <CreateAttemptModal
                isOpen={isOpenCreateAttemptModal}
                onClose={handleCloseModal}
                roundId={result.roundId}
                competitorId={result.person.id}
                existingAttempts={result.attempts}
                timeLimit={limit ?? undefined}
            />
            {isOpenGiveExtrasModal && (
                <GiveExtrasModal
                    isOpen
                    onClose={handleCloseModal}
                    onDone={handleCloseModal}
                    resultId={result.id}
                    roundId={result.roundId}
                    personName={result.person.name}
                    registrantId={result.person.registrantId}
                    attempts={result.attempts}
                    lockedAttempt={openIncident}
                    beforeGrant={
                        openIncident ? saveIncidentBeforeExtras : undefined
                    }
                />
            )}
            {isOpenDnfModal && (
                <DnfAttemptsModal
                    isOpen
                    onClose={handleCloseModal}
                    onDone={handleCloseModal}
                    personName={result.person.name}
                    results={[result]}
                    eventResults={eventResults}
                />
            )}
            {isOpenRemoveModal && (
                <RemoveResultModal
                    isOpen
                    onClose={handleCloseModal}
                    onDone={handleCloseModal}
                    resultId={result.id}
                    roundId={result.roundId}
                    personName={result.person.name}
                />
            )}
        </div>
    );
};

/** A result as a page of its own, at /results/:id */
const SingleResult = () => {
    const { id = "" } = useParams<{ id: string }>();
    const { data: result } = useLiveQuery(resultQuery(id), { enabled: !!id });

    usePageHeader({
        crumbs: result
            ? [
                  { label: "Results", to: "/results" },
                  {
                      label: shortRoundName(result.roundId),
                      to: `/results/round/${result.roundId}`,
                  },
                  { label: result.person.name },
              ]
            : [{ label: "Results", to: "/results" }, { label: "Result" }],
        title: result?.person.name ?? "Result",
        subtitle: result ? shortRoundName(result.roundId) : undefined,
        backTo: result ? `/results/round/${result.roundId}` : "/results",
    });

    return <ResultDetail resultId={id} />;
};

export default SingleResult;
