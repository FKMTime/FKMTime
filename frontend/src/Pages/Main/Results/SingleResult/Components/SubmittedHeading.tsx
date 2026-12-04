import { useAtomValue } from "jotai";

import { StatusBadge } from "@/Components/shared/StatusBadge";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { competitionAtom } from "@/lib/atoms";
import {
    ATTENTION_LABELS,
    integratedLiveRegistrationRulesQuery,
    isOnTheWay,
    registrationHint,
    wcaRegistrationsUrl,
} from "@/lib/integratedLive";
import { IntegratedLiveResultView } from "@/lib/interfaces";

const statusBadge = (view: IntegratedLiveResultView) => {
    if (isOnTheWay(view.status)) {
        return <StatusBadge tone="neutral">Sending</StatusBadge>;
    }
    const attention = view.status ? ATTENTION_LABELS[view.status] : undefined;
    if (attention) return <StatusBadge tone="warning">{attention}</StatusBadge>;
    if (view.differs) return <StatusBadge tone="warning">Differs</StatusBadge>;
    if (view.status === "CONFIRMED") {
        return (
            <StatusBadge tone="success">
                Confirmed
                {view.sentAt &&
                    ` ${new Date(view.sentAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                    })}`}
            </StatusBadge>
        );
    }
    return <StatusBadge tone="neutral">Not sent yet</StatusBadge>;
};

interface SubmittedHeadingProps {
    /** Where the results go, e.g. WCA Live; null when they go nowhere */
    platform: string | null;
    /** The result in WCA Integrated Live Results, when results go there */
    view?: IntegratedLiveResultView;
    /** Without integrated results: whether the WCIF's results differ */
    differs: boolean;
}

/**
 * The title of the attempts table, with where the result stands at the
 * place results go and, when it wasn't accepted, why (SPEC-019)
 */
const SubmittedHeading = ({
    platform,
    view,
    differs,
}: SubmittedHeadingProps) => {
    const competition = useAtomValue(competitionAtom);
    // Only read for the reasons a registration change can fix
    const isRegistrationReason =
        registrationHint(view?.error ?? null, null) !== null;
    const { data: rules } = useLiveQuery(integratedLiveRegistrationRulesQuery, {
        enabled: isRegistrationReason,
    });
    const hint = view ? registrationHint(view.error, rules) : null;

    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold">
                    {platform ? `Submitted to ${platform}` : "Attempts"}
                </h2>
                {view
                    ? statusBadge(view)
                    : differs && (
                          <span title="Check it, fix it in FKMTime and resubmit the scorecard.">
                              <StatusBadge tone="warning">Differs</StatusBadge>
                          </span>
                      )}
            </div>
            {view?.error && (
                <p className="text-[13px] text-warning">{view.error}</p>
            )}
            {hint && (
                <p className="text-[13px] text-muted-foreground">
                    {hint}{" "}
                    {competition && (
                        <a
                            className="font-semibold text-foreground underline"
                            href={wcaRegistrationsUrl(competition.wcaId)}
                            target="_blank"
                            rel="noreferrer"
                        >
                            Registrations on the WCA website
                        </a>
                    )}
                </p>
            )}
        </div>
    );
};

export default SubmittedHeading;
