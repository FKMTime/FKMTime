import { WifiOff } from "lucide-react";
import { useMemo } from "react";

import RecordBadge from "@/Components/shared/RecordBadge";
import { RUNNING_TIME } from "@/Components/shared/status";
import { StatusLabel } from "@/Components/shared/StatusBadge";
import { Avatar, AvatarFallback, AvatarImage } from "@/Components/ui/avatar";
import useStationTimer from "@/hooks/useStationTimer";
import { DNF_VALUE } from "@/lib/constants";
import { droppedSolves, getForecast, solveSlots } from "@/lib/liveForecast";
import { averageToBeat, RecordLookup, singleToBeat } from "@/lib/liveRecords";
import {
    describePendingPenalty,
    groupStationsByRoom,
    liveAvatarSrc,
    StationInfo,
    StationRoom,
} from "@/lib/liveSolving";
import { fitGrid, getStationPage, getStationPageSize } from "@/lib/publicTv";
import {
    centisecondsToClockFormat,
    resultToString,
} from "@/lib/resultFormatters";
import { cn, getInitials, shortName } from "@/lib/utils";

/** A card at its designed size; the grid scales it to fill the stage */
const CARD = { width: 380, height: 210 };
/** The stage under the slide's padding: no header on the live slide */
const AREA = { width: 1240, height: 680, gap: 12 };

const formatCs = (cs: number) => {
    try {
        return centisecondsToClockFormat(Math.max(0, cs));
    } catch {
        return "0.00";
    }
};

/** "7", "12" from "Station 7"; null for a name without a number */
const stationNumber = (deviceName: string) =>
    deviceName.match(/\d+$/)?.[0] ?? null;

/** Smaller type for longer times, so they stay inside the card */
const timeSize = (text: string) =>
    text.length <= 7 ? "text-[25cqh]" : "text-[21cqh]";

interface CardProps {
    station: StationInfo;
    width: number;
    height: number;
    recordFor: RecordLookup;
}

/**
 * One station on the TV (SPEC-017, layout D). Everything inside is sized in
 * container units, so the same card reads at 4 stations or 16. Stations
 * doing something keep a white card; a competitor between solves recedes;
 * an empty station is an outline with its number.
 */
const TvStationCard = ({ station, width, height, recordFor }: CardProps) => {
    const { phase, displayTime, displayInspection } = useStationTimer(station);
    // A station named without a number ("Judge table") shows its name,
    // smaller, where a number would go
    const number = stationNumber(station.deviceName);
    const isEmpty = phase === "offline" || !station.personName;

    if (isEmpty) {
        return (
            <article
                aria-label={`${station.deviceName}: ${phase === "offline" ? "offline" : "free"}`}
                style={{ width, height, containerType: "size" }}
                className="flex flex-col items-center justify-center gap-[3cqh] rounded-2xl border border-dashed"
            >
                <span
                    className={cn(
                        "max-w-full truncate px-[6cqh] font-bold leading-none text-faint",
                        number ? "text-[30cqh] tabular-nums" : "text-[12cqh]"
                    )}
                >
                    {number ?? station.deviceName}
                </span>
                <span className="text-[8cqh] text-muted-foreground">
                    {phase === "offline" ? "Offline" : "Free"}
                </span>
            </article>
        );
    }

    const isLive =
        phase === "solving" || phase === "inspection" || phase === "finished";
    const avatarSrc = liveAvatarSrc(station);
    const penalty =
        phase === "finished"
            ? describePendingPenalty(station.pendingPenalty)
            : null;
    const finishedTime =
        displayTime != null
            ? displayTime + (penalty?.addCentiseconds ?? 0)
            : null;
    const time =
        phase === "inspection"
            ? displayInspection != null
                ? formatCs(displayInspection)
                : null
            : phase === "solving"
              ? displayTime != null
                  ? formatCs(displayTime)
                  : null
              : phase === "finished"
                ? penalty?.isDnf
                    ? "DNF"
                    : finishedTime != null
                      ? formatCs(finishedTime)
                      : null
                : null;
    const round = station.round ?? null;
    const singleTag =
        phase === "finished" && !penalty?.isDnf && round
            ? recordFor(
                  round.eventId,
                  "single",
                  finishedTime,
                  station.countryIso2,
                  singleToBeat(round)
              )
            : null;

    // The time left of a cumulative limit counts down with the running solve
    const cumulativeLeft =
        station.cumulativeLimitCentiseconds != null &&
        station.cumulativeRemainingCentiseconds != null
            ? station.cumulativeRemainingCentiseconds -
              (phase === "solving" || phase === "finished"
                  ? (displayTime ?? 0)
                  : 0)
            : null;

    return (
        <article
            aria-label={station.deviceName}
            style={{ width, height, containerType: "size" }}
            className={cn(
                "relative overflow-hidden rounded-2xl border",
                isLive ? "bg-card" : "bg-secondary/40"
            )}
        >
            <span
                aria-hidden
                className={cn(
                    "absolute left-0 top-0 flex h-[15cqh] min-w-[16cqh] max-w-[45cqw] items-center justify-center rounded-br-[5cqh] rounded-tl-2xl bg-secondary px-[4cqh] font-bold leading-none text-muted-foreground",
                    number ? "text-[9cqh] tabular-nums" : "text-[6.5cqh]"
                )}
            >
                <span className="truncate">{number ?? station.deviceName}</span>
            </span>
            {/*
              The card is the size container, so its own padding can't be in
              container units: those would measure the viewport and squeeze
              the contents. The padding lives on this inner box instead.
            */}
            <div className="flex h-full flex-col justify-between p-[7cqh]">
                <div
                    className={cn(
                        "flex min-w-0 items-center gap-[4cqh]",
                        // A name in the tab is wider than a number: start below it
                        number ? "pl-[12cqh]" : "pt-[9cqh]",
                        !isLive && "opacity-80"
                    )}
                >
                    <Avatar className="size-[18cqh]">
                        {avatarSrc && <AvatarImage src={avatarSrc} alt="" />}
                        <AvatarFallback className="bg-secondary text-[6.5cqh] font-bold text-muted-foreground">
                            {getInitials(station.personName ?? undefined)}
                        </AvatarFallback>
                    </Avatar>
                    <span
                        className="min-w-0 flex-1 truncate text-[10.5cqh] font-bold leading-tight"
                        title={station.personName ?? undefined}
                    >
                        {shortName(station.personName ?? "")}
                    </span>
                    {phase === "inspection" && (
                        <StatusLabel
                            tone="warning"
                            className="shrink-0 text-[6cqh]"
                        >
                            Inspection
                        </StatusLabel>
                    )}
                </div>
                <div className="flex flex-col items-center gap-[2.5cqh]">
                    <div className="flex h-[25cqh] items-center justify-center gap-[2cqh]">
                        {time && (
                            <span
                                key={penalty?.label ?? "none"}
                                className={cn(
                                    "font-bold leading-none tracking-[-0.02em] tabular-nums",
                                    timeSize(time),
                                    penalty && "penalty-in",
                                    penalty?.isDnf
                                        ? "text-destructive"
                                        : phase === "solving"
                                          ? cn(
                                                RUNNING_TIME,
                                                "px-[2cqh] py-[1cqh]"
                                            )
                                          : phase === "inspection"
                                            ? "text-warning"
                                            : "text-foreground"
                                )}
                            >
                                {time}
                            </span>
                        )}
                        {penalty && !penalty.isDnf && (
                            <span className="penalty-in rounded-[1cqh] bg-destructive-soft px-[2cqh] py-[0.5cqh] text-[8cqh] font-bold text-destructive">
                                {penalty.label}
                            </span>
                        )}
                        {singleTag && (
                            <RecordBadge
                                tag={singleTag}
                                className="h-[9cqh] px-[1.5cqh] text-[6.5cqh]"
                            />
                        )}
                    </div>
                    <div className="flex h-[9cqh] items-center justify-center">
                        {round && (
                            <ForecastLine
                                station={station}
                                round={round}
                                recordFor={recordFor}
                            />
                        )}
                    </div>
                </div>
                <div className="flex flex-col gap-[3cqh]">
                    {round && (
                        <SolvesLine
                            station={station}
                            round={round}
                            recordFor={recordFor}
                        />
                    )}
                    {cumulativeLeft != null &&
                        station.cumulativeLimitCentiseconds && (
                            <CumulativeLine
                                left={cumulativeLeft}
                                limit={station.cumulativeLimitCentiseconds}
                            />
                        )}
                </div>
            </div>
        </article>
    );
};

type Round = NonNullable<StationInfo["round"]>;

interface RoundProps {
    station: StationInfo;
    round: Round;
    recordFor: RecordLookup;
}

/** "Avg 6.40–6.82", "Avg ~12.33" or the final average, under the time */
const ForecastLine = ({ station, round, recordFor }: RoundProps) => {
    const forecast = getForecast(round.format, round.attempts);
    if (forecast.kind === "none") return null;
    const best = forecast.kind === "range" ? forecast.best : forecast.value;
    const text =
        forecast.kind === "range"
            ? `${resultToString(forecast.best)}–${resultToString(forecast.worst)}`
            : forecast.kind === "projected"
              ? `~${resultToString(forecast.value)}`
              : resultToString(forecast.value);
    const tag = recordFor(
        round.eventId,
        "average",
        best,
        station.countryIso2,
        averageToBeat(round)
    );
    return (
        <span className="flex items-baseline gap-[2cqh] whitespace-nowrap">
            <span className="text-[7cqh] text-muted-foreground">Avg</span>
            <b
                className={cn(
                    "text-[10cqh] font-semibold tabular-nums",
                    best === DNF_VALUE && "text-destructive"
                )}
            >
                {text}
            </b>
            {tag && (
                <RecordBadge
                    tag={tag}
                    pace={forecast.kind !== "final"}
                    className={
                        forecast.kind === "final"
                            ? "h-[8cqh] px-[1cqh] text-[6cqh]"
                            : "text-[6.5cqh]"
                    }
                />
            )}
        </span>
    );
};

/**
 * The solves as plain figures, a dash for each to come: the running time is
 * the "now". A record solve's badge sits on the line above it.
 */
const SolvesLine = ({ station, round, recordFor }: RoundProps) => {
    const slots = solveSlots(round.format);
    const dropped = droppedSolves(round.format, round.attempts);

    return (
        <ol
            aria-label="Solves"
            className={cn(
                "grid border-t pt-[4cqh]",
                slots === 5 ? "grid-cols-5" : "grid-cols-3"
            )}
        >
            {Array.from({ length: slots }, (_, index) => {
                const value = round.attempts[index];
                const tag =
                    value != null
                        ? recordFor(
                              round.eventId,
                              "single",
                              value,
                              station.countryIso2,
                              singleToBeat(round, index)
                          )
                        : null;
                const isDropped = dropped.includes(index);
                return (
                    <li
                        key={index}
                        className="relative flex justify-center text-[9cqh] leading-none tabular-nums"
                    >
                        {value == null ? (
                            <span
                                className="text-faint"
                                aria-label={`Solve ${index + 1} not yet`}
                            >
                                –
                            </span>
                        ) : (
                            <span
                                className={cn(
                                    "font-semibold",
                                    value < 0 && "text-destructive",
                                    isDropped && "text-muted-foreground"
                                )}
                            >
                                {isDropped
                                    ? `(${resultToString(value)})`
                                    : resultToString(value)}
                            </span>
                        )}
                        {tag && (
                            <RecordBadge
                                tag={tag}
                                className="absolute left-1/2 top-[-7.8cqh] h-[7.5cqh] -translate-x-1/2 px-[1.2cqh] text-[5.5cqh]"
                            />
                        )}
                    </li>
                );
            })}
        </ol>
    );
};

/** The cumulative limit left, shrinking by transform as the solve runs */
const CumulativeLine = ({ left, limit }: { left: number; limit: number }) => {
    const isOver = left <= 0;
    const isLow = !isOver && left < limit / 4;
    return (
        <div className="flex items-center gap-[2cqh] text-[6.5cqh] text-muted-foreground">
            <div className="h-[3cqh] flex-1 overflow-hidden rounded-full bg-secondary">
                <div
                    className={cn(
                        "h-full w-full origin-left rounded-full transition-transform duration-200 motion-reduce:transition-none",
                        isOver
                            ? "bg-destructive"
                            : isLow
                              ? "bg-warning"
                              : "bg-primary-text"
                    )}
                    style={{
                        transform: `scaleX(${Math.max(0, left / limit)})`,
                    }}
                />
            </div>
            <b
                className={cn(
                    "tabular-nums",
                    isOver ? "text-destructive" : "text-foreground"
                )}
            >
                {isOver ? "Over limit" : `${formatCs(left)} left`}
            </b>
        </div>
    );
};

interface TvLiveSlideProps {
    stations: StationInfo[];
    rooms: StationRoom[];
    recordFor: RecordLookup;
    /** The page shown, from 0, of `pages` (one per 16 stations) */
    page?: number;
    pages?: number;
}

/**
 * The TV's live solving slide (SPEC-017): the whole stage, no header, the
 * grid fitted to the number of stations so nothing ever scrolls. Stations
 * go by room, then by name. Past 16, they are split evenly over `pages`,
 * and every page gets the grid of the fullest one, so cards keep their
 * size from page to page.
 */
const TvLiveSlide = ({
    stations,
    rooms,
    recordFor,
    page = 0,
    pages = 1,
}: TvLiveSlideProps) => {
    const ordered = useMemo(
        () =>
            groupStationsByRoom(stations, rooms).flatMap(
                (group) => group.stations
            ),
        [stations, rooms]
    );
    const shown = getStationPage(ordered, page, pages);
    const grid = fitGrid(getStationPageSize(ordered.length, pages), CARD, AREA);

    if (ordered.length === 0) {
        return (
            <p className="flex h-full flex-col items-center justify-center gap-4 text-3xl text-muted-foreground">
                <WifiOff aria-hidden className="size-10" />
                Times will appear here once stations start sending data.
            </p>
        );
    }

    return (
        <div
            className="grid h-full content-center justify-center"
            style={{
                gap: AREA.gap,
                gridTemplateColumns: `repeat(${grid.cols}, ${grid.cardWidth}px)`,
                gridAutoRows: grid.cardHeight,
            }}
        >
            {shown.map((station) => (
                <TvStationCard
                    key={station.espId}
                    station={station}
                    width={grid.cardWidth}
                    height={grid.cardHeight}
                    recordFor={recordFor}
                />
            ))}
        </div>
    );
};

export default TvLiveSlide;
