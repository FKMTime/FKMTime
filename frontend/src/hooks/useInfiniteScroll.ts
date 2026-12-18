import { useEffect, useRef } from "react";

/** How far below the screen the end of the list starts loading more */
const LOAD_AHEAD_MARGIN = "400px";

/**
 * Calls `onLoadMore` when the element the ref is on scrolls near the screen,
 * e.g. a marker after a list's last row. The observer is set up again on
 * every change of `itemCount`, so when a load still leaves the marker on
 * screen (a tall screen, a short page) the next one starts at once.
 */
export const useInfiniteScroll = <T extends HTMLElement>({
    onLoadMore,
    hasMore,
    itemCount,
}: {
    onLoadMore: () => void;
    /** Off while everything is shown, or while the next rows load */
    hasMore: boolean;
    itemCount: number;
}) => {
    const ref = useRef<T>(null);
    const onLoadMoreRef = useRef(onLoadMore);
    useEffect(() => {
        onLoadMoreRef.current = onLoadMore;
    });

    useEffect(() => {
        const element = ref.current;
        if (!element || !hasMore || typeof IntersectionObserver === "undefined")
            return;

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    observer.disconnect();
                    onLoadMoreRef.current();
                }
            },
            { rootMargin: `0px 0px ${LOAD_AHEAD_MARGIN} 0px` }
        );
        observer.observe(element);
        return () => observer.disconnect();
    }, [hasMore, itemCount]);

    return ref;
};
