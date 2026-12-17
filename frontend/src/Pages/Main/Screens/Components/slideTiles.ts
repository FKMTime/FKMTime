import {
    CalendarClock,
    CalendarDays,
    Hourglass,
    LucideIcon,
    Radio,
    Swords,
    Trophy,
    UserX,
} from "lucide-react";

import { SlideType } from "@/lib/screens";
import { cn } from "@/lib/utils";

export const SLIDE_ICONS: Record<SlideType, LucideIcon> = {
    live: Radio,
    results: Trophy,
    h2h: Swords,
    nowNext: CalendarClock,
    schedule: CalendarDays,
    startingSoon: Hourglass,
    volunteers: UserX,
};

/** The frame of a tile, highlighted while it's chosen */
export const tileFrame = (chosen: boolean) =>
    cn(
        "rounded-lg border text-[13px] font-semibold transition-colors",
        chosen
            ? "border-primary bg-primary-soft text-primary"
            : "bg-card hover:bg-accent"
    );
