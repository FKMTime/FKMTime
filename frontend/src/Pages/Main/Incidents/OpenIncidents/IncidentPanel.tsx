import { useAtomValue } from "jotai";
import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { getLimitByRoundId } from "wcif-helpers";

import QuickActions from "@/Components/QuickActions";
import SectionLoading from "@/Components/shared/SectionLoading";
import { Button } from "@/Components/ui/button";
import { useConfirm } from "@/hooks/useConfirm";
import { useDelegateAccess } from "@/hooks/useDelegateAccess";
import { usePageHeader } from "@/hooks/usePageHeader";
import { useToast } from "@/hooks/useToast";
import { activityCodeToName } from "@/lib/activities";
import { competitionAtom } from "@/lib/atoms";
import { deleteAttempt, getIncidentById, updateAttempt } from "@/lib/attempt";
import { grantExtra } from "@/lib/h2h";
import { saveAttemptAsNoteworthyIncident } from "@/lib/incidents";
import {
    ApplicationQuickAction,
    AttemptStatus,
    Incident,
} from "@/lib/interfaces";
import { milisecondsToClockFormat } from "@/lib/resultFormatters";
import { socket } from "@/socket";

import IncidentForm from "./IncidentForm";
import PreviousExtras from "./PreviousExtras";
import ResultPageLink from "./ResultPageLink";

interface IncidentPanelProps {
    id: string;
    onClose: () => void;
    /** After the incident was resolved, given an extra or deleted */
    onDone: () => void;
}

const IncidentPanel = ({ id, onClose, onDone }: IncidentPanelProps) => {
    const { toast } = useToast();
    const confirm = useConfirm();
    const competition = useAtomValue(competitionAtom);
    // A user with delegate access for a group gets only what it includes
    const access = useDelegateAccess();
    const [incident, setIncident] = useState<Incident | null>(null);
    const [previousIncidents, setPreviousIncidents] = useState<Incident[]>([]);
    const [isLoading, setIsLoading] = useState(false);

    // Set while this panel deletes the attempt, so its own delete isn't
    // reported as someone else's
    const isDeletingRef = useRef(false);
    // The latest handler, so the attempt is fetched once per id rather than
    // on every render
    const handleDeletedRef = useRef(() => {});
    useEffect(() => {
        handleDeletedRef.current = () => {
            if (isDeletingRef.current) return;
            toast({ title: "This attempt was deleted" });
            onDone();
        };
    });

    useEffect(() => {
        let isCancelled = false;
        getIncidentById(id).then((data) => {
            if (isCancelled) return;
            if (!data) return handleDeletedRef.current();
            setIncident(data.attempt);
            setPreviousIncidents(data.previousIncidents);
        });
        // Someone else may delete the attempt while it's open here; only
        // check it still exists, so edits in progress aren't overwritten
        const checkStillExists = () => {
            getIncidentById(id).then((data) => {
                if (!isCancelled && !data) handleDeletedRef.current();
            });
        };
        socket.on("attemptUpdated", checkStillExists);
        return () => {
            isCancelled = true;
            socket.off("attemptUpdated", checkStillExists);
        };
    }, [id]);

    const roundName = incident
        ? activityCodeToName(incident.result.roundId).replace(", ", " · ")
        : "";

    usePageHeader({
        crumbs: [{ label: "Incidents" }],
        title: incident?.result.person.name ?? "Incident",
        subtitle: roundName,
        backTo: "/incidents",
    });

    const timeLimit = useMemo(() => {
        if (!competition || !incident) return undefined;
        return (
            getLimitByRoundId(incident.result.roundId, competition.wcif) ??
            undefined
        );
    }, [competition, incident]);

    const handleSubmit = async (
        data: Incident,
        isNoteworthy?: boolean,
        doNotRequireCards?: boolean
    ) => {
        if (
            data.value === 0 &&
            data.penalty === 0 &&
            data.status !== AttemptStatus.EXTRA_GIVEN
        ) {
            return toast({
                title: "Error",
                description:
                    "The time must be greater than 0 or DNF penalty should be applied",
                variant: "destructive",
            });
        }
        setIsLoading(true);
        // On a head-to-head point an extra goes to both competitors, on the
        // point (SPEC-001)
        const pointId = incident?.h2hPointId;
        const { status, message } =
            pointId && data.status === AttemptStatus.EXTRA_GIVEN
                ? await grantExtra(
                      data.result.roundId,
                      pointId,
                      data.comment ?? ""
                  ).then(async (granted) => {
                      // The point's extra takes only the comment, so the
                      // noteworthy mark is saved on its own
                      if (granted.ok && isNoteworthy) {
                          await saveAttemptAsNoteworthyIncident(data.id);
                      }
                      return {
                          status: granted.ok ? 200 : 409,
                          message: granted.message,
                      };
                  })
                : await updateAttempt(data, isNoteworthy, doNotRequireCards);
        setIsLoading(false);
        if (status === 200) {
            toast({ title: "Incident saved", variant: "success" });
            onDone();
        } else {
            toast({
                title: "Error",
                description:
                    message ?? "An error occurred while updating the incident",
                variant: "destructive",
            });
        }
    };

    const handleQuickAction = (action: ApplicationQuickAction) => {
        if (!incident) return;
        handleSubmit({
            ...incident,
            status: action.giveExtra
                ? AttemptStatus.EXTRA_GIVEN
                : AttemptStatus.RESOLVED,
            comment: action.comment || "",
            updateReplacedBy: false,
        });
    };

    const handleDelete = () => {
        if (!incident) return;
        confirm({
            title: "Delete this attempt?",
            description: "This action cannot be undone.",
            confirmLabel: "Delete attempt",
            onConfirm: async () => {
                setIsLoading(true);
                isDeletingRef.current = true;
                const response = await deleteAttempt(incident.id);
                setIsLoading(false);
                if (response.status === 200) {
                    onDone();
                } else {
                    isDeletingRef.current = false;
                    toast({
                        title: "Error",
                        description: "Something went wrong",
                        variant: "destructive",
                    });
                }
            },
        }).catch(() => undefined);
    };

    if (!incident) return <SectionLoading label="Loading incident" />;
    // A head-to-head point's extra covers both competitors, which stays
    // with delegates
    const canGiveExtra =
        access.can("GIVE_EXTRA") && (!incident.h2hPointId || access.isDelegate);

    return (
        <section
            aria-label={`Incident: ${incident.result.person.name}`}
            className="flex flex-col gap-5 rounded-mobile-card border bg-card p-4 md:rounded-2xl md:p-[22px] lg:sticky lg:top-[88px]"
        >
            <header className="flex items-start gap-3 max-md:hidden">
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-lg font-bold">
                        {incident.result.person.name}
                    </h2>
                    <p className="text-sm text-muted-foreground">
                        {[roundName, incident.device?.name]
                            .filter(Boolean)
                            .join(" · ")}
                    </p>
                </div>
                <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={onClose}
                    aria-label="Close incident"
                >
                    <X />
                </Button>
            </header>

            <PreviousExtras previousIncidents={previousIncidents} />

            <div className="flex flex-col gap-2">
                <p className="text-xs font-semibold text-faint">
                    Quick actions
                </p>
                <div className="flex flex-wrap gap-2">
                    <QuickActions
                        handleQuickAction={handleQuickAction}
                        canGiveExtra={canGiveExtra}
                    />
                </div>
            </div>

            {incident.inspectionTime ? (
                <p className="text-sm text-muted-foreground">
                    Inspection time:{" "}
                    <b className="font-semibold text-foreground">
                        {milisecondsToClockFormat(incident.inspectionTime)}
                    </b>
                </p>
            ) : null}

            <IncidentForm
                editedIncident={incident}
                handleSubmit={handleSubmit}
                isLoading={isLoading}
                timeLimit={timeLimit}
                handleDelete={
                    access.can("DELETE_ATTEMPT") ? handleDelete : undefined
                }
                canGiveExtra={canGiveExtra}
                canMarkNoteworthy={access.isDelegate}
                isH2hPoint={!!incident.h2hPointId}
            />
            <ResultPageLink
                resultId={incident.result.id}
                canGiveExtrasForSeveral={access.can("EXTRAS_FOR_SEVERAL")}
            />
        </section>
    );
};

export default IncidentPanel;
