import { Megaphone, X } from "lucide-react";

import { Button } from "@/Components/ui/button";
import { useToast } from "@/hooks/useToast";
import {
    clearAnnouncement,
    describeTarget,
    isMessageUp,
    ManualAnnouncement,
} from "@/lib/announcements";
import { Room } from "@/lib/interfaces";
import { ScreenView } from "@/lib/screens";
import { formatClockTime } from "@/lib/time";

interface ActiveAnnouncementsProps {
    announcements: ManualAnnouncement[];
    rooms: Room[];
    screens: ScreenView[];
    now: number;
}

/** The messages on the screens now, each with a button to take it down */
const ActiveAnnouncements = ({
    announcements,
    rooms,
    screens,
    now,
}: ActiveAnnouncementsProps) => {
    const { toast } = useToast();
    const shown = announcements.filter((a) => isMessageUp(a, now));
    if (shown.length === 0) return null;

    const clear = async (id: string) => {
        const outcome = await clearAnnouncement(id);
        if (!outcome.ok) {
            toast({
                title: "Couldn't do that",
                description: outcome.message,
                variant: "destructive",
            });
        }
    };

    return (
        <section
            aria-label="On the screens now"
            className="flex flex-col gap-2"
        >
            {shown.map((announcement) => (
                <div
                    key={announcement.id}
                    className="flex items-center gap-3 rounded-xl border bg-card py-2.5 pl-4 pr-2.5"
                >
                    <Megaphone
                        className="size-5 shrink-0 text-primary"
                        aria-hidden
                    />
                    <div className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-semibold">
                            {announcement.title}
                        </span>
                        <span className="truncate text-[13px] text-muted-foreground">
                            {describeTarget(announcement, rooms, screens)} ·{" "}
                            {announcement.showUntil
                                ? `until ${formatClockTime(announcement.showUntil)}`
                                : "until cleared"}
                        </span>
                    </div>
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void clear(announcement.id)}
                    >
                        <X />
                        Clear
                    </Button>
                </div>
            ))}
        </section>
    );
};

export default ActiveAnnouncements;
