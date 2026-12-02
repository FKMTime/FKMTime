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
        <div className={cn("flex gap-2", className)}>
            <Button
                size="sm"
                variant={isPlusTwo ? "default" : "outline"}
                aria-pressed={isPlusTwo}
                disabled={isSaving}
                onClick={() => toggle(2)}
            >
                +2
            </Button>
            <Button
                size="sm"
                variant={isDnf ? "destructive" : "outline"}
                aria-pressed={isDnf}
                disabled={isSaving}
                onClick={() => toggle(DNF_VALUE)}
            >
                DNF
            </Button>
        </div>
    );
};

export default QuickPenaltyButtons;
