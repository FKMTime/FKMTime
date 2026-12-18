import { useAtomValue } from "jotai";
import {
    CircleCheck,
    ClipboardList,
    ListChecks,
    Users,
    UserX,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";

import AttemptWarnings from "@/Components/AttemptWarnings";
import QuitCompetitorsModal from "@/Components/IntegratedLive/QuitCompetitorsModal";
import { Modal } from "@/Components/Modal";
import EmptyState from "@/Components/shared/EmptyState";
import ProgressBar from "@/Components/shared/ProgressBar";
import SectionLoading from "@/Components/shared/SectionLoading";
import { StatusDot } from "@/Components/shared/StatusBadge";
import { Button } from "@/Components/ui/button";
import { useConfirm } from "@/hooks/useConfirm";
import { useIntegratedLiveEnabled } from "@/hooks/useIntegratedLiveRound";
import { QUIT_LABEL } from "@/hooks/useIntegratedLiveRoundActions";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useIsMobile } from "@/hooks/useMobile";
import { useSocketEvents } from "@/hooks/useSocketEvents";
import { useSocketRoom } from "@/hooks/useSocketRoom";
import { useSubmissionPlatformName } from "@/hooks/useSubmissionPlatformName";
import { useToast } from "@/hooks/useToast";
import { competitionAtom } from "@/lib/atoms";
import { roundIncidentsQuery } from "@/lib/incidents";
import { integratedLiveRosterQuery, rosterStatus } from "@/lib/integratedLive";
import {
    Attempt,
    Incident,
    Person,
    RemainingAndUsedCumulativeLimit,
    Result,
    ResultToDoubleCheck,
    UnfinishedScorecard,
} from "@/lib/interfaces";
import { attemptWithPenaltyToString } from "@/lib/resultFormatters";
import {
    assignDnsAndDoubleCheck,
    assignDnsInRound,
    doubleCheckQuery,
    doubleCheckResult,
    missingPersonsQuery,
    resultQuery,
    undoDoubleCheck,
} from "@/lib/results";

import RoundSubpageHeader from "../Components/RoundSubpageHeader";
import DnsTheRestDialog from "./Components/DnsTheRestDialog";
import MissingPersonsModal from "./Components/MissingPersonsModal";
import ResultCheckCard from "./Components/ResultCheckCard";
import RoundRoster from "./Components/RoundRoster";
import SelectCompetitor from "./Components/SelectCompetitor";
import { isFillable } from "./Components/unfinishedLabels";
import UnfinishedScorecardsList from "./Components/UnfinishedScorecardsList";

interface CheckedResult {
    id: string;
    person: Person;
}

const DoubleCheck = () => {
    const { id } = useParams<{ id: string }>();
    const confirm = useConfirm();
    const { toast } = useToast();
    const platformName = useSubmissionPlatformName();
    const roundId = id ?? "";
    const { data: roundData, refetch: refetchRound } = useLiveQuery(
        doubleCheckQuery(roundId),
        { enabled: !!id }
    );
    const { data: incidentsData, refetch: refetchIncidents } = useLiveQuery(
        roundIncidentsQuery(roundId),
        { enabled: !!id }
    );
    const resultsToDoubleCheck: ResultToDoubleCheck[] = useMemo(
        () =>
            (roundData?.results ?? []).map((r: Result) => ({
                ...r,
                combinedName: `${r.person.name} (${r.person.registrantId})`,
            })),
        [roundData]
    );
    const unfinished: UnfinishedScorecard[] = useMemo(
        () => roundData?.unfinished ?? [],
        [roundData]
    );
    // Unfinished scorecards open by ID too, to fill them (SPEC-020)
    const selectableResults: ResultToDoubleCheck[] = useMemo(
        () => [
            ...resultsToDoubleCheck,
            ...unfinished.map((u) => ({
                ...u,
                combinedName: `${u.person.name} (${u.person.registrantId})`,
                unfinished: u,
            })),
        ],
        [resultsToDoubleCheck, unfinished]
    );
    const checkedResults: CheckedResult[] = roundData?.checkedResults ?? [];
    const totalResults = roundData?.totalCount ?? 0;
    const doubleCheckedResults = roundData?.doubleCheckedCount ?? 0;
    const notFinishedResults = roundData?.notFinishedCount ?? 0;
    const incidents: Incident[] = incidentsData ?? [];
    const [inputValue, setInputValue] = useState<string>("");
    const [result, setResult] = useState<ResultToDoubleCheck | null>(null);
    const [alreadyCheckedResult, setAlreadyCheckedResult] =
        useState<CheckedResult | null>(null);
    const [justSelected, setJustSelected] = useState<boolean>(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [showMissingPersons, setShowMissingPersons] = useState(false);
    const [showRoster, setShowRoster] = useState(false);
    const [showUnfinished, setShowUnfinished] = useState(false);
    // The DNS confirmation: this scorecard's, or every fillable one's
    const [dnsDialog, setDnsDialog] = useState<"one" | "all" | null>(null);
    const usesIntegratedLive = useIntegratedLiveEnabled();
    // Who the quit list starts with, while it is open
    const [quitIds, setQuitIds] = useState<number[] | null>(null);
    const { data: roster } = useLiveQuery(integratedLiveRosterQuery(roundId), {
        enabled: !!id && usesIntegratedLive,
    });
    // Loaded with the page, so the button can show how many
    const { data: missingPersonsData, refetch: refetchMissingPersons } =
        useLiveQuery(missingPersonsQuery(roundId), {
            enabled: !!id && !usesIntegratedLive,
        });
    const missingPersons = missingPersonsData ?? [];
    const isMobile = useIsMobile();
    const competition = useAtomValue(competitionAtom);
    const idInputRef = useRef<HTMLInputElement>(null);

    const fetchData = useCallback(
        () =>
            Promise.all([
                refetchRound(),
                refetchIncidents(),
                usesIntegratedLive ? undefined : refetchMissingPersons(),
            ]),
        [
            refetchRound,
            refetchIncidents,
            refetchMissingPersons,
            usesIntegratedLive,
        ]
    );
    // Results entered while this page is open must be findable by ID
    // without a reload
    useSocketRoom(id ? "Results" : null, { params: { roundId } });
    useSocketEvents(id ? { resultEntered: () => void fetchData() } : {});

    // The selected result's cumulative time limit, from the saved attempts
    const { data: selectedResult } = useLiveQuery(
        resultQuery(result?.id ?? ""),
        { enabled: !!result }
    );
    const cumulativeLimit: RemainingAndUsedCumulativeLimit | null = result
        ? (selectedResult?.remainingAndUsedCumulativeLimit ?? null)
        : null;

    // An attempt entered while a scorecard is open: show the scorecard as it
    // is now, so nothing is confirmed or filled unseen
    const attemptIdsKey = (r: Result) =>
        r.attempts
            .map((a) => a.id)
            .sort()
            .join();
    const freshResult = result
        ? selectableResults.find((r) => r.id === result.id)
        : undefined;
    if (
        result &&
        freshResult &&
        attemptIdsKey(freshResult) !== attemptIdsKey(result)
    ) {
        setResult(freshResult);
    }

    const handleUpdateAttempt = (attempt: Attempt) => {
        if (!result) return;
        setResult({
            ...result,
            attempts: result.attempts.map((a) =>
                a.id === attempt.id ? attempt : a
            ),
        });
    };

    const goToNextScorecard = useCallback(async () => {
        setResult(null);
        setAlreadyCheckedResult(null);
        setInputValue("");
        await fetchData();
        window.scrollTo({ top: 0, behavior: "smooth" });
        idInputRef.current?.focus();
    }, [fetchData]);

    const submitDoubleCheckedResult = useCallback(async () => {
        if (!result) return;
        setIsSubmitting(true);
        try {
            const status = await doubleCheckResult(result.id, result.attempts);
            if (status === 200) {
                await goToNextScorecard();
            } else {
                toast({
                    title: "Error",
                    description: "Something went wrong",
                    variant: "destructive",
                });
            }
        } finally {
            setIsSubmitting(false);
        }
    }, [goToNextScorecard, result, toast]);

    /** Fills the open scorecard with DNS and double-checks it (SPEC-020) */
    const fillAndConfirm = useCallback(async () => {
        if (!result) return;
        setIsSubmitting(true);
        try {
            const response = await assignDnsAndDoubleCheck(
                result.id,
                result.attempts
            );
            if (response.status === 200) {
                setDnsDialog(null);
                await goToNextScorecard();
            } else {
                toast({
                    title: "Nothing was filled",
                    description:
                        response.data?.message ?? "Something went wrong",
                    variant: "destructive",
                });
            }
        } finally {
            setIsSubmitting(false);
        }
    }, [goToNextScorecard, result, toast]);

    /** Fills the chosen scorecards; they still need double-checking */
    const fillAll = async (resultIds: string[]) => {
        setIsSubmitting(true);
        try {
            const response = await assignDnsInRound(roundId, resultIds);
            if (response.status === 200) {
                setDnsDialog(null);
                toast({ title: response.data.message });
                await fetchData();
            } else {
                toast({
                    title: "Nothing was filled",
                    description:
                        response.data?.message ?? "Something went wrong",
                    variant: "destructive",
                });
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleSubmit = useCallback(async () => {
        // Enter inside the quit list or a DNS confirmation belongs to it
        if (quitIds !== null || dnsDialog !== null) return;
        if (!result) {
            // A no-show's empty scorecard: Enter opens the quit list
            const entry = roster?.find(
                (e) => e.registrantId === Number(inputValue)
            );
            if (entry?.registrantId && rosterStatus(entry) === "noAttempts") {
                setQuitIds([entry.registrantId]);
            }
            return;
        }
        // An unfinished scorecard: Enter asks before filling it with DNS
        if (result.unfinished) {
            if (isFillable(result.unfinished.reason)) setDnsDialog("one");
            return;
        }
        const originalResult = resultsToDoubleCheck.find(
            (r) => r.id === result.id
        );
        const hasChanged =
            originalResult?.attempts.some((a) => {
                const current = result.attempts.find((ca) => ca.id === a.id);
                return (
                    current &&
                    (a.value !== current.value || a.penalty !== current.penalty)
                );
            }) ?? false;

        if (hasChanged) {
            const platform = platformName(result.eventId);
            confirm({
                title: platform
                    ? `Are you sure you want to save and resubmit this result to ${platform}?`
                    : "Are you sure you want to save this result?",
                description: "You changed some times/penalties",
            })
                .then(submitDoubleCheckedResult)
                .catch(() => {
                    // Declined: closing the dialog is feedback enough
                });
        } else {
            await submitDoubleCheckedResult();
        }
    }, [
        confirm,
        dnsDialog,
        inputValue,
        platformName,
        quitIds,
        result,
        resultsToDoubleCheck,
        roster,
        submitDoubleCheckedResult,
    ]);

    const handleSkip = () => {
        setResult(null);
        setAlreadyCheckedResult(null);
        setInputValue("");
        idInputRef.current?.focus();
    };

    const handleUndoDoubleCheck = async () => {
        if (!id) return;
        confirm({
            title: "Mark results as not double checked",
            description:
                "Are you sure you want to mark all results as not double checked?",
        })
            .then(async () => {
                const status = await undoDoubleCheck(id);
                if (status === 204) {
                    fetchData();
                } else {
                    toast({
                        title: "Error",
                        description: "Something went wrong",
                        variant: "destructive",
                    });
                }
            })
            .catch(() => {
                // Declined: closing the dialog is feedback enough
            });
    };

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (
                e.key === "Enter" &&
                !(idInputRef.current === document.activeElement)
            ) {
                if (!justSelected) handleSubmit();
                else setJustSelected(false);
            }
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [handleSubmit, justSelected]);

    if (!resultsToDoubleCheck || !id)
        return <SectionLoading label="Loading results to double-check" />;

    // A typed ID with no scorecard to check: a no-show can quit from here
    const typedId = /^\d+$/.test(inputValue) ? Number(inputValue) : null;
    const typedEntry =
        !result && !alreadyCheckedResult && typedId !== null
            ? roster?.find((e) => e.registrantId === typedId)
            : undefined;
    const typedStatus = typedEntry ? rosterStatus(typedEntry) : null;

    const isFinished =
        doubleCheckedResults === totalResults &&
        totalResults > 0 &&
        notFinishedResults === 0;

    const progressText = (
        <p className="shrink-0 text-sm text-muted-foreground">
            <b className="font-semibold text-foreground md:text-lg">
                {doubleCheckedResults}
            </b>{" "}
            / {totalResults} double-checked
            {notFinishedResults > 0 && (
                <span className="text-faint">
                    {" "}
                    · {notFinishedResults} not finished
                </span>
            )}
        </p>
    );
    const progressBar = (
        <ProgressBar
            className="flex-1 md:flex-none"
            value={doubleCheckedResults}
            max={totalResults}
            label="Double-checked results"
        />
    );
    const progress = (
        <div className="flex w-full items-center gap-3">
            {progressText}
            {progressBar}
        </div>
    );
    const unfinishedButton = unfinished.length > 0 && (
        <Button
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={() => setShowUnfinished(true)}
        >
            <ClipboardList />
            Not finished ({unfinished.length})
        </Button>
    );
    // Who isn't done in the WCA's roster: not double-checked or no attempts
    const whoIsLeft = (roster ?? []).filter((entry) =>
        ["toCheck", "noAttempts"].includes(rosterStatus(entry))
    ).length;
    const missingButton = usesIntegratedLive ? (
        // The roster covers missing competitors too, and who has quit
        <div className="flex flex-wrap gap-2">
            {unfinishedButton}
            <Button
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => setShowRoster(true)}
            >
                <ListChecks />
                Who's left
                {roster && ` (${whoIsLeft})`}
            </Button>
            <Button
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => setQuitIds([])}
            >
                <UserX />
                {QUIT_LABEL}
            </Button>
        </div>
    ) : (
        <div className="flex flex-wrap gap-2">
            {unfinishedButton}
            <Button
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => setShowMissingPersons(true)}
            >
                <Users />
                Missing competitors
                {missingPersonsData && ` (${missingPersons.length})`}
            </Button>
        </div>
    );
    /** From the Not finished list: close it, ask about all of them */
    const openFillAll = () => {
        setShowUnfinished(false);
        setDnsDialog("all");
    };

    return (
        <div className="flex flex-col gap-5">
            <RoundSubpageHeader
                roundId={id}
                title="Double check"
                // Phones keep the progress up top; wide screens show it
                // beside the competitor ID instead
                aside={isMobile ? progress : undefined}
            />

            {isFinished ? (
                <section className="flex flex-col items-center gap-3 rounded-mobile-card border bg-card px-6 py-12 text-center md:rounded-2xl">
                    <CircleCheck className="size-10 text-success" />
                    <h3 className="text-lg font-bold">
                        All {totalResults} results double-checked
                    </h3>
                    <Button
                        variant="destructive-ghost"
                        onClick={handleUndoDoubleCheck}
                    >
                        Mark results as not double checked
                    </Button>
                    <div className="w-full max-w-xl">
                        <RoundRoster roundId={id} />
                    </div>
                </section>
            ) : (
                // Phones: input, then the scorecard right under it, then the
                // rest. Wide screens: input and the rest left, scorecard right
                <div className="grid grid-cols-1 items-start gap-3 md:gap-5 lg:grid-cols-2 lg:grid-rows-[auto_1fr]">
                    <div className="flex min-w-0 flex-col gap-1.5">
                        <span className="hidden text-[13px] font-semibold text-muted-foreground md:block">
                            Competitor ID
                        </span>
                        <SelectCompetitor
                            idInputRef={idInputRef}
                            handleSubmit={handleSubmit}
                            resultsToDoubleCheck={selectableResults}
                            checkedResults={checkedResults}
                            setResult={setResult}
                            setAlreadyCheckedResult={setAlreadyCheckedResult}
                            inputValue={inputValue}
                            setJustSelected={setJustSelected}
                            setInputValue={setInputValue}
                        />
                    </div>

                    <div className="flex min-w-0 flex-col gap-3.5 max-lg:order-last max-lg:mt-2">
                        <p className="hidden text-[13px] text-muted-foreground md:block">
                            Press Enter again to confirm the result. Use Details
                            for full editing.
                        </p>
                        {isMobile ? (
                            missingButton
                        ) : (
                            <section
                                aria-label="Progress"
                                className="flex flex-col gap-2.5 rounded-2xl border bg-card p-4"
                            >
                                <div className="flex items-center justify-between gap-3">
                                    {progressText}
                                    {missingButton}
                                </div>
                                {progressBar}
                            </section>
                        )}
                        {incidents.length > 0 && (
                            <div className="flex flex-col gap-1.5 border-t pt-3">
                                <span className="text-xs font-semibold text-faint">
                                    Incidents in this round
                                </span>
                                {incidents.map((incident) => (
                                    <div
                                        key={incident.id}
                                        className="flex flex-wrap items-center gap-x-2 gap-y-1"
                                    >
                                        <Link
                                            to={`/incidents/${incident.id}`}
                                            className="-mx-2 flex items-center gap-2 rounded-lg px-2 py-1 text-sm transition-colors hover:bg-accent"
                                        >
                                            <StatusDot tone="destructive" />
                                            <span className="font-semibold">
                                                {incident.result.person.name}
                                            </span>
                                            <span className="text-muted-foreground">
                                                {[
                                                    `Attempt ${incident.attemptNumber}`,
                                                    attemptWithPenaltyToString(
                                                        incident
                                                    ),
                                                    incident.device?.name,
                                                ]
                                                    .filter(Boolean)
                                                    .join(" · ")}
                                            </span>
                                        </Link>
                                        <AttemptWarnings attempt={incident} />
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
                        {result && competition ? (
                            <ResultCheckCard
                                result={result}
                                competition={competition}
                                cumulativeLimit={cumulativeLimit}
                                isSubmitting={isSubmitting}
                                updateAttempt={handleUpdateAttempt}
                                onConfirm={handleSubmit}
                                onSkip={handleSkip}
                            />
                        ) : alreadyCheckedResult ? (
                            <section className="flex flex-col gap-3.5 rounded-mobile-card border bg-card p-4 md:rounded-2xl md:p-[22px]">
                                <h3 className="text-lg font-bold">
                                    {alreadyCheckedResult.person.name}{" "}
                                    <span className="font-medium text-faint">
                                        (
                                        {
                                            alreadyCheckedResult.person
                                                .registrantId
                                        }
                                        )
                                    </span>
                                </h3>
                                <p className="rounded-chip bg-success-soft px-3 py-2.5 text-sm font-semibold text-success">
                                    This scorecard has already been
                                    double-checked.
                                </p>
                                <div className="flex gap-2">
                                    <Button variant="outline" asChild>
                                        <Link
                                            to={`/results/${alreadyCheckedResult.id}`}
                                        >
                                            Open scorecard
                                        </Link>
                                    </Button>
                                    <Button
                                        variant="ghost"
                                        onClick={handleSkip}
                                    >
                                        Next
                                    </Button>
                                </div>
                            </section>
                        ) : typedEntry &&
                          (typedStatus === "noAttempts" ||
                              typedStatus === "quit") ? (
                            <section className="flex flex-col gap-3.5 rounded-mobile-card border bg-card p-4 md:rounded-2xl md:p-[22px]">
                                <h3 className="text-lg font-bold">
                                    {typedEntry.name}{" "}
                                    <span className="font-medium text-faint">
                                        ({typedEntry.registrantId})
                                    </span>
                                </h3>
                                <p className="text-sm text-muted-foreground">
                                    {typedStatus === "quit"
                                        ? "Already quit this round."
                                        : "No attempts in this round. Enter opens the quit list."}
                                </p>
                                <div className="flex gap-2">
                                    {typedStatus === "noAttempts" && (
                                        <Button
                                            variant="destructive"
                                            onClick={() =>
                                                setQuitIds([
                                                    typedEntry.registrantId!,
                                                ])
                                            }
                                        >
                                            <UserX />
                                            Quit from round
                                        </Button>
                                    )}
                                    <Button
                                        variant="ghost"
                                        onClick={handleSkip}
                                    >
                                        Next
                                    </Button>
                                </div>
                            </section>
                        ) : (
                            <EmptyState className="min-h-32 md:min-h-[220px]">
                                Enter the ID from the next scorecard.
                            </EmptyState>
                        )}
                    </div>
                </div>
            )}

            <QuitCompetitorsModal
                isOpen={quitIds !== null}
                onClose={() => {
                    setQuitIds(null);
                    idInputRef.current?.focus();
                }}
                roundId={id}
                initialIds={quitIds ?? []}
            />
            <Modal
                isOpen={showRoster}
                onClose={() => setShowRoster(false)}
                title="Who's left"
            >
                <RoundRoster roundId={id} />
            </Modal>
            <MissingPersonsModal
                isOpen={showMissingPersons}
                onClose={() => setShowMissingPersons(false)}
                persons={missingPersons}
            />
            <Modal
                isOpen={showUnfinished}
                onClose={() => setShowUnfinished(false)}
                title={`Not finished (${unfinished.length})`}
            >
                <UnfinishedScorecardsList
                    scorecards={unfinished}
                    onFillAll={openFillAll}
                />
            </Modal>
            {dnsDialog === "one" && result?.unfinished && (
                <DnsTheRestDialog
                    scorecards={[result.unfinished]}
                    confirmLabel="DNS the rest and confirm"
                    isSubmitting={isSubmitting}
                    onConfirm={() => void fillAndConfirm()}
                    onClose={() => {
                        setDnsDialog(null);
                        idInputRef.current?.focus();
                    }}
                />
            )}
            {dnsDialog === "all" && (
                <DnsTheRestDialog
                    scorecards={unfinished}
                    selectable
                    confirmLabel="DNS the rest"
                    isSubmitting={isSubmitting}
                    onConfirm={(ids) => void fillAll(ids)}
                    onClose={() => setDnsDialog(null)}
                />
            )}
        </div>
    );
};

export default DoubleCheck;
