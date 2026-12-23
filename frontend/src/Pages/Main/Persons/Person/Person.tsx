import { useAtomValue } from "jotai";
import {
    CircleCheck,
    CircleDashed,
    IdCard,
    ShieldAlert,
    Smartphone,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Navigate, useParams } from "react-router-dom";
import { getPersonFromWcif } from "wcif-helpers";

import Avatar from "@/Components/Avatar/Avatar";
import EmptyState from "@/Components/shared/EmptyState";
import PageTabs, { PageTab } from "@/Components/shared/PageTabs";
import RequestError from "@/Components/shared/RequestError";
import SectionLoading from "@/Components/shared/SectionLoading";
import { StatusBadge } from "@/Components/shared/StatusBadge";
import { Button } from "@/Components/ui/button";
import { useAttendanceScope } from "@/hooks/useAttendanceScope";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useNow } from "@/hooks/useNow";
import { usePageHeader } from "@/hooks/usePageHeader";
import { competitionAtom } from "@/lib/atoms";
import { noShowGroupIds, personStaffActivitiesQuery } from "@/lib/attendance";
import {
    earlierFKMTimeRoles,
    isFirstFKMTimeCompetition,
} from "@/lib/fkmTimeHistory";
import { personIncidentsQuery } from "@/lib/incidents";
import {
    Person as PersonData,
    PersonIncidents as PersonIncidentsData,
    Result,
    StaffActivity,
    Warning,
} from "@/lib/interfaces";
import {
    isDelegate,
    isStageLeaderOrOrganizerOrDelegate,
} from "@/lib/permissions";
import { personQuery } from "@/lib/persons";
import { getPersonSchedule } from "@/lib/personSchedule";
import { QueryError } from "@/lib/queryCache";
import { personResultsQuery } from "@/lib/results";
import { formatDayTime } from "@/lib/time";
import { regionNameByIso2 } from "@/lib/utils";
import { personWarningsQuery } from "@/lib/warnings";
import { useNoShow } from "@/Pages/Main/Attendance/useNoShow";
import AssignCardModal from "@/Pages/Main/Persons/Components/AssignCardModal";
import IssueWarningModal from "@/Pages/Main/Persons/Components/IssueWarningModal";

import PersonIncidents from "./PersonIncidents";
import PersonOverview from "./PersonOverview";
import PersonResults from "./PersonResults";
import PersonSchedule from "./PersonSchedule";
import PersonWarnings from "./PersonWarnings";

type PersonTab = "overview" | "schedule" | "results" | "incidents" | "warnings";

const TAB_LABELS: Record<PersonTab, string> = {
    overview: "Overview",
    schedule: "Schedule",
    results: "Results",
    incidents: "Incidents",
    warnings: "Warnings",
};

const incidentsCount = (incidents: PersonIncidentsData | null) =>
    incidents
        ? incidents.attempts.length +
          incidents.manual.length +
          incidents.noteworthy.length
        : undefined;

/** One person: an overview, their schedule, results, incidents and warnings */
const Person = () => {
    const { id, tab = "overview" } = useParams<{ id: string; tab?: string }>();
    const competition = useAtomValue(competitionAtom);
    const now = useNow();

    const showResults = !!competition?.useFkmTimeDevices;
    const showAttendance = isStageLeaderOrOrganizerOrDelegate();
    // A stage lead opens attendance for their rooms only (SPEC-016)
    const attendanceScope = useAttendanceScope();
    const showIncidents = isDelegate();

    const [dialog, setDialog] = useState<"card" | "issueWarning" | null>(null);

    const personId = id ?? "";
    const personResult = useLiveQuery(personQuery(personId), {
        enabled: !!id,
    });
    const person: PersonData | null = personResult.data ?? null;
    const resultsResult = useLiveQuery(personResultsQuery(personId), {
        enabled: !!id && showResults,
    });
    const results: Result[] | null = resultsResult.data ?? null;
    const staffActivitiesResult = useLiveQuery(
        personStaffActivitiesQuery(personId),
        { enabled: !!id && showAttendance }
    );
    const staffActivities: StaffActivity[] | null =
        staffActivitiesResult.data ?? null;
    const incidents: PersonIncidentsData | null =
        useLiveQuery(personIncidentsQuery(personId), {
            enabled: !!id && showIncidents,
        }).data ?? null;
    const warningsResult = useLiveQuery(personWarningsQuery(personId), {
        enabled: !!id && showIncidents,
    });
    const warnings: Warning[] | null = warningsResult.data ?? null;

    const fetchStaffActivities = () => void staffActivitiesResult.refetch();
    const setNoShowFor = useNoShow(fetchStaffActivities);
    const fetchWarnings = () => void warningsResult.refetch();
    const fetchResults = () => void resultsResult.refetch();

    const schedule = useMemo(
        () =>
            competition && person
                ? getPersonSchedule(
                      competition.wcif,
                      person.registrantId,
                      staffActivities ?? []
                  )
                : [],
        [competition, person, staffActivities]
    );

    const counts: Record<PersonTab, number | undefined> = {
        overview: undefined,
        schedule: schedule.length,
        results: results?.length,
        incidents: incidentsCount(incidents),
        warnings: warnings?.length,
    };
    const visible: Record<PersonTab, boolean> = {
        overview: true,
        schedule: true,
        results: showResults,
        incidents: showIncidents,
        warnings: showIncidents,
    };
    const tabs: PageTab<PersonTab>[] = (Object.keys(TAB_LABELS) as PersonTab[])
        .filter((value) => visible[value])
        .map((value) => ({
            value,
            label: TAB_LABELS[value],
            count: counts[value],
            to: `/persons/${id}${value === "overview" ? "" : `/${value}`}`,
        }));
    const activeTab = tabs.find((item) => item.value === tab);

    usePageHeader({
        crumbs: [
            { label: "Persons", to: "/persons" },
            { label: person?.name ?? "Person" },
        ],
        title: person?.name ?? "Person",
        subtitle: activeTab?.label,
        backTo: "/persons",
    });

    if (
        !person &&
        personResult.error instanceof QueryError &&
        personResult.error.status === 404
    )
        return <EmptyState>This person doesn&apos;t exist.</EmptyState>;
    if (!person && personResult.isError)
        return <RequestError onRetry={() => void personResult.refetch()} />;
    if (!person || !competition)
        return <SectionLoading label="Loading person" />;
    if (!activeTab) return <Navigate to={`/persons/${id}`} replace />;

    const wcifPerson = person.registrantId
        ? getPersonFromWcif(person.registrantId, competition.wcif)
        : undefined;

    // The same actions as the person's row in the persons list
    const canAssignCard = competition.useFkmTimeDevices;
    const canIssueWarning = showIncidents && !!person.registrantId;

    const content = () => {
        switch (activeTab.value) {
            case "overview":
                return (
                    <PersonOverview
                        personId={person.id}
                        basePath={`/persons/${id}`}
                        eventIds={competition.wcif.events
                            .map((event) => event.id)
                            .filter((eventId) =>
                                wcifPerson?.registration?.eventIds.includes(
                                    eventId
                                )
                            )}
                        schedule={schedule}
                        results={results}
                        incidents={incidents}
                        warnings={warnings}
                        phones={
                            competition.useFkmTimeDevices
                                ? person.phoneKeys
                                : undefined
                        }
                        now={now}
                    />
                );
            case "results":
                return results ? (
                    <PersonResults results={results} onChange={fetchResults} />
                ) : (
                    <SectionLoading label="Loading results" />
                );
            case "incidents":
                return incidents ? (
                    <PersonIncidents
                        personId={person.id}
                        incidents={incidents}
                    />
                ) : (
                    <SectionLoading label="Loading incidents" />
                );
            case "warnings":
                return warnings ? (
                    <PersonWarnings
                        person={person}
                        warnings={warnings}
                        onChange={fetchWarnings}
                    />
                ) : (
                    <SectionLoading label="Loading warnings" />
                );
            default:
                return showAttendance && !staffActivities ? (
                    <SectionLoading label="Loading schedule" />
                ) : (
                    <PersonSchedule
                        entries={schedule}
                        canOpenAttendance={
                            showAttendance && attendanceScope.hasGroup
                        }
                        onSetNoShow={
                            showAttendance
                                ? (day, noShow) =>
                                      setNoShowFor(
                                          person,
                                          noShowGroupIds(
                                              competition.wcif,
                                              staffActivities ?? [],
                                              day
                                          ),
                                          noShow
                                      )
                                : undefined
                        }
                    />
                );
        }
    };

    return (
        <div className="flex flex-col gap-5">
            <header className="flex flex-wrap items-start gap-4">
                <Avatar
                    username={person.name}
                    avatarUrl={wcifPerson?.avatar?.thumbUrl}
                    fullAvatarUrl={wcifPerson?.avatar?.url}
                    className="size-14"
                />
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-xl font-bold">
                        {person.name}
                    </h2>
                    <p className="text-sm text-muted-foreground">
                        {[
                            person.wcaId,
                            person.countryIso2 &&
                                regionNameByIso2(person.countryIso2),
                            person.registrantId && `ID ${person.registrantId}`,
                        ]
                            .filter(Boolean)
                            .join(" · ")}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {person.checkedInAt ? (
                            <StatusBadge tone="success">
                                <CircleCheck />
                                Checked in {formatDayTime(person.checkedInAt)}
                            </StatusBadge>
                        ) : (
                            <StatusBadge tone="warning">
                                <CircleDashed />
                                Not checked in
                            </StatusBadge>
                        )}
                        {canAssignCard &&
                            (person.cardId ? (
                                <StatusBadge tone="success">
                                    <IdCard />
                                    Card assigned
                                </StatusBadge>
                            ) : (
                                <StatusBadge tone="warning">
                                    <IdCard />
                                    No card
                                </StatusBadge>
                            ))}
                        {canAssignCard && !!person.phoneKeys?.length && (
                            <StatusBadge tone="success">
                                <Smartphone />
                                Phone linked
                            </StatusBadge>
                        )}
                        {!person.wcaId && (
                            <StatusBadge tone="primary">Newcomer</StatusBadge>
                        )}
                        {person.fkmTimeHistory &&
                            (isFirstFKMTimeCompetition(person) ? (
                                <StatusBadge tone="primary">
                                    First FKMTime competition
                                </StatusBadge>
                            ) : (
                                <StatusBadge tone="neutral">
                                    Earlier FKMTime competitions:{" "}
                                    {earlierFKMTimeRoles(person.fkmTimeHistory)}
                                </StatusBadge>
                            ))}
                    </div>
                </div>
                {(canAssignCard || canIssueWarning) && (
                    <div className="flex gap-2 max-md:w-full max-md:[&>*]:flex-1">
                        {canAssignCard && (
                            <Button
                                variant={person.cardId ? "outline" : "default"}
                                onClick={() => setDialog("card")}
                            >
                                <IdCard />
                                {person.cardId ? "Change card" : "Assign card"}
                            </Button>
                        )}
                        {canIssueWarning && (
                            <Button
                                variant="outline"
                                onClick={() => setDialog("issueWarning")}
                            >
                                <ShieldAlert />
                                Issue warning
                            </Button>
                        )}
                    </div>
                )}
            </header>

            {tabs.length > 1 && (
                <PageTabs label="Person" value={activeTab.value} tabs={tabs} />
            )}

            {content()}

            {dialog === "card" && (
                <AssignCardModal
                    isOpen
                    onClose={() => {
                        setDialog(null);
                        void personResult.refetch();
                    }}
                    person={person}
                />
            )}
            {dialog === "issueWarning" && (
                <IssueWarningModal
                    isOpen
                    onClose={() => {
                        setDialog(null);
                        fetchWarnings();
                    }}
                    person={person}
                />
            )}
        </div>
    );
};

export default Person;
