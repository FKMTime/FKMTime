import { FKMTimeHistory, Person } from "./interfaces";

/**
 * Known to be at their first FKMTime competition: the cloud counted no
 * earlier one in any role. Unknown counts don't count as new.
 */
export const isFirstFKMTimeCompetition = (person: Person) => {
    const history = person.fkmTimeHistory;
    return (
        !!history &&
        history.competed === 0 &&
        history.judged === 0 &&
        history.scrambled === 0 &&
        history.ran === 0
    );
};

const ROLES: [keyof Omit<FKMTimeHistory, "fetchedAt">, string][] = [
    ["competed", "Competed"],
    ["judged", "Judged"],
    ["scrambled", "Scrambled"],
    ["ran", "Ran"],
];

/** "Competed at 2 · Judged at 1", the roles they had at earlier ones */
export const earlierFKMTimeRoles = (history: FKMTimeHistory) =>
    ROLES.filter(([role]) => history[role] > 0)
        .map(([role, label]) => `${label} at ${history[role]}`)
        .join(" · ");
