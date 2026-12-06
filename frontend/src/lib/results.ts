import { Competition } from "wcif-helpers";
import { getLimitByRoundId, getRoundInfoFromWcif } from "wcif-helpers";

import {
    Attempt,
    AttemptData,
    Incident,
    Person,
    RemainingAndUsedCumulativeLimit,
    Result,
    RoundWithUnfinishedScorecards,
    UnfinishedScorecard,
} from "./interfaces";
import { queryFamily } from "./queryCache";
import { queryClient } from "./queryClient";
import { backendQuery, backendRequest } from "./request";

export const getResultsByRoundId = async (roundId: string, search?: string) => {
    let route = `result/round/${roundId}`;
    if (search) {
        route += `?search=${search}`;
    }
    const response = await backendRequest(route, "GET", true);
    return (await response.json()) || [];
};

/** A round's results without a search, as the Rounds tab first shows them */
export const roundResultsQuery = queryFamily((roundId) =>
    backendQuery<Result[]>(`result/round/${roundId}`)
);

const searchedRoundResults = queryFamily((path) =>
    backendQuery<Result[]>(path)
);

/** A round's results matching a search; no search is the full round */
export const roundResultsSearchQuery = (roundId: string, search: string) =>
    search
        ? searchedRoundResults(
              `result/round/${roundId}?search=${encodeURIComponent(search)}`
          )
        : roundResultsQuery(roundId);

/** Refetches a round's results on screen, searched or not */
export const invalidateRoundResults = (roundId: string) => {
    const path = roundResultsQuery(roundId).key;
    return queryClient.invalidateQueries({
        predicate: ({ queryKey: [key] }) =>
            typeof key === "string" &&
            (key === path || key.startsWith(`${path}?`)),
    });
};

/** A round's results as the public pages show them, without signing in */
export const publicRoundResultsQuery = queryFamily((roundId) =>
    backendQuery<Result[]>(`result/public/round/${roundId}`, {
        useAuth: false,
    })
);

export const getPublicResultsByRoundId = async (
    roundId: string,
    search?: string
) => {
    let route = `result/public/round/${roundId}`;
    if (search) {
        route += `?search=${search}`;
    }
    const response = await backendRequest(route, "GET", false);
    return (await response.json()) || [];
};

/** Every result a person has */
export const personResultsQuery = queryFamily((id) =>
    backendQuery<Result[]>(`result/person/${id}`)
);

export const getAllResultsByPersonId = async (id: string) => {
    const response = await backendRequest(`result/person/${id}`, "GET", true);
    return await response.json();
};

/** One result with its attempts and cumulative time limit */
export const resultQuery = queryFamily((id) =>
    backendQuery<
        Result & {
            remainingAndUsedCumulativeLimit?: RemainingAndUsedCumulativeLimit;
        }
    >(`result/${id}`)
);

/** A round's results for double-checking, with who has been checked */
export const doubleCheckQuery = queryFamily((roundId) =>
    backendQuery<{
        results: Result[];
        checkedResults?: { id: string; person: Person }[];
        totalCount: number;
        doubleCheckedCount: number;
        /** Results still waiting for attempts, not in totalCount */
        notFinishedCount: number;
        /** The same results, and why each isn't finished (SPEC-020) */
        unfinished?: UnfinishedScorecard[];
    }>(`result/round/${roundId}/double-check`)
);

/** Rounds that are over with scorecards still missing attempts (SPEC-020) */
export const roundsWithUnfinishedScorecardsQuery = backendQuery<
    RoundWithUnfinishedScorecards[]
>("result/unfinished-rounds");

export const getResultById = async (id: string) => {
    const response = await backendRequest(`result/${id}`, "GET", true);
    return {
        data: await response.json(),
        status: response.status,
    };
};

export const deleteResultById = async (id: string) => {
    const response = await backendRequest(`result/${id}`, "DELETE", true);
    return response.status;
};

/** Regulation 9t: keep the result, but let it count nowhere */
export const removeResult = async (
    id: string,
    reason: string
): Promise<{ status: number; message?: string }> => {
    const response = await backendRequest(`result/${id}/remove`, "POST", true, {
        reason,
    });
    const message = !response.ok ? (await response.json()).message : undefined;
    return { status: response.status, message };
};

export const bringBackResult = async (
    id: string
): Promise<{ status: number; message?: string }> => {
    const response = await backendRequest(
        `result/${id}/bring-back`,
        "POST",
        true
    );
    const message = !response.ok ? (await response.json()).message : undefined;
    return { status: response.status, message };
};

export const reSubmitScorecardToWcaLive = async (id: string) => {
    const response = await backendRequest(`result/${id}/enter`, "GET", true);
    const data = await response.json();
    return {
        status: response.status,
        data,
    };
};

export const reSubmitRoundToWcaLive = async (roundId: string) => {
    const response = await backendRequest(
        `result/round/${roundId}/enter`,
        "POST",
        true
    );
    // For WCA Integrated Live Results, says how many results were accepted
    const data: { message?: string } = await response.json().catch(() => ({}));
    return { status: response.status, message: data.message };
};

export const checkTimeLimit = (
    time: number,
    wcif: Competition,
    roundId: string
) => {
    const timeLimit = getLimitByRoundId(roundId, wcif);
    if (!timeLimit) {
        return true;
    }
    return time < timeLimit.centiseconds;
};

export const restartGroup = async (id: string) => {
    const response = await backendRequest(
        `result/group/${id}/restart`,
        "DELETE",
        true
    );
    return response.status;
};

export const assignDnsOnRemainingSolves = async (id: string) => {
    const response = await backendRequest(
        `result/${id}/assign-dns`,
        "POST",
        true
    );
    return {
        data: await response.json(),
        status: response.status,
    };
};

/**
 * Fills a scorecard's remaining attempts with DNS and double-checks it with
 * the attempts as checked, in one go (SPEC-020)
 */
export const assignDnsAndDoubleCheck = async (
    resultId: string,
    attempts: Attempt[]
) => {
    const response = await backendRequest(
        `result/${resultId}/assign-dns`,
        "POST",
        true,
        { doubleCheck: true, attempts }
    );
    return {
        data: await response.json(),
        status: response.status,
    };
};

/** Fills several scorecards of a round with DNS, all or none (SPEC-020) */
export const assignDnsInRound = async (
    roundId: string,
    resultIds: string[]
) => {
    const response = await backendRequest(
        `result/round/${roundId}/assign-dns`,
        "POST",
        true,
        { resultIds }
    );
    return {
        data: await response.json(),
        status: response.status,
    };
};

export const getResultsToDoubleCheckByRoundId = async (roundId: string) => {
    const response = await backendRequest(
        `result/round/${roundId}/double-check`,
        "GET",
        true
    );
    return await response.json();
};

export const doubleCheckResult = async (
    resultId: string,
    attempts: Attempt[]
) => {
    const response = await backendRequest(`result/double-check`, "POST", true, {
        resultId,
        attempts,
    });
    return response.status;
};

/** Competitors in the round with no attempts at all */
export const missingPersonsQuery = queryFamily((roundId) =>
    backendQuery<Pick<Person, "id" | "name" | "registrantId" | "wcaId">[]>(
        `result/round/${roundId}/missing-persons`
    )
);

export const getPersonsWithNoResultsByRoundId = async (roundId: string) => {
    const response = await backendRequest(
        `result/round/${roundId}/missing-persons`,
        "GET",
        true
    );
    return await response.json();
};

export const undoDoubleCheck = async (roundId: string) => {
    const response = await backendRequest(
        `result/round/${roundId}/double-check`,
        "DELETE",
        true
    );
    return response.status;
};

/** Checks for one round, or for all of them with an empty round id */
export const resultsChecksQuery = queryFamily((roundId) =>
    backendQuery<Incident[]>(
        `result/checks${roundId ? `?roundId=${roundId}` : ""}`
    )
);

export const getRankingFromPreviousRound = (
    roundId: string,
    registrantId: number,
    wcif?: Competition
) => {
    if (!wcif) return null;
    const previousRoundId =
        roundId.split("-")[0] +
        "-r" +
        (parseInt(roundId.split("-")[1].replace("r", "")) - 1);
    const round = getRoundInfoFromWcif(previousRoundId, wcif);
    if (!round) {
        return null;
    }
    const pos = round.results.find((r) => r.personId === registrantId)?.ranking;
    return pos !== undefined ? pos : null;
};

export const getResultByRoundIdAndPersonId = async (
    roundId: string,
    personId: string
) => {
    const response = await backendRequest(
        `result/round/${roundId}/person/${personId}`,
        "GET",
        true
    );
    return {
        data: await response.json(),
        status: response.status,
    };
};

export const enterScorecard = async (data: {
    roundId: string;
    personId: string;
    attempts: Attempt[];
    newAttempts: AttemptData[];
}) => {
    const response = await backendRequest(
        `attempt/scorecard`,
        "POST",
        true,
        data
    );
    return {
        status: response.status,
        data: await response.json(),
    };
};
