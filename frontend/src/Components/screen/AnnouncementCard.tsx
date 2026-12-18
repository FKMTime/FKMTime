import { BellRing, Megaphone } from "lucide-react";

import { activityCodeToName } from "@/lib/activities";
import {
    Announcement,
    GroupAnnouncement,
    groupNumber,
    ManualAnnouncement,
    MAX_ANNOUNCED_NAMES,
    nameColumns,
} from "@/lib/announcements";
import { getEventIconClass } from "@/lib/events";
import { formatClockTime } from "@/lib/time";
import { cn } from "@/lib/utils";

/** Where the "starting soon" card sends people */
export const WAITING_AREA_INSTRUCTION =
    "Please come to the waiting area by the stage.";

interface AnnouncementCardProps {
    announcement: GroupAnnouncement;
    now: Date;
}

const EventIcon = ({ groupId }: { groupId: string }) => (
    <span
        aria-hidden
        className={cn("cubing-icon", getEventIconClass(groupId.split("-r")[0]))}
    />
);

/** The room's colour bar, with its name and the clock */
const RoomBar = ({
    announcement,
    now,
    label,
}: AnnouncementCardProps & { label: string }) => (
    <header className="flex items-center gap-4 px-10 pt-6">
        <span
            aria-hidden
            className="size-6 shrink-0 rounded-full"
            style={{ backgroundColor: announcement.roomColor }}
        />
        <p className="min-w-0 flex-1 truncate text-3xl font-bold">{label}</p>
        <span className="text-3xl font-bold tabular-nums">
            {formatClockTime(now)}
        </span>
    </header>
);

/** "Now in Main hall": the group a room just started, with its competitors */
const GroupStartedCard = ({ announcement, now }: AnnouncementCardProps) => {
    const { competitors, next, groupId } = announcement;
    const tooMany = competitors.length > MAX_ANNOUNCED_NAMES;
    return (
        <>
            <RoomBar
                announcement={announcement}
                now={now}
                label={`Now in ${announcement.roomName}`}
            />
            <h2 className="flex items-center gap-4 px-10 pt-4 text-5xl font-bold tracking-[-0.02em]">
                <BellRing
                    aria-hidden
                    className="size-11 shrink-0"
                    style={{ color: announcement.roomColor }}
                />
                <EventIcon groupId={groupId} />
                {activityCodeToName(groupId)}
            </h2>
            <div className="min-h-0 flex-1 px-10 pt-8">
                {tooMany ? (
                    <p className="text-4xl text-muted-foreground">
                        Competitors in group {groupNumber(groupId)}: see the
                        list at the door
                    </p>
                ) : (
                    <ul
                        aria-label="Competitors"
                        className="grid gap-x-10 gap-y-2"
                        style={{
                            gridTemplateColumns: `repeat(${nameColumns(competitors.length)}, minmax(0, 1fr))`,
                            fontSize:
                                competitors.length > 24 ? "1.75rem" : "2.25rem",
                        }}
                    >
                        {competitors.map((name) => (
                            <li key={name} className="truncate font-semibold">
                                {name}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            {next && (
                <footer className="border-t px-10 py-5 text-3xl text-muted-foreground">
                    Next: group {groupNumber(next.groupId)} at about{" "}
                    {formatClockTime(next.estimatedStart)}
                </footer>
            )}
        </>
    );
};

/**
 * "Group 4 is starting soon": one sentence that reads from the back of the
 * hall, so the next group heads to the waiting area
 */
const GroupNextCard = ({ announcement, now }: AnnouncementCardProps) => {
    const { groupId } = announcement;
    return (
        <>
            <RoomBar
                announcement={announcement}
                now={now}
                label={announcement.roomName}
            />
            <div className="flex flex-1 flex-col justify-center px-10">
                <p className="flex items-center gap-4 text-5xl font-bold">
                    <EventIcon groupId={groupId} />
                    {activityCodeToName(groupId.split("-g")[0])}
                </p>
                <p className="text-[10rem] leading-none font-black tracking-[-0.04em]">
                    Group {groupNumber(groupId)}
                </p>
                <p
                    className="text-6xl font-bold"
                    style={{ color: announcement.roomColor }}
                >
                    is starting soon
                </p>
            </div>
            <footer className="border-t px-10 py-6 text-3xl font-semibold">
                {announcement.instruction ?? WAITING_AREA_INSTRUCTION}
            </footer>
        </>
    );
};

/** A message an organiser put up: lunch, awards, a reminder */
const MessageCard = ({
    announcement,
    now,
}: {
    announcement: ManualAnnouncement;
    now: Date;
}) => (
    <>
        <header className="flex items-center gap-4 px-10 pt-6">
            <Megaphone aria-hidden className="size-8 shrink-0 text-primary" />
            <p className="min-w-0 flex-1 truncate text-3xl font-bold">
                Announcement
            </p>
            <span className="text-3xl font-bold tabular-nums">
                {formatClockTime(now)}
            </span>
        </header>
        <div className="flex flex-1 flex-col items-center justify-center gap-6 px-10 text-center">
            <p className="text-8xl font-bold tracking-[-0.02em] text-balance">
                {announcement.title}
            </p>
            {announcement.subtitle && (
                <p className="text-5xl text-muted-foreground text-balance">
                    {announcement.subtitle}
                </p>
            )}
        </div>
    </>
);

const cardLabel = (announcement: Announcement) =>
    announcement.kind === "manual"
        ? announcement.title
        : announcement.kind === "groupStarted"
          ? `Now in ${announcement.roomName}`
          : "Starting soon";

/**
 * A full-stage card over the slides when a room starts a group, or for an
 * organiser's message (SPEC-022). The slides keep running underneath, so
 * the screen goes back to where it was.
 */
const AnnouncementCard = ({
    announcement,
    now,
}: {
    announcement: Announcement;
    now: Date;
}) => (
    <section
        role="alert"
        aria-label={cardLabel(announcement)}
        className="absolute inset-0 z-20 flex flex-col bg-background"
    >
        {announcement.kind === "manual" ? (
            <>
                <div aria-hidden className="h-3 shrink-0 bg-primary" />
                <MessageCard announcement={announcement} now={now} />
            </>
        ) : (
            <>
                <div
                    aria-hidden
                    className="h-3 shrink-0"
                    style={{ backgroundColor: announcement.roomColor }}
                />
                {announcement.kind === "groupStarted" ? (
                    <GroupStartedCard announcement={announcement} now={now} />
                ) : (
                    <GroupNextCard announcement={announcement} now={now} />
                )}
            </>
        )}
    </section>
);

/**
 * The "starting soon" card kept up as a slide, for a screen by the waiting
 * area (SPEC-022). It covers the stage like the card does, but isn't an
 * alert: nothing new came up.
 */
export const StartingSoonSlide = ({
    announcement,
    now,
}: AnnouncementCardProps) => (
    <section
        aria-label="Starting soon"
        className="absolute inset-0 z-10 flex flex-col bg-background"
    >
        <div
            aria-hidden
            className="h-3 shrink-0"
            style={{ backgroundColor: announcement.roomColor }}
        />
        <GroupNextCard announcement={announcement} now={now} />
    </section>
);

export default AnnouncementCard;
