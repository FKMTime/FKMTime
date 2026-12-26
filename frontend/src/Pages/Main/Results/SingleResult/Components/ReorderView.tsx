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
    describeArrangementChanges,
    moveReorderRow,
    NOT_COUNTED_LINE,
    reorderRowsOf,
    stepReorderRow,
} from "@/lib/attemptChains";
import { Attempt, AttemptStatus } from "@/lib/interfaces";
import { cn } from "@/lib/utils";

import { INDENT } from "./AttemptListRow";

interface ReorderRowProps {
    row: AttemptRowInfo;
    canMoveUp: boolean;
    canMoveDown: boolean;
    onStep: (by: -1 | 1) => void;
}

const ReorderRow = ({
    row,
    canMoveUp,
    canMoveDown,
    onStep,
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

    // While dragging, the rows take the order a drop would leave, so an
    // extra over an attempt already shows nested under it
    const displayed = preview ?? rows;
    // How each row reads in the order shown: its level and whether it counts
    const shown = applyArrangement(
        attempts,
        arrangementFromRows(attempts, displayed)
    );
    const infoById = new Map(
        attemptRowsOf(shown, maxAttempts).flatMap((row) =>
            row.attempt ? [[row.attempt.id, row] as const] : []
        )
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
                        ? "bg-primary-soft font-medium text-foreground"
                        : "text-muted-foreground"
                )}
            >
                {message.length
                    ? message.join(". ")
                    : preview || isMoved
                      ? "No time changes."
                      : "Drag a row or use the arrows. Drop an extra on an attempt to redo that attempt with it. The last time in each group counts."}
            </p>
            <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragOver={(event) => {
                    // Once the rows follow the drag, the dragged row can be
                    // under the pointer itself; that changes nothing
                    if (!event.over || event.over.id === event.active.id)
                        return;
                    setPreview(
                        moveReorderRow(
                            attempts,
                            rows,
                            String(event.active.id),
                            String(event.over.id)
                        )
                    );
                }}
                onDragCancel={() => setPreview(null)}
                onDragEnd={(event) => {
                    if (event.over) {
                        setRows(
                            event.over.id === event.active.id
                                ? (preview ?? rows)
                                : moveReorderRow(
                                      attempts,
                                      rows,
                                      String(event.active.id),
                                      String(event.over.id)
                                  )
                        );
                    }
                    setPreview(null);
                }}
            >
                <SortableContext
                    items={displayed}
                    strategy={verticalListSortingStrategy}
                >
                    <ol className="divide-y">
                        {displayed.map((id) => {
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
