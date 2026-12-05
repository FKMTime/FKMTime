import * as React from "react";

const MOBILE_BREAKPOINT = 768;
/** Tailwind's xl: room for a round's table and a result beside it */
const WIDE_BREAKPOINT = 1280;

const subscribeTo = (query: string) => (onChange: () => void) => {
    const mql = window.matchMedia(query);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
};

const subscribeMobile = subscribeTo(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
const isBelowBreakpoint = () => window.innerWidth < MOBILE_BREAKPOINT;

export function useIsMobile() {
    return React.useSyncExternalStore(subscribeMobile, isBelowBreakpoint);
}

const subscribeWide = subscribeTo(`(min-width: ${WIDE_BREAKPOINT}px)`);
const isWide = () => window.innerWidth >= WIDE_BREAKPOINT;

/** At least xl wide, where a page can show a side panel beside its table */
export function useIsWide() {
    return React.useSyncExternalStore(subscribeWide, isWide);
}
