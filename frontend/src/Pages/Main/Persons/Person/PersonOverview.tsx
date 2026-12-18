import { ChevronRight, CircleAlert, ShieldAlert } from "lucide-react";
import { ReactNode } from "react";
import { Link } from "react-router-dom";

import EmptyState from "@/Components/shared/EmptyState";
import { Button } from "@/Components/ui/button";
import { average, best } from "@/lib/average";
import { getEventIconClass, getEventName } from "@/lib/events";
import {
    AttemptStatus,
    Incident,
    PersonIncidents,
    PersonPhone,
    Result,
    Warning,
} from "@/lib/interfaces";
import { PersonScheduleEntry, venueDay } from "@/lib/personSchedule";
import { resultToString } from "@/lib/resultFormatters";
import { formatCompetitionDay, formatTimeRange } from "@/lib/schedule";
import { cn, getSubmittedAttempts, shortRoundName } from "@/lib/utils";

import PersonPhones from "./PersonPhones";

interface PersonOverviewProps {
    personId: string;
    /** The person's tabs, e.g. "/persons/p1" */
    basePath: string;
    /** Events the person registered for, in the competition's order */
    eventIds: string[];
    schedule: PersonScheduleEntry[];
    /** Null while loading or when the competition has no results */
    results: Result[] | null;
    /** Null while loading or for people who can't see them */
    incidents: PersonIncidents | null;
    warnings: Warning[] | null;
    /** Phones linked to the person; none or left out shows nothing */
    phones?: PersonPhone[];
    now: Date;
}

const isOngoing = (entry: PersonScheduleEntry, now: Date) =>
    new Date(entry.startTime) <= now && now < new Date(entry.endTime);

const groupNumber = (activityCode: string) => activityCode.split("-g")[1];

/** "today" or "Sun 19 Apr", in the venue's timezone */
const dayLabel = (entry: PersonScheduleEntry, now: Date) => {
    const day = venueDay(entry.startTime, entry.timezone);
    return day === venueDay(now.toISOString(), entry.timezone)
        ? "today"
        : formatCompetitionDay(day);
};

const clockTime = (time: string, timezone: string) =>
    new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: timezone,
    }).format(new Date(time));

/** The person's day at a glance: what's wrong, where they are, their events */
const PersonOverview = ({
    personId,
    basePath,
    eventIds,
    schedule,
    results,
    incidents,
    warnings,
    phones,
    now,
}: PersonOverviewProps) => (
    <div className="flex flex-col gap-5">
        {schedule.length === 0 && eventIds.length === 0 && (
            <EmptyState>No events or assignments.</EmptyState>
        )}
        <NeedsAttention
            personId={personId}
            basePath={basePath}
            incidents={incidents}
            warnings={warnings}
        />
        {schedule.length > 0 && <NowAndNext schedule={schedule} now={now} />}
        {eventIds.length > 0 && (
            <PersonEvents
                basePath={basePath}
                eventIds={eventIds}
                schedule={schedule}
                results={results}
                now={now}
            />
        )}
        {!!phones?.length && <PersonPhones phones={phones} />}
    </div>
);

const AttentionRow = ({
    to,
    icon,
    title,
    detail,
}: {
    to: string;
    icon: ReactNode;
    title: string;
    detail: string;
}) => (
    <li>
        <Link
            to={to}
            className="flex items-center gap-3 px-4 py-3 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 md:px-5"
        >
            <span
                aria-hidden
                className="shrink-0 text-destructive [&>svg]:size-[18px]"
            >
                {icon}
            </span>
            <span className="min-w-0 flex-1">
                <span className="font-semibold text-destructive">{title}</span>
                <span className="block truncate">{detail}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-destructive" />
        </Link>
    </li>
);

const incidentDetail = (incident: Incident, personId: string) =>
    [
        `${shortRoundName(incident.result.roundId)}, attempt ${incident.attemptNumber}`,
        incident.result.person.id !== personId
            ? `Judged ${incident.result.person.name}`
            : incident.judge && `Judge ${incident.judge.name}`,
    ]
        .filter(Boolean)
        .join(" · ");

/** Open incidents and warnings, each a link to where it's dealt with */
const NeedsAttention = ({
    personId,
    basePath,
    incidents,
    warnings,
}: {
    personId: string;
    basePath: string;
    incidents: PersonIncidents | null;
    warnings: Warning[] | null;
}) => {
    const open = (incidents?.attempts ?? []).filter(
        (incident) => incident.status === AttemptStatus.UNRESOLVED
    );
    const warningCount = warnings?.length ?? 0;
    if (open.length === 0 && warningCount === 0) return null;
    return (
        <section aria-label="Needs attention">
            <ul className="flex flex-col divide-y divide-destructive/15 overflow-hidden rounded-mobile-card bg-destructive-soft md:rounded-2xl">
                {open.map((incident) => (
                    <AttentionRow
                        key={incident.id}
                        to={`/incidents/${incident.id}`}
                        icon={<CircleAlert />}
                        title="Open incident"
                        detail={incidentDetail(incident, personId)}
                    />
                ))}
                {warnings && warningCount > 0 && (
                    <AttentionRow
                        to={`${basePath}/warnings`}
                        icon={<ShieldAlert />}
                        title={
                            warningCount === 1
                                ? "1 warning"
                                : `${warningCount} warnings`
                        }
                        detail={warnings[0].description}
                    />
                )}
            </ul>
        </section>
    );
};

const activityLabel = (entry: PersonScheduleEntry) =>
    `${entry.isCompetitor ? "Competing" : entry.role} · ${entry.name}`;

const ScheduleSlot = ({
    label,
    entry,
    empty,
    isLive,
}: {
    label: string;
    entry?: PersonScheduleEntry;
    empty: string;
    isLive: boolean;
}) => (
    <div
        className={cn(
            "flex min-w-0 flex-col gap-1 px-4 py-3 md:px-5",
            isLive && "bg-primary-soft"
        )}
    >
        <h3
            className={cn(
                "text-xs font-semibold",
                isLive ? "text-primary" : "text-muted-foreground"
            )}
        >
            {label}
        </h3>
        {entry ? (
            <>
                <p className="flex min-w-0 items-center gap-2 font-semibold">
                    {!entry.activityCode.startsWith("other") && (
                        <span
                            aria-hidden
                            className={cn(
                                "cubing-icon text-[17px]",
                                getEventIconClass(
                                    entry.activityCode.split("-")[0]
                                )
                            )}
                        />
                    )}
                    <span className="truncate">{activityLabel(entry)}</span>
                </p>
                <p className="truncate text-[13px] text-muted-foreground">
                    {[
                        formatTimeRange(
                            entry.startTime,
                            entry.endTime,
                            entry.timezone
                        ),
                        entry.roomName,
                        entry.stationNumber && `Station ${entry.stationNumber}`,
                    ]
                        .filter(Boolean)
                        .join(" · ")}
                </p>
            </>
        ) : (
            <p className="text-sm text-muted-foreground">{empty}</p>
        )}
    </div>
);

/** Where the person is now and where they go next */
const NowAndNext = ({
    schedule,
    now,
}: {
    schedule: PersonScheduleEntry[];
    now: Date;
}) => {
    const current = schedule.find((entry) => isOngoing(entry, now));
    const next = schedule.find((entry) => new Date(entry.startTime) > now);
    return (
        <section
            aria-label="Now and next"
            className="grid divide-y overflow-hidden rounded-mobile-card border bg-card md:grid-cols-2 md:divide-x md:divide-y-0 md:rounded-2xl"
        >
            <ScheduleSlot
                label={
                    current
                        ? `Now · until ${clockTime(current.endTime, current.timezone)}`
                        : "Now"
                }
                entry={current}
                empty="Nothing right now"
                isLive={!!current}
            />
            <ScheduleSlot
                label={next ? `Next · ${dayLabel(next, now)}` : "Next"}
                entry={next}
                empty="Nothing else scheduled"
                isLive={false}
            />
        </section>
    );
};

/** "R1 avg 11.42" from the latest round with a result, if any */
const latestResult = (eventId: string, results: Result[] | null) => {
    const latest = (results ?? [])
        .filter((result) => result.eventId === eventId && !result.removedAt)
        .sort(
            (a, b) => +b.roundId.split("-r")[1] - +a.roundId.split("-r")[1]
        )[0];
    if (!latest) return null;
    const submitted = getSubmittedAttempts(latest.attempts);
    if (submitted.length === 0) return null;
    const resultAverage = average(submitted);
    return {
        round: `R${latest.roundId.split("-r")[1]}`,
        label: resultAverage ? "avg" : "best",
        value: resultToString(resultAverage || best(submitted)),
    };
};

/** One line per event: the latest result, or when they compete next */
const PersonEvents = ({
    basePath,
    eventIds,
    schedule,
    results,
    now,
}: {
    basePath: string;
    eventIds: string[];
    schedule: PersonScheduleEntry[];
    results: Result[] | null;
    now: Date;
}) => {
    const status = (eventId: string) => {
        const competing = schedule.find(
            (entry) =>
                entry.isCompetitor &&
                entry.activityCode.split("-")[0] === eventId &&
                new Date(entry.endTime) > now
        );
        if (competing && isOngoing(competing, now))
            return (
                <span className="font-semibold text-primary">
                    Competing now
                </span>
            );
        const result = latestResult(eventId, results);
        if (result)
            return (
                <>
                    {result.round} {result.label}{" "}
                    <b className="text-foreground">{result.value}</b>
                </>
            );
        if (!competing) return null;
        const day = dayLabel(competing, now);
        const group = groupNumber(competing.activityCode);
        return [
            `${day === "today" ? "" : `${day}, `}${clockTime(competing.startTime, competing.timezone)}`,
            group && `Group ${group}`,
        ]
            .filter(Boolean)
            .join(" · ");
    };

    return (
        <section className="flex flex-col gap-2">
            <div className="flex min-h-8 items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-muted-foreground">
                    Events
                </h3>
                {!!results?.length && (
                    <Button variant="ghost" size="sm" asChild>
                        <Link to={`${basePath}/results`}>All results</Link>
                    </Button>
                )}
            </div>
            <ul className="flex flex-col divide-y overflow-hidden rounded-mobile-card border bg-card md:rounded-2xl">
                {eventIds.map((eventId) => (
                    <li
                        key={eventId}
                        className="flex items-center gap-3 px-4 py-3 md:px-5"
                    >
                        <span
                            aria-hidden
                            className={cn(
                                "cubing-icon text-[17px]",
                                getEventIconClass(eventId)
                            )}
                        />
                        <span className="min-w-0 flex-1 truncate font-semibold">
                            {getEventName(eventId) || eventId}
                        </span>
                        <span className="shrink-0 text-sm text-muted-foreground">
                            {status(eventId)}
                        </span>
                    </li>
                ))}
            </ul>
        </section>
    );
};

export default PersonOverview;
