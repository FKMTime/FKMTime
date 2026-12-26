import { UserPlus, UserX } from "lucide-react";
import { useState } from "react";
import { Competition as WCIF } from "wcif-helpers";

import { Modal } from "@/Components/Modal";
import EmptyState from "@/Components/shared/EmptyState";
import RequestError from "@/Components/shared/RequestError";
import { Avatar, AvatarFallback, AvatarImage } from "@/Components/ui/avatar";
import { Button } from "@/Components/ui/button";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useToast } from "@/hooks/useToast";
import { activityCodeToName, getEventIdFromRoundId } from "@/lib/activities";
import {
    addUnassignedPerson,
    GroupPhase,
    markAsReplaced,
    Replacement,
    ReplacementRole,
    replacementsQuery,
} from "@/lib/attendance";
import { StaffActivity } from "@/lib/interfaces";
import { liveAvatarSrc } from "@/lib/liveSolving";
import { LIVE_MAX_AGE } from "@/lib/queryCache";
import { personalBestToString } from "@/lib/resultFormatters";
import { findGroupSchedule, formatStartTime } from "@/lib/schedule";
import { getInitials } from "@/lib/utils";

const OTHERS_AT_FIRST = 5;
const REFRESH_INTERVAL_MS = 30_000;

interface FindReplacementModalProps {
    groupId: string;
    role: ReplacementRole;
    phase: GroupPhase;
    /** Who the person picked covers for; nobody in an empty card */
    coverFor?: StaffActivity;
    wcif?: WCIF;
    onClose: () => void;
    /** Opens the search over everyone, busy or not */
    onAddUnassigned: () => void;
}

/** Who is free to scramble or judge in the group, best first (SPEC-024) */
const FindReplacementModal = ({
    groupId,
    role,
    phase,
    coverFor,
    wcif,
    onClose,
    onAddUnassigned,
}: FindReplacementModalProps) => {
    const { toast } = useToast();
    const [error, setError] = useState("");
    const [adding, setAdding] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const { data, isError, refetch } = useLiveQuery(
        replacementsQuery(groupId, role),
        { maxAge: LIVE_MAX_AGE, refetchInterval: REFRESH_INTERVAL_MS }
    );
    const job = role === "SCRAMBLER" ? "scrambler" : "judge";
    const isRunning = phase === "running";
    const schedule = wcif && findGroupSchedule(wcif, groupId);
    const when = isRunning
        ? "running now"
        : schedule &&
          `starts ${formatStartTime(schedule.startTime, schedule.timezone)}`;

    const add = async ({ person }: Replacement) => {
        // They are expected in a group still ahead, and here in a running one
        const expected = !isRunning;
        setError("");
        setAdding(true);
        try {
            const status = coverFor
                ? await markAsReplaced(coverFor.id, false, person.id, expected)
                : (
                      await addUnassignedPerson(
                          groupId,
                          person.id,
                          role,
                          expected
                      )
                  ).status;
            if (status !== 201) throw new Error(`Unexpected status ${status}`);
        } catch {
            setError(`Couldn't add ${person.name}. Try again.`);
            setAdding(false);
            void refetch();
            return;
        }
        toast({
            title: coverFor
                ? `${person.name} ${isRunning ? "is covering" : "will cover"} for ${coverFor.person.name}`
                : `${person.name} ${isRunning ? "added as" : "is expected as"} ${job}`,
            variant: "success",
        });
        onClose();
    };

    const others = data?.others ?? [];
    const shownOthers = showAll ? others : others.slice(0, OTHERS_AT_FIRST);
    const sections = data
        ? [
              { title: "Recommended", people: data.recommended },
              {
                  title: "Experienced competitors",
                  description:
                      role === "SCRAMBLER"
                          ? "Have scrambled before"
                          : "Have judged before",
                  people: data.experienced,
              },
              { title: "Others", people: shownOthers },
          ].filter(({ people }) => people.length > 0)
        : [];

    return (
        <Modal
            isOpen
            onClose={onClose}
            title={`Find a ${job}`}
            error={error}
            className="content-start"
        >
            <p className="-mt-2 text-sm text-muted-foreground">
                {[activityCodeToName(groupId), when].filter(Boolean).join(", ")}
            </p>
            {isError && (
                <RequestError hasData={!!data} onRetry={() => void refetch()} />
            )}
            {!data && !isError && <LoadingRows />}
            {data && sections.length === 0 && (
                <EmptyState
                    icon={<UserX />}
                    className="min-h-40 p-5"
                    action={
                        <Button variant="outline" onClick={onAddUnassigned}>
                            <UserPlus />
                            Add unassigned person
                        </Button>
                    }
                >
                    Everyone is competing or helping right now.
                </EmptyState>
            )}
            {sections.map(({ title, description, people }) => (
                <section key={title} aria-label={title}>
                    <h3 className="text-sm font-semibold">{title}</h3>
                    {description && (
                        <p className="text-[13px] text-muted-foreground">
                            {description}
                        </p>
                    )}
                    <ul className="mt-1 divide-y">
                        {people.map((replacement) => (
                            <ReplacementRow
                                key={replacement.person.id}
                                replacement={replacement}
                                eventId={getEventIdFromRoundId(groupId)}
                                job={job}
                                timezone={schedule?.timezone}
                                disabled={adding}
                                onAdd={() => void add(replacement)}
                            />
                        ))}
                    </ul>
                </section>
            ))}
            {shownOthers.length < others.length && (
                <Button
                    variant="ghost"
                    size="sm"
                    className="-mt-3 w-full"
                    onClick={() => setShowAll(true)}
                >
                    Show {others.length - shownOthers.length} more
                </Button>
            )}
        </Modal>
    );
};

interface ReplacementRowProps {
    replacement: Replacement;
    eventId: string;
    job: string;
    timezone?: string;
    disabled: boolean;
    onAdd: () => void;
}

const ReplacementRow = ({
    replacement: { person, personalBest, competesAt, seenToday },
    eventId,
    job,
    timezone,
    disabled,
    onAdd,
}: ReplacementRowProps) => {
    const avatarSrc = liveAvatarSrc(person);
    const hint =
        seenToday === false
            ? "Not seen today"
            : competesAt &&
              `Competes at ${formatStartTime(competesAt, timezone, new Date(competesAt))}`;
    return (
        <li className="flex min-h-14 items-center gap-3 py-1.5">
            <Avatar className="size-9">
                {avatarSrc && <AvatarImage src={avatarSrc} alt="" />}
                <AvatarFallback className="text-xs font-semibold text-muted-foreground">
                    {getInitials(person.name)}
                </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{person.name}</p>
                {(personalBest || hint) && (
                    <p className="flex flex-wrap gap-x-3 text-[13px] text-muted-foreground">
                        {personalBest && (
                            <span>
                                <span className="font-mono">
                                    {personalBestToString(
                                        eventId,
                                        personalBest.value
                                    )}
                                </span>{" "}
                                {personalBest.type}
                            </span>
                        )}
                        {hint && <span className="text-warning">{hint}</span>}
                    </p>
                )}
            </div>
            <Button
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={onAdd}
                aria-label={`Add ${person.name} as ${job}`}
            >
                Add
            </Button>
        </li>
    );
};

const LoadingRows = () => (
    <ul
        className="divide-y"
        aria-busy="true"
        aria-label="Loading people who are free"
    >
        {[0, 1, 2, 3, 4].map((i) => (
            <li key={i} className="flex min-h-14 items-center gap-3 py-1.5">
                <span className="size-9 shrink-0 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
                <span className="flex flex-1 flex-col gap-2">
                    <span className="h-4 w-36 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                    <span className="h-3 w-24 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                </span>
            </li>
        ))}
    </ul>
);

export default FindReplacementModal;
