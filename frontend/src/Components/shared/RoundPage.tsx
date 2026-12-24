import { useAtom } from "jotai";
import { SearchX } from "lucide-react";
import { ReactNode, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

import EmptyState from "@/Components/shared/EmptyState";
import RequestError from "@/Components/shared/RequestError";
import SectionLoading from "@/Components/shared/SectionLoading";
import { Button } from "@/Components/ui/button";
import { competitionAtom } from "@/lib/atoms";
import {
    getCompetitionInfo,
    getPublicCompetitionInfo,
} from "@/lib/competition";

interface RoundPageProps {
    children: ReactNode;
    /** Where "All rounds" leads from a round that doesn't exist */
    listPath: string;
    /** Pages for spectators read the competition without signing in */
    isPublic?: boolean;
}

/**
 * Wraps a page whose address names a round (or a round's group), and says so
 * when the competition has no such round.
 *
 * The rounds this tab knows can be older than the round, e.g. one added on
 * the WCA website and synced on another device, so an unknown round is looked
 * up once more before it's called missing.
 */
const RoundPage = ({ children, listPath, isPublic }: RoundPageProps) => {
    const { id, roundId: roundParam } = useParams();
    const roundId = (roundParam ?? id)?.split("-g")[0];
    const [competition, setCompetition] = useAtom(competitionAtom);
    const [lookup, setLookup] = useState<{
        roundId: string;
        failed: boolean;
    } | null>(null);

    // Until the competition loads there is nothing to check against, and the
    // page shows its own loading state
    const isUnknown =
        !!roundId &&
        !!competition &&
        !competition.wcif.events.some((event) =>
            event.rounds.some((round) => round.id === roundId)
        );

    const lookUp = useCallback(
        (wanted: string) =>
            (isPublic ? getPublicCompetitionInfo() : getCompetitionInfo())
                .catch(() => null)
                .then((response) => {
                    const failed = response?.status !== 200;
                    if (!failed) setCompetition(response.data);
                    setLookup({ roundId: wanted, failed });
                }),
        [isPublic, setCompetition]
    );

    const found = lookup?.roundId === roundId ? lookup : null;
    const needsLookup = isUnknown && !found;
    useEffect(() => {
        if (needsLookup) void lookUp(roundId);
    }, [needsLookup, roundId, lookUp]);

    if (!isUnknown) return children;
    if (!found) return <SectionLoading label="Loading round" />;
    if (found.failed)
        return <RequestError onRetry={() => void lookUp(roundId)} />;
    return (
        <EmptyState
            icon={<SearchX />}
            action={
                <Button asChild variant="outline">
                    <Link to={listPath}>All rounds</Link>
                </Button>
            }
        >
            This round doesn&apos;t exist.
        </EmptyState>
    );
};

export default RoundPage;
