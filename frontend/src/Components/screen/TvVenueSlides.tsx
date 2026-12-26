import { activityCodeToName } from "@/lib/activities";
import { getEventIconClass } from "@/lib/events";
import { formatTimeRange } from "@/lib/schedule";
import { formatClockTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
    MissingInGroup,
    RoomNowNext,
    ScheduleItem,
    VOLUNTEER_ROLE_LABELS,
} from "@/lib/venueSlides";

/** Rows of the schedule that fit on the stage */
const SCHEDULE_ROWS = 9;

const EventIcon = ({ code }: { code: string }) => (
    <span
        aria-hidden
        className={cn("cubing-icon", getEventIconClass(code.split("-r")[0]))}
    />
);

const RoomDot = ({ color }: { color: string }) => (
    <span
        aria-hidden
        className="size-5 shrink-0 rounded-full"
        style={{ backgroundColor: color }}
    />
);

const Empty = ({ children }: { children: string }) => (
    <p className="py-24 text-center text-4xl text-muted-foreground">
        {children}
    </p>
);

/** For each room: the group running and the one after it (SPEC-022) */
export const TvNowNextSlide = ({ rooms }: { rooms: RoomNowNext[] }) => {
    const shown = rooms.filter((r) => r.current.length > 0 || r.next);
    if (shown.length === 0) {
        return <Empty>Nothing more on the schedule today</Empty>;
    }
    return (
        <ul className="flex flex-col gap-6">
            {shown.map(({ room, current, next }) => (
                <li
                    key={room.id}
                    className="flex flex-col gap-3 rounded-lg border p-6"
                >
                    <p className="flex items-center gap-3 text-2xl font-bold">
                        <RoomDot color={room.color} />
                        {room.name}
                    </p>
                    <div className="grid grid-cols-2 gap-8">
                        <div>
                            <p className="text-lg font-semibold text-muted-foreground uppercase">
                                Now
                            </p>
                            {current.length === 0 ? (
                                <p className="text-3xl text-muted-foreground">
                                    Nothing running
                                </p>
                            ) : (
                                current.map((groupId) => (
                                    <p
                                        key={groupId}
                                        className="flex items-center gap-3 text-3xl font-bold"
                                    >
                                        <EventIcon code={groupId} />
                                        {activityCodeToName(groupId)}
                                    </p>
                                ))
                            )}
                        </div>
                        <div>
                            <p className="text-lg font-semibold text-muted-foreground uppercase">
                                Next
                            </p>
                            {next ? (
                                <p className="flex items-center gap-3 text-3xl font-bold">
                                    <EventIcon code={next.groupId} />
                                    <span className="min-w-0 truncate">
                                        {activityCodeToName(next.groupId)}
                                    </span>
                                    <span className="ml-auto shrink-0 font-semibold text-muted-foreground tabular-nums">
                                        about{" "}
                                        {formatClockTime(next.estimatedStart)}
                                    </span>
                                </p>
                            ) : (
                                <p className="text-3xl text-muted-foreground">
                                    Nothing more today
                                </p>
                            )}
                        </div>
                    </div>
                </li>
            ))}
        </ul>
    );
};

/**
 * The volunteers who haven't come to the group running, a column per job,
 * so whoever sees their name heads to the room (SPEC-022)
 */
export const TvVolunteersSlide = ({
    groups,
}: {
    groups: MissingInGroup[] | undefined;
}) => {
    if (!groups) return null;
    const missing = groups.filter((group) =>
        group.roles.some((role) => role.missing.length > 0)
    );
    if (missing.length === 0) {
        return <Empty>All volunteers are here</Empty>;
    }
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-5">
            {missing.map((group) => (
                <section
                    key={`${group.roomId}-${group.groupId}`}
                    className="flex min-h-0 flex-col gap-3"
                >
                    <p className="flex items-center gap-3 text-2xl font-bold">
                        <RoomDot color={group.roomColor} />
                        {group.roomName} · {activityCodeToName(group.groupId)}
                    </p>
                    <div className="grid grid-cols-3 gap-8">
                        {group.roles
                            .filter((role) => role.total > 0)
                            .map((role) => (
                                <div key={role.role} className="min-w-0">
                                    <p className="border-b pb-1 text-xl font-semibold">
                                        {VOLUNTEER_ROLE_LABELS[role.role]}{" "}
                                        <span className="font-normal text-muted-foreground">
                                            {role.missing.length} of{" "}
                                            {role.total} missing
                                        </span>
                                    </p>
                                    <ul className="pt-2 text-2xl">
                                        {role.missing.map((person) => (
                                            <li
                                                key={person.name}
                                                className="flex gap-3 py-0.5"
                                            >
                                                <span className="min-w-0 truncate font-semibold">
                                                    {person.name}
                                                </span>
                                                {person.station && (
                                                    <span className="ml-auto shrink-0 text-muted-foreground">
                                                        {person.station}
                                                    </span>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            ))}
                    </div>
                </section>
            ))}
            <p className="mt-auto border-t pt-4 text-2xl font-semibold">
                If you see your name, please come to the room now.
            </p>
        </div>
    );
};

/** The rest of today's schedule, with what is running highlighted */
export const TvScheduleSlide = ({
    items,
    showRooms,
}: {
    items: ScheduleItem[];
    showRooms: boolean;
}) => {
    if (items.length === 0) {
        return <Empty>Nothing more on the schedule today</Empty>;
    }
    return (
        <ul className="flex flex-col">
            {items.slice(0, SCHEDULE_ROWS).map((item) => (
                <li
                    key={item.id}
                    aria-current={item.isRunning || undefined}
                    className={cn(
                        "flex items-center gap-6 rounded-lg px-4 py-2.5 text-2xl",
                        item.isRunning && "bg-primary-soft font-bold"
                    )}
                >
                    <span className="w-48 shrink-0 tabular-nums text-muted-foreground">
                        {formatTimeRange(
                            item.startTime,
                            item.endTime,
                            item.timezone
                        )}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-semibold">
                        {item.name}
                    </span>
                    {item.isRunning && (
                        <span className="shrink-0 rounded-md bg-success px-2.5 py-0.5 text-xl text-success-foreground">
                            Now
                        </span>
                    )}
                    {showRooms && (
                        <span className="flex w-56 shrink-0 items-center gap-2 text-xl text-muted-foreground">
                            <RoomDot color={item.roomColor} />
                            <span className="truncate">{item.roomName}</span>
                        </span>
                    )}
                </li>
            ))}
        </ul>
    );
};
