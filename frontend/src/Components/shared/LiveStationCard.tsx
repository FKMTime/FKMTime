import { useEffect, useState } from "react";

import useStationTimer from "@/hooks/useStationTimer";
import { activityCodeToName } from "@/lib/activities";
import { RecordLookup, singleToBeat } from "@/lib/liveRecords";
import {
    describePendingPenalty,
    formatLastSolveAttempt,
    formatLastSolveTime,
    liveAvatarSrc,
    StationIncident,
    StationInfo,
    StationPhase,
} from "@/lib/liveSolving";
import { centisecondsToClockFormat } from "@/lib/resultFormatters";
import { formatElapsed } from "@/lib/time";

import { LiveForecast, LiveSolves } from "./LiveSolves";
import StationCard from "./StationCard";

const formatCs = (cs: number) => {
    try {
        return centisecondsToClockFormat(Math.max(0, cs));
    } catch {
        return "0.00";
    }
};

const getRoundLabel = (groupId: string) => {
    try {
        return activityCodeToName(groupId.split("-g")[0], true, true);
    } catch {
        return undefined;
    }
};

/** "2 min ago", refreshed each minute while the incident waits */
const useSince = (since: string | undefined) => {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        if (!since) return;
        const tick = setInterval(() => setNow(new Date()), 30_000);
        return () => clearInterval(tick);
    }, [since]);
    if (!since) return null;
    const elapsed = formatElapsed(since, now);
    return elapsed === "now" ? "just now" : `${elapsed} ago`;
};

interface LiveStationCardProps {
    station: StationInfo;
    /** Show the station's round, for rooms running more than one */
    showRound?: boolean;
    /** Staff only: the station's attempt waiting for a delegate */
    incident?: StationIncident;
    recordFor: RecordLookup;
    onPhaseChange?: (espId: number, phase: StationPhase) => void;
}

/** A station card fed by the live solving socket packets (SPEC-017) */
const LiveStationCard = ({
    station,
    showRound,
    incident,
    recordFor,
    onPhaseChange,
}: LiveStationCardProps) => {
    const { phase, displayTime, displayInspection } = useStationTimer(station);
    const since = useSince(incident?.createdAt);

    useEffect(() => {
        onPhaseChange?.(station.espId, phase);
    }, [onPhaseChange, station.espId, phase]);

    // An offline station's last packet describes a solve that is long over
    const isOffline = phase === "offline";
    const round = !isOffline ? (station.round ?? null) : null;
    const penalty =
        phase === "finished"
            ? describePendingPenalty(station.pendingPenalty)
            : null;
    const stoppedTime =
        displayTime != null
            ? displayTime + (penalty?.addCentiseconds ?? 0)
            : null;
    const time =
        phase === "inspection"
            ? displayInspection
            : phase === "finished"
              ? stoppedTime
              : displayTime;

    // The time left of a cumulative limit counts down with the running solve
    const limit = station.cumulativeLimitCentiseconds;
    const remaining = station.cumulativeRemainingCentiseconds;
    const left =
        !isOffline && limit != null && remaining != null
            ? remaining -
              (phase === "solving" || phase === "finished"
                  ? (displayTime ?? 0)
                  : 0)
            : null;

    // Once the competitor has gone, the last solve says who it was
    const lastSolve =
        !station.personName && phase !== "finished" ? station.lastSolve : null;

    return (
        <StationCard
            deviceName={station.deviceName}
            competitorName={isOffline ? null : station.personName}
            avatarUrl={liveAvatarSrc(station)}
            phase={phase}
            time={time != null ? formatCs(time) : null}
            pendingPenalty={penalty?.label ?? null}
            timeTag={
                phase === "finished" && !penalty?.isDnf && round
                    ? recordFor(
                          round.eventId,
                          "single",
                          stoppedTime,
                          station.countryIso2,
                          singleToBeat(round)
                      )
                    : null
            }
            solves={
                round && (
                    <LiveSolves
                        round={round}
                        countryIso2={station.countryIso2}
                        recordFor={recordFor}
                    />
                )
            }
            forecast={
                round && (
                    <LiveForecast
                        round={round}
                        countryIso2={station.countryIso2}
                        recordFor={recordFor}
                    />
                )
            }
            cumulative={
                left != null && limit
                    ? {
                          left: formatCs(left),
                          limit: formatCs(limit),
                          fraction: left / limit,
                      }
                    : null
            }
            roundLabel={
                showRound && !isOffline && station.groupId
                    ? getRoundLabel(station.groupId)
                    : undefined
            }
            lastSolve={
                lastSolve
                    ? {
                          personName: lastSolve.personName,
                          attempt: formatLastSolveAttempt(lastSolve),
                          time: formatLastSolveTime(lastSolve),
                      }
                    : null
            }
            incident={
                incident && since
                    ? { since, href: `/incidents/${incident.attemptId}` }
                    : null
            }
        />
    );
};

export default LiveStationCard;
