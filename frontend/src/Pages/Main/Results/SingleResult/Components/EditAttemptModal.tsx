import { useState } from "react";
import { TimeLimit } from "wcif-helpers";

import { Modal } from "@/Components/Modal";
import { useSubmissionPlatformName } from "@/hooks/useSubmissionPlatformName";
import { useToast } from "@/hooks/useToast";
import { updateAttempt } from "@/lib/attempt";
import { Attempt, AttemptData, Result } from "@/lib/interfaces";
import { milisecondsToClockFormat } from "@/lib/resultFormatters";

import AttemptForm from "../../Components/AttemptForm";

interface EditAttemptModalProps {
    isOpen: boolean;
    onClose: () => void;
    attempt: Attempt;
    result: Result;
    timeLimit?: TimeLimit;
    canGiveExtra: boolean;
    canReorder: boolean;
}

const EditAttemptModal = ({
    isOpen,
    onClose,
    attempt,
    result,
    timeLimit,
    canGiveExtra,
    canReorder,
}: EditAttemptModalProps) => {
    const { toast } = useToast();
    const [isLoading, setIsLoading] = useState(false);
    const [submitError, setSubmitError] = useState("");

    const platformName = useSubmissionPlatformName();
    const submissionPlatform = platformName(result.eventId);

    const handleSubmit = async (data: AttemptData) => {
        setIsLoading(true);
        setSubmitError("");
        const { status, message } = await updateAttempt({
            ...attempt,
            ...data,
        });
        setIsLoading(false);
        if (status === 200) {
            toast({
                title: "Attempt updated",
                description: submissionPlatform
                    ? `Resubmitted to ${submissionPlatform}`
                    : undefined,
                variant: "success",
            });
            onClose();
        } else {
            setSubmitError(message ?? "The attempt could not be saved.");
        }
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Edit attempt"
            className="max-h-[90dvh] overflow-y-auto sm:max-w-[560px]"
        >
            {(attempt.inspectionTime || attempt.originalTime) && (
                <p className="text-[13px] text-muted-foreground">
                    {[
                        attempt.originalTime &&
                            `Stackmat ${milisecondsToClockFormat(attempt.originalTime)}`,
                        attempt.inspectionTime &&
                            `Inspection ${milisecondsToClockFormat(attempt.inspectionTime)}`,
                    ]
                        .filter(Boolean)
                        .join(" · ")}
                </p>
            )}
            <AttemptForm
                handleSubmit={handleSubmit}
                onCancel={onClose}
                isLoading={isLoading}
                submitError={submitError}
                attempt={attempt}
                competitorId={result.person.id}
                existingAttempts={result.attempts}
                timeLimit={timeLimit}
                roundId={result.roundId}
                canGiveExtra={canGiveExtra}
                canReorder={canReorder}
            />
        </Modal>
    );
};
export default EditAttemptModal;
