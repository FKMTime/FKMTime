import { useAtomValue } from "jotai";
import { CircleCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getNumberOfAttemptsForRound } from "wcif-helpers";

import EmptyState from "@/Components/shared/EmptyState";
import InlineError from "@/Components/shared/InlineError";
import SectionLoading from "@/Components/shared/SectionLoading";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { competitionAtom } from "@/lib/atoms";
import {
    AttemptStatus,
    AttemptToEnterWithScorecard,
    AttemptType,
    Person,
    ScorecardResult,
} from "@/lib/interfaces";
import { allPersonsQuery } from "@/lib/persons";
import { enterScorecard, getResultByRoundIdAndPersonId } from "@/lib/results";
import { getSubmittedAttempts } from "@/lib/utils";

import RoundSubpageHeader from "../Components/RoundSubpageHeader";
import SelectCompetitor from "../Components/SelectCompetitor";
import AttemptsList from "./Components/AttemptsList";
import EnterScorecardActions from "./Components/EnterScorecardActions";

const EnterScorecard = () => {
    const { id } = useParams<{ id: string }>();
    const [result, setResult] = useState<ScorecardResult | null>(null);
    const [attempts, setAttempts] = useState<AttemptToEnterWithScorecard[]>([]);
    const { data: personsData } = useLiveQuery(allPersonsQuery);
    const persons: Person[] = personsData ?? [];
    const [inputValue, setInputValue] = useState<string>("");
    const [isSaving, setIsSaving] = useState(false);
    const [saveError, setSaveError] = useState("");
    // The scorecard saved last, so the desk can go straight on to the next
    const [lastSaved, setLastSaved] = useState<{
        name: string;
        resultId: string;
    } | null>(null);

    const idInputRef = useRef<HTMLInputElement>(null);
    const attemptsRef = useRef<HTMLDivElement>(null);
    // Enter on the ID asks for the first time field, which may still be loading
    const wantsFirstTimeRef = useRef(false);
    const competition = useAtomValue(competitionAtom);
    const maxAttempts = useMemo(
        () =>
            competition && id
                ? getNumberOfAttemptsForRound(id, competition.wcif)
                : 5,
        [id, competition]
    );

    const handleSelectPerson = useCallback(
        async (person: Person | null) => {
            if (!person || !id) return;

            const response = await getResultByRoundIdAndPersonId(id, person.id);
            if (response.status !== 200) return;

            const submitted = getSubmittedAttempts(response.data.attempts);

            const filled = Array.from({ length: maxAttempts }, (_, i) => {
                const existing = submitted.find(
                    (a) => a.attemptNumber === i + 1
                );
                return (
                    existing ?? {
                        id: `new-${i + 1}`,
                        attemptNumber: i + 1,
                        type: AttemptType.STANDARD_ATTEMPT,
                        value: 0,
                        penalty: 0,
                        status: AttemptStatus.STANDARD,
                        resultId: response.data.id ?? "",
                        replacedBy: null,
                        solvedAt: new Date(),
                        isNew: true,
                    }
                );
            });

            setResult(response.data);
            setAttempts(filled);
            setSaveError("");
        },
        [id, maxAttempts]
    );

    const focusFirstTime = () =>
        attemptsRef.current?.querySelector("input")?.focus();

    useEffect(() => {
        if (!wantsFirstTimeRef.current || attempts.length === 0) return;
        wantsFirstTimeRef.current = false;
        focusFirstTime();
    }, [attempts]);

    const handleIdEnter = () => {
        if (!persons.some((p) => p.registrantId === +inputValue)) return;
        if (result?.person.registrantId === +inputValue && attempts.length)
            return focusFirstTime();
        wantsFirstTimeRef.current = true;
    };

    const updateAttempt = (updated: AttemptToEnterWithScorecard) => {
        setAttempts((prev) =>
            prev.map((a) =>
                a.attemptNumber === updated.attemptNumber ? updated : a
            )
        );
    };

    /** lastAttempt: typed into the last field, before state caught up */
    const handleSubmit = async (lastAttempt?: AttemptToEnterWithScorecard) => {
        if (!result || isSaving) return;
        const toSave = lastAttempt
            ? attempts.map((a) =>
                  a.attemptNumber === lastAttempt.attemptNumber
                      ? lastAttempt
                      : a
              )
            : attempts;
        const attemptsToCreate = toSave.filter(
            (a) => a.isNew && (a.value !== 0 || a.penalty !== 0)
        );
        const attemptsToUpdate = toSave.filter((a) => !a.isNew);
        // Saving is what creates the result, so a blank scorecard saves nothing
        if (attemptsToCreate.length === 0 && attemptsToUpdate.length === 0) {
            setSaveError("Enter at least one time to save.");
            return;
        }
        setIsSaving(true);
        setSaveError("");
        const response = await enterScorecard({
            roundId: result.roundId,
            personId: result.person.id,
            attempts: attemptsToUpdate,
            newAttempts: attemptsToCreate.map((a) => ({
                roundId: result.roundId,
                competitorId: result.person.id,
                comment: "",
                attemptNumber: a.attemptNumber,
                type: a.type,
                value: a.value,
                penalty: a.penalty,
                status: a.status,
            })),
        });
        setIsSaving(false);
        if (response.status !== 200) {
            setSaveError(
                response.data.message || "The scorecard could not be saved."
            );
            return;
        }
        setLastSaved({
            name: result.person.name,
            resultId: response.data.resultId,
        });
        setResult(null);
        setAttempts([]);
        setInputValue("");
        // After the re-render, which unmounts the attempts and remounts the
        // name picker; focusing before it could lose the cursor
        setTimeout(() => idInputRef.current?.focus());
    };

    if (!id) return <SectionLoading label="Loading scorecard" />;

    const isWaitingForRedo = result?.attempts.some(
        (a) => a.status === AttemptStatus.EXTRA_GIVEN && !a.replacedBy
    );

    return (
        <div className="flex flex-col gap-5">
            <RoundSubpageHeader roundId={id} title="Enter scorecard" />
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                <section className="flex flex-col gap-3 rounded-mobile-card border bg-card p-4 md:rounded-2xl md:p-5">
                    {lastSaved && (
                        <p
                            role="status"
                            className="flex flex-wrap items-center gap-2 rounded-chip bg-secondary px-3 py-2.5 text-sm font-semibold text-foreground [&>svg]:text-success"
                        >
                            <CircleCheck className="size-[18px] shrink-0" />
                            Saved {lastSaved.name}&apos;s scorecard
                            <Link
                                to={`/results/${lastSaved.resultId}`}
                                className="ml-auto font-semibold underline-offset-4 hover:underline"
                            >
                                Open result
                            </Link>
                        </p>
                    )}
                    <h3 className="text-sm font-semibold">Competitor</h3>
                    <SelectCompetitor
                        idInputRef={idInputRef}
                        handleSubmit={handleIdEnter}
                        persons={persons}
                        onSelect={handleSelectPerson}
                        inputValue={inputValue}
                        setInputValue={setInputValue}
                    />
                </section>
                {result ? (
                    <section className="flex flex-col gap-4 rounded-mobile-card border bg-card p-4 md:rounded-2xl md:p-5">
                        <h3 className="text-lg font-bold">
                            {result.person.name}
                            <span className="font-normal text-muted-foreground">
                                {" "}
                                ({result.person.registrantId})
                            </span>
                        </h3>
                        {isWaitingForRedo ? (
                            <p className="text-sm text-muted-foreground">
                                This competitor has attempts waiting for a redo.
                                Enter them on{" "}
                                <Link
                                    to={`/results/${result.id}`}
                                    className="font-semibold underline-offset-4 hover:underline"
                                >
                                    their result
                                </Link>
                                .
                            </p>
                        ) : (
                            <>
                                <div ref={attemptsRef}>
                                    {competition && (
                                        <AttemptsList
                                            attempts={attempts}
                                            competition={competition}
                                            roundId={result.roundId}
                                            onChange={updateAttempt}
                                            onSubmit={handleSubmit}
                                        />
                                    )}
                                </div>
                                <InlineError>{saveError}</InlineError>
                                <EnterScorecardActions
                                    handleSubmit={() => handleSubmit()}
                                    result={result}
                                    isSaving={isSaving}
                                />
                            </>
                        )}
                    </section>
                ) : (
                    <EmptyState className="hidden lg:flex">
                        Enter the ID from the next scorecard.
                    </EmptyState>
                )}
            </div>
        </div>
    );
};

export default EnterScorecard;
