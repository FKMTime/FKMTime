import { useAtomValue } from "jotai";
import { useEffect, useRef } from "react";

import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useNavItems } from "@/hooks/useNavItems";
import { competitionAtom } from "@/lib/atoms";
import { NavId } from "@/lib/navigation";
import {
    closePageTip,
    getPageTip,
    getTipPage,
    getWelcome,
    pageTipsQuery,
} from "@/lib/pageTips";
import {
    isDelegate,
    isOrganizerOrDelegate,
    isStageLeaderOrOrganizerOrDelegate,
} from "@/lib/permissions";

/** The welcome or tip the current page shows, if any */
export const usePageTip = () => {
    const { activeItem, pathname } = useNavItems();
    const competition = useAtomValue(competitionAtom);
    const { data: tips } = useLiveQuery(pageTipsQuery);

    const page = getTipPage(pathname, activeItem);
    const isWelcome = page === "home" && tips?.enabled === null;
    const isTip = !!page && !!tips?.enabled && !tips.seen.includes(page);
    const context = {
        useFkmTimeDevices: !!competition?.useFkmTimeDevices,
        isDelegate: isDelegate(),
        isOrganizerOrDelegate: isOrganizerOrDelegate(),
        isStageLeaderOrAbove: isStageLeaderOrOrganizerOrDelegate(),
    };
    const content = isWelcome
        ? getWelcome(context)
        : isTip
          ? getPageTip(page, context)
          : null;

    return { page, isWelcome, content };
};

/** Closes a page's tip once the user leaves the page without answering it */
export const useClosePageTipOnLeave = () => {
    const { page, content } = usePageTip();
    const shownPage = content ? page : null;
    const lastShown = useRef<NavId | null>(null);
    useEffect(() => {
        if (lastShown.current && lastShown.current !== page)
            closePageTip(lastShown.current);
        lastShown.current = shownPage;
    }, [page, shownPage]);
};
