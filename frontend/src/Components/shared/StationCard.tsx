import { TriangleAlert, WifiOff } from "lucide-react";
import { ReactNode } from "react";
import { Link } from "react-router-dom";

import { Avatar, AvatarFallback, AvatarImage } from "@/Components/ui/avatar";
import { Button } from "@/Components/ui/button";
import { RecordTag } from "@/lib/liveRecords";
import { StationPhase } from "@/lib/liveSolving";
import { cn, getInitials, shortName } from "@/lib/utils";

import RecordBadge from "./RecordBadge";
import { RUNNING_TIME, STATUS_TEXT } from "./status";
import { StatusLabel } from "./StatusBadge";

interface StationCardProps {
    deviceName: string;
    competitorName?: string | null;
    /** The competitor's WCA avatar; initials without one */
    avatarUrl?: string | null;
    phase: StationPhase;
    /** Formatted time for the current phase, e.g. "12.34" */
    time?: string | null;
    /** A penalty the judge picked before submitting: "+2", "+4"… or "DNF" (SPEC-017) */
    pendingPenalty?: string | null;
    /** The record the stopped time would set */
    timeTag?: RecordTag | null;
    /** The competitor's solves in the round */
    solves?: ReactNode;
    /** The average still possible, or the final one */
    forecast?: ReactNode;
    /**
     * The cumulative limit left, counting down with the solve: formatted,
     * and the share of the limit left (0 or less is over the limit)
     */
    cumulative?: { left: string; limit: string; fraction: number } | null;
    /** The station's last entered attempt, e.g. "Solve 3" in "14.34" */
    lastSolve?: { personName: string; attempt: string; time: string } | null;
    /** Shown when a room runs more than one round */
    roundLabel?: string;
    /** Staff only: an attempt waiting for a delegate, until it's resolved */
    incident?: { since: string; href: string } | null;
    className?: string;
}

/**
 * A station on the live solving board (SPEC-017, layout A). Words only where
 * the time doesn't say it: a running green time is solving, a stopped one
 * finished, no time between solves. Stations doing something keep a white
 * card, a competitor between solves recedes, an empty station is dashed.
 */
const StationCard = ({
    deviceName,
    competitorName,
    avatarUrl,
    phase,
    time,
    pendingPenalty,
    timeTag,
    solves,
    forecast,
    cumulative,
    lastSolve,
    roundLabel,
    incident,
    className,
}: StationCardProps) => {
    const isFlagged = !!incident;
    const isEmpty = phase === "offline" || !competitorName;
    const isLive =
        phase === "solving" || phase === "inspection" || phase === "finished";
    const showTime = !!time && isLive;

    return (
        <article
            aria-label={`${deviceName}: ${
                isFlagged
                    ? "incident"
                    : phase === "offline"
                      ? "offline"
                      : isEmpty
                        ? "waiting for competitor"
                        : phase
            }`}
            className={cn(
                "flex flex-col gap-3 rounded-mobile-card md:rounded-2xl",
                isFlagged
                    ? "incident-pulse border-2 border-destructive bg-card px-[13px] py-[11px] md:p-[15px]"
                    : cn(
                          "px-3.5 py-3 md:p-4",
                          isEmpty
                              ? "border border-dashed"
                              : isLive
                                ? "border bg-card"
                                : "border bg-secondary/40"
                      ),
                className
            )}
        >
            <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-xs font-semibold text-muted-foreground md:text-[13px]">
                    {deviceName}
                </span>
                {roundLabel && (
                    <span className="flex h-[22px] items-center whitespace-nowrap rounded-md border px-2 text-xs font-semibold text-muted-foreground">
                        {roundLabel}
                    </span>
                )}
                {isFlagged ? (
                    <span className="flex h-5 items-center gap-1 rounded-md bg-destructive px-1.5 text-[11px] font-semibold text-destructive-foreground md:h-[22px] md:px-2 md:text-xs">
                        <TriangleAlert className="size-3.5" />
                        Incident
                    </span>
                ) : phase === "offline" ? (
                    <StatusLabel tone="neutral" icon={<WifiOff />}>
                        Offline
                    </StatusLabel>
                ) : phase === "inspection" ? (
                    <StatusLabel tone="warning">Inspection</StatusLabel>
                ) : null}
            </div>

            {isEmpty ? (
                <p className="text-sm text-muted-foreground">
                    {phase === "offline"
                        ? "No competitor"
                        : "Waiting for competitor"}
                </p>
            ) : (
                <div
                    className={cn(
                        "flex min-w-0 items-center gap-3",
                        !isLive && "opacity-80"
                    )}
                >
                    <Avatar className="size-9">
                        {avatarUrl && <AvatarImage src={avatarUrl} alt="" />}
                        <AvatarFallback className="bg-secondary text-xs font-bold text-muted-foreground">
                            {getInitials(competitorName ?? undefined)}
                        </AvatarFallback>
                    </Avatar>
                    <span
                        className="min-w-0 flex-1 truncate text-[15px] font-semibold"
                        title={competitorName ?? undefined}
                    >
                        {shortName(competitorName ?? "")}
                    </span>
                    {showTime && (
                        <span className="flex shrink-0 items-center gap-1.5">
                            <span
                                key={pendingPenalty ?? "none"}
                                className={cn(
                                    "text-[26px] font-bold leading-tight tracking-[-0.01em] tabular-nums md:text-[28px]",
                                    pendingPenalty && "penalty-in",
                                    pendingPenalty === "DNF"
                                        ? "text-destructive"
                                        : phase === "finished"
                                          ? "text-foreground"
                                          : phase === "solving"
                                            ? cn(RUNNING_TIME, "px-1.5")
                                            : STATUS_TEXT.warning
                                )}
                            >
                                {pendingPenalty === "DNF" ? "DNF" : time}
                            </span>
                            {pendingPenalty && pendingPenalty !== "DNF" && (
                                <span className="penalty-in rounded bg-destructive-soft px-1 text-xs font-bold text-destructive">
                                    {pendingPenalty}
                                </span>
                            )}
                            {timeTag && (
                                <RecordBadge
                                    tag={timeTag}
                                    className="h-[18px] px-1 text-[10px]"
                                />
                            )}
                        </span>
                    )}
                </div>
            )}

            {(solves || forecast || cumulative) && !isEmpty && (
                <div className="flex flex-col gap-2.5 pt-1">
                    {solves}
                    {forecast}
                    {cumulative && (
                        <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                            <div className="flex justify-between gap-2">
                                <span>Cumulative limit left</span>
                                <span className="tabular-nums">
                                    <b
                                        className={cn(
                                            "font-semibold",
                                            cumulative.fraction <= 0
                                                ? "text-destructive"
                                                : cumulative.fraction < 0.25
                                                  ? "text-warning"
                                                  : "text-foreground"
                                        )}
                                    >
                                        {cumulative.fraction <= 0
                                            ? "Over limit"
                                            : cumulative.left}
                                    </b>{" "}
                                    / {cumulative.limit}
                                </span>
                            </div>
                            <div
                                aria-hidden
                                className="h-1.5 overflow-hidden rounded-full bg-secondary"
                            >
                                <div
                                    className={cn(
                                        "h-full w-full origin-left rounded-full transition-transform duration-200 motion-reduce:transition-none",
                                        cumulative.fraction <= 0
                                            ? "bg-destructive"
                                            : cumulative.fraction < 0.25
                                              ? "bg-warning"
                                              : "bg-primary-text"
                                    )}
                                    style={{
                                        transform: `scaleX(${Math.max(0, Math.min(1, cumulative.fraction))})`,
                                    }}
                                />
                            </div>
                        </div>
                    )}
                </div>
            )}

            {lastSolve && (
                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 border-t pt-2 text-xs text-muted-foreground">
                    <span className="shrink-0">Last solve</span>
                    <span className="min-w-0 break-words font-semibold text-foreground">
                        {lastSolve.personName}
                    </span>
                    <span className="ml-auto flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
                        <span>{lastSolve.attempt}</span>
                        <b className="font-semibold tabular-nums text-foreground">
                            {lastSolve.time}
                        </b>
                    </span>
                </div>
            )}

            {incident && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-destructive-soft px-2.5 py-2 text-xs text-destructive">
                    <TriangleAlert className="size-3.5 shrink-0" />
                    <span className="min-w-0 flex-1">
                        <b className="font-semibold">Waiting for a delegate</b>,{" "}
                        {incident.since}
                    </span>
                    <Button
                        asChild
                        size="sm"
                        variant="destructive"
                        className="h-7 px-2.5 text-xs"
                    >
                        <Link to={incident.href}>Resolve</Link>
                    </Button>
                </div>
            )}
        </article>
    );
};

export default StationCard;
