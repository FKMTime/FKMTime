import {
    closestCenter,
    DndContext,
    PointerSensor,
    TouchSensor,
    useSensor,
    useSensors,
} from "@dnd-kit/core";
import {
    SortableContext,
    useSortable,
    verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { useState } from "react";

import { Button } from "@/Components/ui/button";
import { useToast } from "@/hooks/useToast";
import { arrangeAttempts } from "@/lib/attempt";
import {
    applyArrangement,
    arrangementFromRows,
    attemptLabel,
    AttemptRowInfo,
    attemptRowsOf,
    attemptShortLabel,
    attemptTimeText,
    chainOf,
    describeArrangementChanges,
    isWaitingForExtra,
    moveReorderRow,
    moveRowToAttempt,
    NOT_COUNTED_LINE,
    reorderRowsOf,
    standardAttemptsOf,
    stepReorderRow,
} from "@/lib/attemptChains";
import { Attempt, AttemptStatus } from "@/lib/interfaces";
import { cn } from "@/lib/utils";

import { INDENT } from "./AttemptListRow";
import UseForMenu, { UseForOption } from "./UseForMenu";

interface ReorderRowProps {
    row: AttemptRowInfo;
    canMoveUp: boolean;
    canMoveDown: boolean;
    onStep: (by: -1 | 1) => void;
    /** Below the Not counted line: the attempts it can go to, without a drag */
    useFor?: UseForOption[];
    onUseFor?: (position: number) => void;
}

const ReorderRow = ({
    row,
    canMoveUp,
    canMoveDown,
    onStep,
    useFor,
    onUseFor,
}: ReorderRowProps) => {
    const { attempt, level, hasChild, counts } = row;
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id: attempt.id });
    const name = attemptLabel(attempt).toLowerCase();
    const hasTime = attempt.status !== AttemptStatus.SCRAMBLED;
    return (
        <li
            ref={setNodeRef}
            style={{ transform: CSS.Transform.toString(transform), transition }}
            className={cn(
                "relative flex items-center gap-2 bg-card py-1.5 pl-1 pr-2 @xl:pl-2 @xl:pr-3",
                isDragging && "z-10 opacity-60 shadow-popover"
            )}
        >
            <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Drag ${name}`}
                className="shrink-0 cursor-grab touch-none"
                {...attributes}
                {...listeners}
            >
                <GripVertical />
            </Button>
            <span
                className="relative flex shrink-0 items-center self-stretch"
                style={{ width: 28 + level * INDENT }}
            >
                {level > 0 && (
                    <span
                        aria-hidden
                        className="absolute -top-1.5 h-[calc(50%+6px)] w-2.5 rounded-bl-md border-b-2 border-l-2 border-border-strong"
                        style={{ left: 6 + (level - 1) * INDENT }}
                    />
                )}
                {hasChild && (
                    <span
                        aria-hidden
                        className="absolute -bottom-1.5 top-[calc(50%+12px)] w-0.5 bg-border-strong"
                        style={{ left: 6 + level * INDENT }}
                    />
                )}
                <span
                    className={cn(
                        "relative text-sm font-semibold",
                        level > 0 && "text-muted-foreground"
                    )}
                    style={{ marginLeft: level * INDENT }}
                >
                    {attemptShortLabel(attempt)}
                </span>
            </span>
            <span
                className={cn(
                    "min-w-0 flex-1 font-mono text-base leading-tight",
                    counts ? "font-semibold" : "text-faint",
                    !counts && hasTime && "line-through"
                )}
            >
                {attemptTimeText(attempt)}
            </span>
            {useFor && onUseFor && useFor.length > 0 && (
                <UseForMenu name={name} options={useFor} onSelect={onUseFor} />
            )}
            <Button
                size="icon-sm"
                variant="ghost"
                disabled={!canMoveUp}
                aria-label={`Move ${name} up`}
                onClick={() => onStep(-1)}
            >
                <ArrowUp />
            </Button>
            <Button
                size="icon-sm"
                variant="ghost"
                disabled={!canMoveDown}
                aria-label={`Move ${name} down`}
                onClick={() => onStep(1)}
            >
                <ArrowDown />
            </Button>
        </li>
    );
};

const NotCountedLine = () => {
    const { setNodeRef, transform, transition } = useSortable({
        id: NOT_COUNTED_LINE,
        disabled: true,
    });
    return (
        <li
            ref={setNodeRef}
            style={{ transform: CSS.Transform.toString(transform), transition }}
            className="bg-secondary/60 px-4 py-1.5 text-xs font-semibold text-faint"
        >
            Not counted
        </li>
    );
};

interface ReorderViewProps {
    resultId: string;
    attempts: Attempt[];
    maxAttempts: number;
    /** Closes the view; saved tells whether anything was saved */
    onClose: (saved: boolean) => void;
}

/**
 * The attempts as one row each, where the order of the rows is the meaning:
 * an attempt starts a group, the extras under it are its redos in order and
 * the last one counts, and extras under the Not counted line count for no
 * attempt. Nothing is saved until Done (SPEC-019).
 */
const ReorderView = ({
    resultId,
    attempts,
    maxAttempts,
    onClose,
}: ReorderViewProps) => {
    const { toast } = useToast();
    const [initial] = useState(() => reorderRowsOf(attempts));
    const [rows, setRows] = useState(initial);
    const [preview, setPreview] = useState<string[] | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(TouchSensor, {
            activationConstraint: { delay: 200, tolerance: 6 },
        })
    );

    const changesFor = (order: string[]) =>
        describeArrangementChanges(
            attempts,
            arrangementFromRows(attempts, order),
            maxAttempts
        );
    const message = changesFor(preview ?? rows);
    const isMoved = rows.join() !== initial.join();

    // How each row reads in the order shown: its level and whether it counts
    const shown = applyArrangement(
        attempts,
        arrangementFromRows(attempts, rows)
    );
    const infoById = new Map(
        attemptRowsOf(shown, maxAttempts).flatMap((row) =>
            row.attempt ? [[row.attempt.id, row] as const] : []
        )
    );

    // What an extra below the line could count for, in the order shown
    const useForOptions: UseForOption[] = standardAttemptsOf(shown).map(
        (standard) => {
            const chain = chainOf(shown, standard);
            const last = chain[chain.length - 1];
            return {
                position: standard.attemptNumber,
                countingTime: isWaitingForExtra(last)
                    ? null
                    : attemptTimeText(last),
            };
        }
    );

    const handleDone = async () => {
        if (!isMoved) {
            onClose(false);
            return;
        }
        setIsSaving(true);
        const { status, message: error } = await arrangeAttempts({
            resultId,
            ...arrangementFromRows(attempts, rows),
        });
        setIsSaving(false);
        if (status === 200) {
            toast({ title: "Attempts saved", variant: "success" });
            onClose(true);
        } else {
            toast({
                title: "Error",
                description: error ?? "Something went wrong",
                variant: "destructive",
            });
        }
    };

    return (
        <section
            aria-label="Reorder attempts"
            className="overflow-hidden rounded-mobile-card border bg-card @xl:rounded-2xl"
        >
            <div className="flex items-center justify-between gap-2 px-4 py-3 @xl:px-5">
                <h2 className="text-sm font-semibold">Reorder</h2>
                <div className="flex gap-1.5">
                    <Button
                        size="sm"
                        variant="ghost"
                        disabled={isSaving}
                        onClick={() => onClose(false)}
                    >
                        Cancel
                    </Button>
                    <Button size="sm" disabled={isSaving} onClick={handleDone}>
                        Done
                    </Button>
                </div>
            </div>
            <p
                role="status"
                aria-label="Time changes"
                className={cn(
                    "border-y px-4 py-2 text-[13px] @xl:px-5",
                    message.length
                        ? "bg-primary/5 font-medium text-foreground"
                        : "text-muted-foreground"
                )}
            >
                {message.length
                    ? message.join(". ")
                    : preview || isMoved
                      ? "No time changes."
                      : "Drag a row or use the arrows. The last time in each group counts. An extra under Not counted can go to an attempt with Use for."}
            </p>
            <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragOver={(event) =>
                    event.over &&
                    setPreview(
                        moveReorderRow(
                            attempts,
                            rows,
                            String(event.active.id),
                            String(event.over.id)
                        )
                    )
                }
                onDragCancel={() => setPreview(null)}
                onDragEnd={(event) => {
                    setPreview(null);
                    if (event.over) {
                        setRows(
                            moveReorderRow(
                                attempts,
                                rows,
                                String(event.active.id),
                                String(event.over.id)
                            )
                        );
                    }
                }}
            >
                <SortableContext
                    items={rows}
                    strategy={verticalListSortingStrategy}
                >
                    <ol className="divide-y">
                        {rows.map((id) => {
                            if (id === NOT_COUNTED_LINE) {
                                return <NotCountedLine key={id} />;
                            }
                            const row = infoById.get(id);
                            if (!row) return null;
                            const step = (by: -1 | 1) =>
                                stepReorderRow(attempts, rows, id, by);
                            return (
                                <ReorderRow
                                    key={id}
                                    row={row}
                                    canMoveUp={step(-1) !== rows}
                                    canMoveDown={step(1) !== rows}
                                    onStep={(by) => setRows(step(by))}
                                    useFor={
                                        row.position === null
                                            ? useForOptions
                                            : undefined
                                    }
                                    onUseFor={(position) =>
                                        setRows(
                                            moveRowToAttempt(
                                                attempts,
                                                rows,
                                                id,
                                                position
                                            )
                                        )
                                    }
                                />
                            );
                        })}
                    </ol>
                </SortableContext>
            </DndContext>
        </section>
    );
};

export default ReorderView;
