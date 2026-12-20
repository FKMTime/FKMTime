import { UserInfo } from "@/lib/interfaces";
import { prettyUserRoleName } from "@/lib/utils";

const ROLE_PRIORITY = [
    "ADMIN",
    "DELEGATE",
    "ORGANIZER",
    "STAGE_LEADER",
    "STAFF",
];

/** "Delegate · WCA account" */
export const getAccountDescription = (userInfo: UserInfo) => {
    const role = ROLE_PRIORITY.find((r) =>
        userInfo.roles.map(String).includes(r)
    );
    const account = userInfo.teamAccount
        ? "FKMTime team"
        : userInfo.wcaAccessToken
          ? "WCA account"
          : "Panel account";
    return role ? `${prettyUserRoleName(role)} · ${account}` : account;
};
