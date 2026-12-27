import { useQueries } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { Timer } from "lucide-react";
import { useEffect, useMemo } from "react";
import {
    Link,
    useNavigate,
    useOutletContext,
    useParams,
} from "react-router-dom";

import EmptyState from "@/Components/shared/EmptyState";
import SectionLoading from "@/Components/shared/SectionLoading";
import { Button } from "@/Components/ui/button";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/Components/ui/select";
import { competitionAtom } from "@/lib/atoms";
import {
    commentatorPath,
    getCommentatorFinals,
    pickFinal,
} from "@/lib/commentaryRound";
import { getEventIconClass } from "@/lib/events";
import { toQueryOptions } from "@/lib/queryCache";
import { publicRoundResultsQuery } from "@/lib/results";
import { roundName } from "@/lib/roundOptions";
import { cn } from "@/lib/utils";

import { PublicOutletContext } from "../publicNavigation";
import CommentatorFinal from "./CommentatorFinal";

/** What someone commentating a final needs, with no sign-in */
const PublicCommentator = () => {
    const { roundId = "" } = useParams<{ roundId: string }>();
    const navigate = useNavigate();
    const competition = useAtomValue(competitionAtom);
    const { liveRoundIds } = useOutletContext<PublicOutletContext>();
    const finals = useMemo(
        () => (competition ? getCommentatorFinals(competition.wcif) : []),
        [competition]
    );
    const round = finals.find((final) => final.id === roundId);

    // Without a round, open the final that is running. Its results say which
    // one was entered last, when there are several.
    const running =
        roundId || !liveRoundIds
            ? []
            : finals.filter((final) => liveRoundIds.includes(final.id));
    const runningResults = useQueries({
        queries: running.map((final) =>
            toQueryOptions(publicRoundResultsQuery(final.id))
        ),
    });
    const isPicking =
        !roundId &&
        !!competition &&
        !!liveRoundIds &&
        runningResults.every((query) => !query.isPending);
    const opened = isPicking
        ? pickFinal(
              competition.wcif,
              running.map((final, index) => ({
                  roundId: final.id,
                  results: runningResults[index].data ?? [],
              })),
              new Date()
          )
        : undefined;
    useEffect(() => {
        if (opened) navigate(commentatorPath(opened), { replace: true });
    }, [opened, navigate]);

    if (!competition || (!roundId && finals.length > 0)) {
        return <SectionLoading label="Loading the final" />;
    }
    if (finals.length === 0) {
        return (
            <EmptyState>
                This competition has no final to commentate on here.
                Head-to-head, Multi-Blind and Fewest Moves finals aren&apos;t
                supported.
            </EmptyState>
        );
    }

    return (
        <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
                <Select
                    value={round?.id ?? ""}
                    onValueChange={(id) => navigate(commentatorPath(id))}
                >
                    <SelectTrigger
                        aria-label="Final"
                        className="min-w-0 flex-1 bg-card font-semibold md:w-72 md:flex-none"
                    >
                        <SelectValue placeholder="Choose a final" />
                    </SelectTrigger>
                    <SelectContent>
                        {finals.map((final) => (
                            <SelectItem key={final.id} value={final.id}>
                                <span className="flex items-center gap-2">
                                    <span
                                        aria-hidden
                                        className={cn(
                                            "cubing-icon",
                                            getEventIconClass(
                                                final.id.split("-")[0]
                                            )
                                        )}
                                    />
                                    {roundName(final.id)}
                                </span>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <Button asChild variant="outline">
                    <Link to={`/public/results/${roundId}`}>
                        <Timer />
                        Results
                    </Link>
                </Button>
            </div>
            {round ? (
                <CommentatorFinal key={round.id} round={round} />
            ) : (
                <EmptyState>
                    The commentator view only covers finals ranked by times.
                    Choose one above.
                </EmptyState>
            )}
        </div>
    );
};

export default PublicCommentator;
