import { useEffect } from "react";
import {
    NavigationType,
    useMatches,
    useNavigationType,
} from "react-router-dom";

/**
 * Opens each new page of a shell at its top. Going back is left to the
 * browser, which puts the page where it was. Changing the round, the tab or
 * the incident within a page isn't a new page, so its scroll stays.
 */
export const useScrollToTop = () => {
    const matches = useMatches();
    const pageId = (matches[1] ?? matches[0])?.id;
    const navigationType = useNavigationType();

    useEffect(() => {
        if (navigationType !== NavigationType.Pop) window.scrollTo(0, 0);
        // Only when the page changes: the navigation type can change without it
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pageId]);
};
