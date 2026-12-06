import { TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/Components/ui/button";
import { Checkbox } from "@/Components/ui/checkbox";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/Components/ui/dialog";
import { UnfinishedScorecard } from "@/lib/interfaces";

import {
    attemptsToDnsLabel,
    isFillable,
    progressLabel,
} from "./unfinishedLabels";

interface DnsTheRestDialogProps {
    /** One scorecard from the ID flow, or every fillable one of the round */
    scorecards: UnfinishedScorecard[];
    /** With several: a checkbox each, ticked only for groups that are over */
    selectable?: boolean;
    confirmLabel: string;
    isSubmitting: boolean;
    onConfirm: (resultIds: string[]) => void;
    onClose: () => void;
}

/**
 * Asks before the remaining attempts of unfinished scorecards become DNS: who,
 * which attempts and the time they had left (SPEC-020). Enter confirms,
 * unless a group is still solving: then Cancel has the focus.
 */
const DnsTheRestDialog = ({
    scorecards,
    selectable = false,
    confirmLabel,
    isSubmitting,
    onConfirm,
    onClose,
}: DnsTheRestDialogProps) => {
    const fillable = scorecards.filter((s) => isFillable(s.reason));
    const [selected, setSelected] = useState(
        () =>
            new Set(
                fillable.filter((s) => s.reason === "missing").map((s) => s.id)
            )
    );
    const cancelRef = useRef<HTMLButtonElement>(null);
    const confirmRef = useRef<HTMLButtonElement>(null);
    const anyRunning = fillable.some((s) => s.reason === "groupRunning");
    const chosen = selectable
        ? fillable.filter((s) => selected.has(s.id))
        : fillable;

    const toggle = (id: string, on: boolean) =>
        setSelected((current) => {
            const next = new Set(current);
            if (on) next.add(id);
            else next.delete(id);
            return next;
        });

    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent
                onOpenAutoFocus={(event) => {
                    event.preventDefault();
                    (anyRunning ? cancelRef : confirmRef).current?.focus();
                }}
            >
                <DialogHeader>
                    <DialogTitle>
                        {selectable
                            ? "DNS the rest of the unfinished scorecards?"
                            : "DNS the rest of this scorecard?"}
                    </DialogTitle>
                </DialogHeader>
                <DialogDescription>
                    Only for a competitor who won't start another attempt.
                </DialogDescription>
                <ul className="flex max-h-80 flex-col overflow-y-auto text-sm">
                    {fillable.map((scorecard) => {
                        const running = scorecard.reason === "groupRunning";
                        const id = `dns-${scorecard.id}`;
                        return (
                            <li
                                key={scorecard.id}
                                className="flex items-start gap-3 border-b py-2 last:border-0"
                            >
                                {selectable && (
                                    <Checkbox
                                        id={id}
                                        className="mt-0.5"
                                        checked={selected.has(scorecard.id)}
                                        onCheckedChange={(on) =>
                                            toggle(scorecard.id, on === true)
                                        }
                                    />
                                )}
                                <label
                                    htmlFor={selectable ? id : undefined}
                                    className="flex min-w-0 flex-col gap-0.5"
                                >
                                    <span className="font-semibold">
                                        {scorecard.person.name}{" "}
                                        <span className="font-medium text-faint">
                                            ({scorecard.person.registrantId})
                                        </span>
                                    </span>
                                    <span className="text-muted-foreground">
                                        {attemptsToDnsLabel(
                                            scorecard.missingAttemptNumbers
                                        )}{" "}
                                        · {progressLabel(scorecard)}
                                    </span>
                                    {running && (
                                        <span className="flex items-center gap-1 font-medium text-warning">
                                            <TriangleAlert className="size-3.5" />
                                            Their group is still solving
                                        </span>
                                    )}
                                </label>
                            </li>
                        );
                    })}
                </ul>
                <DialogFooter className="mt-2 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end sm:space-x-0">
                    <Button ref={cancelRef} variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        ref={confirmRef}
                        variant="destructive"
                        disabled={chosen.length === 0 || isSubmitting}
                        onClick={() => onConfirm(chosen.map((s) => s.id))}
                    >
                        {confirmLabel}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default DnsTheRestDialog;
