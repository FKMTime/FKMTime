import { LogIn, Tv } from "lucide-react";
import { Link, matchPath, useLocation } from "react-router-dom";

import FKMTimeLogo from "@/Components/shared/FKMTimeLogo";
import { getEventIconClass } from "@/lib/events";
import { cn } from "@/lib/utils";

import {
    getActivePublicNavId,
    getPublicNavItems,
    getShortRoundLabel,
} from "./publicNavigation";

interface PublicSidebarProps {
    /** Shown as sub-items under Results */
    liveRoundIds: string[];
    /** Head-to-head rounds, each with a Bracket item after Results */
    h2hRoundIds?: string[];
}

const PublicSidebar = ({
    liveRoundIds,
    h2hRoundIds = [],
}: PublicSidebarProps) => {
    const { pathname } = useLocation();
    const activeId = getActivePublicNavId(pathname);
    const roundId = matchPath("/public/results/:id", pathname)?.params.id;

    return (
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r bg-card min-[760px]:flex">
            <div className="flex justify-center border-b p-4">
                <FKMTimeLogo className="h-auto w-44" />
            </div>
            <nav
                aria-label="Public display"
                className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-3"
            >
                <span className="px-2.5 pb-1.5 pt-1 text-xs font-semibold text-faint">
                    Public display
                </span>
                {getPublicNavItems(h2hRoundIds).map(
                    ({ id, label, icon: Icon, to }) => {
                        const isActive = id === activeId;
                        const rounds = id === "results" ? liveRoundIds : [];
                        // Its round below is the current page then
                        const isRoundListed =
                            isActive && !!roundId && rounds.includes(roundId);
                        return (
                            <div key={id} className="flex flex-col gap-0.5">
                                <Link
                                    to={to}
                                    aria-current={
                                        isActive && !roundId
                                            ? "page"
                                            : undefined
                                    }
                                    className={cn(
                                        "flex h-[38px] items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors",
                                        isActive && !isRoundListed
                                            ? "bg-primary font-semibold text-primary-foreground"
                                            : "text-foreground hover:bg-accent",
                                        isRoundListed
                                            ? "font-semibold"
                                            : !isActive && "font-medium"
                                    )}
                                >
                                    <Icon
                                        className={cn(
                                            "size-5 shrink-0",
                                            isActive && "fill-current/20"
                                        )}
                                        strokeWidth={isActive ? 2.25 : 2}
                                    />
                                    {label}
                                </Link>
                                {rounds.length > 0 && (
                                    <div className="mb-1 ml-5 mt-0.5 flex flex-col gap-0.5 border-l pl-2.5">
                                        {rounds.map((liveRoundId) => {
                                            const isRoundActive =
                                                isActive &&
                                                liveRoundId === roundId;
                                            return (
                                                <Link
                                                    key={liveRoundId}
                                                    to={`/public/results/${liveRoundId}`}
                                                    aria-current={
                                                        isRoundActive
                                                            ? "page"
                                                            : undefined
                                                    }
                                                    className={cn(
                                                        "flex h-[34px] items-center gap-2 rounded-lg px-2.5 text-[13px] transition-colors",
                                                        isRoundActive
                                                            ? "bg-primary font-semibold text-primary-foreground"
                                                            : "font-medium text-foreground hover:bg-accent"
                                                    )}
                                                >
                                                    <span
                                                        aria-hidden
                                                        className={cn(
                                                            "cubing-icon text-[15px]",
                                                            getEventIconClass(
                                                                liveRoundId.split(
                                                                    "-"
                                                                )[0]
                                                            )
                                                        )}
                                                    />
                                                    {getShortRoundLabel(
                                                        liveRoundId
                                                    )}
                                                </Link>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        );
                    }
                )}
            </nav>
            <div className="flex flex-col gap-0.5 border-t p-3">
                <Link
                    to="/public/tv"
                    className="flex h-[38px] items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                    <Tv className="size-5 shrink-0" />
                    TV view
                </Link>
                <Link
                    to="/auth/login"
                    className="flex h-[38px] items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                    <LogIn className="size-5 shrink-0" />
                    Staff sign in
                </Link>
            </div>
        </aside>
    );
};

export default PublicSidebar;
