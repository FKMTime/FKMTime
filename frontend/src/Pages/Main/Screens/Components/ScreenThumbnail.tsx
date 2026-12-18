import { Megaphone, MonitorOff, Presentation } from "lucide-react";

import { describeShowing, offlineFor, ScreenView } from "@/lib/screens";
import { formatClockTime } from "@/lib/time";
import { cn } from "@/lib/utils";

interface ScreenThumbnailProps {
    screen: ScreenView;
    now: number;
}

/**
 * What the screen reports it shows, as a small 16:9 tile: a message or the
 * clock as on the screen, a slide by its title (SPEC-022)
 */
const ScreenThumbnail = ({ screen, now }: ScreenThumbnailProps) => {
    const showing = screen.status?.showing;
    const base =
        "flex aspect-video w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border p-3 text-center";

    if (!screen.online) {
        return (
            <div className={cn(base, "bg-muted text-muted-foreground")}>
                <MonitorOff className="size-6" aria-hidden />
                <span className="text-xs font-semibold">
                    {offlineFor(screen.lastSeenAt, now)}
                </span>
            </div>
        );
    }
    if (!showing) {
        return (
            <div className={cn(base, "bg-muted text-muted-foreground")}>
                <span className="text-xs">Starting…</span>
            </div>
        );
    }
    switch (showing.kind) {
        case "identify":
            return (
                <div className={cn(base, "bg-primary text-primary-foreground")}>
                    <span className="text-sm font-bold">{screen.name}</span>
                </div>
            );
        case "message":
            return (
                <div className={cn(base, "bg-background")}>
                    <span className="line-clamp-2 text-sm font-bold">
                        {showing.text}
                    </span>
                    {showing.subtitle && (
                        <span className="line-clamp-1 text-[11px] text-muted-foreground">
                            {showing.subtitle}
                        </span>
                    )}
                </div>
            );
        case "blank":
            return (
                <div className={cn(base, "bg-background")}>
                    <span className="text-2xl font-bold tabular-nums">
                        {formatClockTime(new Date(now))}
                    </span>
                </div>
            );
        default: {
            const Icon =
                showing.kind === "announcement" ? Megaphone : Presentation;
            return (
                <div className={cn(base, "bg-background")}>
                    <Icon className="size-5 text-primary" aria-hidden />
                    <span className="line-clamp-2 text-xs font-semibold">
                        {describeShowing(showing)}
                    </span>
                </div>
            );
        }
    }
};

export default ScreenThumbnail;
