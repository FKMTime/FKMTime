import { LucideIcon } from "lucide-react";
import { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { tileFrame } from "./slideTiles";

interface TileProps {
    icon: LucideIcon;
    chosen: boolean;
    onClick: () => void;
    children: ReactNode;
    className?: string;
}

/** A choice shown as a button with an icon, pressed while it's chosen */
const SlideTile = ({
    icon: Icon,
    chosen,
    onClick,
    children,
    className,
}: TileProps) => (
    <button
        type="button"
        aria-pressed={chosen}
        onClick={onClick}
        className={cn(
            "flex min-h-11 items-center gap-2 px-3 py-2 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40",
            className ?? tileFrame(chosen)
        )}
    >
        <Icon
            className={cn(
                "size-4 shrink-0",
                !chosen && "text-muted-foreground"
            )}
        />
        {children}
    </button>
);

export default SlideTile;
