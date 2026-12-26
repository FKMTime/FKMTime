import { Link } from "react-router-dom";

import FKMTimeLogo from "@/Components/shared/FKMTimeLogo";
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from "@/Components/ui/tooltip";
import { NavGroup, NavItem } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { navPrefetchHandlers } from "@/Pages/Main/Layout/prefetchNavigation";

interface DesktopSidebarProps {
    items: NavItem[];
    activeItem?: NavItem;
    unresolvedIncidentsCount: number;
    waitingDevicesCount?: number;
}

interface SidebarBadge {
    count: number;
    /** Red for something that needs handling, blue for something waiting */
    tone: "destructive" | "primary";
    /** Read after the count when the badge is just a dot, e.g. "open" */
    label: string;
}

// Settings lives in the user menu on desktop
const SIDEBAR_GROUPS: NavGroup[] = ["Competition day", "Admin", "Development"];

/**
 * Labelled sidebar from lg up; between md and lg it collapses to icons with
 * tooltips. Hidden below md, where the mobile shell takes over.
 */
const DesktopSidebar = ({
    items,
    activeItem,
    unresolvedIncidentsCount,
    waitingDevicesCount = 0,
}: DesktopSidebarProps) => {
    const badges: Partial<Record<NavItem["id"], SidebarBadge>> = {
        incidents: {
            count: unresolvedIncidentsCount,
            tone: "destructive",
            label: "open",
        },
        devices: {
            count: waitingDevicesCount,
            tone: "primary",
            label: "waiting to connect",
        },
    };
    return (
        <aside className="sticky top-0 hidden h-dvh w-16 shrink-0 flex-col border-r bg-background md:flex lg:w-51">
            <div className="flex h-16 shrink-0 items-center justify-center border-b lg:justify-start lg:pl-5.5">
                <FKMTimeLogo variant="mark" className="h-10 lg:hidden" />
                <FKMTimeLogo className="hidden h-10 lg:block" />
            </div>
            <TooltipProvider delayDuration={200}>
                <nav className="flex flex-1 flex-col gap-5 overflow-y-auto px-2.5 py-4 lg:px-3">
                    {SIDEBAR_GROUPS.map((group, index) => {
                        const groupItems = items.filter(
                            (i) => i.group === group
                        );
                        if (groupItems.length === 0) return null;
                        return (
                            <div key={group} className="flex flex-col gap-0.75">
                                <span className="hidden px-2.5 pb-1.5 text-2xs font-semibold uppercase text-faint lg:block">
                                    {group}
                                </span>
                                {index > 0 && (
                                    <div className="mx-2 mb-1.5 h-px bg-border lg:hidden" />
                                )}
                                {groupItems.map((item) => (
                                    <SidebarLink
                                        key={item.id}
                                        item={item}
                                        isActive={item.id === activeItem?.id}
                                        badge={badges[item.id]}
                                    />
                                ))}
                            </div>
                        );
                    })}
                </nav>
            </TooltipProvider>
        </aside>
    );
};

interface SidebarLinkProps {
    item: NavItem;
    isActive: boolean;
    badge?: SidebarBadge;
}

const SidebarLink = ({ item, isActive, badge }: SidebarLinkProps) => {
    const Icon = item.icon;
    const count = badge?.count ?? 0;
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <Link
                    to={item.to}
                    {...navPrefetchHandlers(item)}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                        "relative flex h-10 items-center justify-center gap-3 rounded-lg px-2.5 text-sm font-medium transition-colors lg:h-9 lg:justify-start",
                        isActive
                            ? "bg-primary font-semibold text-primary-foreground"
                            : "text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                >
                    <Icon
                        className={cn(
                            "size-5 shrink-0 lg:size-4.5",
                            isActive && "fill-current/20"
                        )}
                        strokeWidth={isActive ? 2.25 : 2}
                    />
                    <span className="flex-1 truncate max-lg:sr-only">
                        {item.label}
                    </span>
                    {badge && count > 0 && (
                        <>
                            <span
                                className={cn(
                                    "hidden min-w-6 rounded-full px-1.5 text-center text-xs font-bold leading-6 lg:block",
                                    badge.tone === "destructive"
                                        ? "bg-destructive-soft text-destructive"
                                        : "bg-primary-soft text-primary"
                                )}
                            >
                                {count}
                            </span>
                            <span
                                className={cn(
                                    "absolute right-2 top-1.5 size-2 rounded-full lg:hidden",
                                    badge.tone === "destructive"
                                        ? "bg-destructive"
                                        : "bg-primary-text"
                                )}
                                aria-label={`${count} ${badge.label}`}
                            />
                        </>
                    )}
                </Link>
            </TooltipTrigger>
            <TooltipContent side="right" className="lg:hidden">
                {item.label}
                {count > 0 ? ` · ${count}` : ""}
            </TooltipContent>
        </Tooltip>
    );
};

export default DesktopSidebar;
