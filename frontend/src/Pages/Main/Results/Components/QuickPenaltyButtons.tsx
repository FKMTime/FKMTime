import { useState } from "react";

import { Button } from "@/Components/ui/button";
import { useToast } from "@/hooks/useToast";
import { updateAttempt } from "@/lib/attempt";
import { DNF_VALUE } from "@/lib/constants";
import { Attempt } from "@/lib/interfaces";
import { cn } from "@/lib/utils";

interface QuickPenaltyButtonsProps {
    attempt: Attempt;
    onChanged: () => void;
    className?: string;
    /** Names the attempt for screen readers when several are on the page: "+2 on attempt 1" */
    label?: string;
}

/**
 * +2 and DNF for one attempt. Pressing the penalty the attempt already has
 * takes it off again. Disabled while saving, so a slow network can't send
 * a second toggle on top of the first.
 */
const QuickPenaltyButtons = ({
    attempt,
    onChanged,
    className,
    label,
}: QuickPenaltyButtonsProps) => {
    const { toast } = useToast();
    const [isSaving, setIsSaving] = useState(false);
    const isPlusTwo = attempt.penalty === 2;
    const isDnf = attempt.penalty === DNF_VALUE;

    const toggle = async (penalty: number) => {
        setIsSaving(true);
        const { status, message } = await updateAttempt({
            ...attempt,
            penalty: attempt.penalty === penalty ? 0 : penalty,
        });
        setIsSaving(false);
        if (status === 200) {
            onChanged();
        } else {
            toast({
                title: "Error",
                description: message ?? "Something went wrong",
                variant: "destructive",
            });
        }
    };

    return (
        // Inside a row that opens on a click, a penalty shouldn't open it too
        <div
            className={cn("flex gap-2", className)}
            onClick={(event) => event.stopPropagation()}
        >
            <Button
                size="sm"
                variant={isPlusTwo ? "default" : "outline"}
                aria-pressed={isPlusTwo}
                aria-label={label ? `+2 on ${label}` : undefined}
                disabled={isSaving}
                onClick={() => toggle(2)}
            >
                +2
            </Button>
            <Button
                size="sm"
                variant={isDnf ? "destructive" : "outline"}
                aria-pressed={isDnf}
                aria-label={label ? `DNF on ${label}` : undefined}
                disabled={isSaving}
                onClick={() => toggle(DNF_VALUE)}
            >
                DNF
            </Button>
        </div>
    );
};

export default QuickPenaltyButtons;
