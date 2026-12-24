import { useLiveQuery } from "@/hooks/useLiveQuery";
import { getUserInfo } from "@/lib/auth";
import {
    DelegateGrantPermission,
    MyDelegateGrant,
    myDelegateGrantsQuery,
} from "@/lib/delegateGrants";
import { Result } from "@/lib/interfaces";
import { isDelegate } from "@/lib/permissions";

export interface DelegateAccess {
    /** A delegate or admin: everything is allowed, grants don't matter */
    isDelegate: boolean;
    /** The user's grants that haven't ended, active or waiting */
    grants: MyDelegateGrant[];
    /** Grants whose group is running */
    active: MyDelegateGrant[];
    /** Can open the incidents page: a delegate, or holding a grant */
    canSeeIncidents: boolean;
    /** The user's grants have loaded (always, for a delegate) */
    isLoaded: boolean;
    /** Whether any active grant includes the action; the server checks the competitor */
    can: (permission: DelegateGrantPermission) => boolean;
    /** Whether the user may edit this result's attempts, in a list of many */
    canEditResult: (result: Pick<Result, "roundId" | "person">) => boolean;
}

/**
 * What the signed-in user may do as a delegate: everything for delegates,
 * what a delegate ticked for users with access for a group (SPEC-013).
 */
export const useDelegateAccess = (): DelegateAccess => {
    const delegate = isDelegate();
    const { data } = useLiveQuery(myDelegateGrantsQuery, {
        enabled: !delegate && !!getUserInfo(),
    });
    const grants = delegate ? [] : (data ?? []);
    const active = grants.filter((grant) => grant.active);
    return {
        isDelegate: delegate,
        grants,
        active,
        canSeeIncidents: delegate || grants.length > 0,
        isLoaded: delegate || data !== undefined,
        can: (permission) =>
            delegate ||
            active.some(
                (grant) =>
                    // Every access includes editing
                    permission === "EDIT_ATTEMPT" ||
                    grant.permissions.includes(permission)
            ),
        canEditResult: ({ roundId, person }) =>
            delegate ||
            active.some(
                (grant) =>
                    grant.roundId === roundId &&
                    grant.personIds.includes(person.id)
            ),
    };
};
