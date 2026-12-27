import { ArrowDown, ArrowUp } from "lucide-react";
import { ReactNode } from "react";

import FlagIcon from "@/Components/Icons/FlagIcon";
import RecordBadge from "@/Components/shared/RecordBadge";
import { StatusBadge } from "@/Components/shared/StatusBadge";
import { needsPersonalBest, PlaceTarget } from "@/lib/commentary";
import {
    CommentaryRow,
    getBounds,
    isSingleFormat,
} from "@/lib/commentaryRound";
import { needText, resultText, slipText } from "@/lib/commentaryText";
import { RecordTag } from "@/lib/liveRecords";
import { cn } from "@/lib/utils";

/** Nothing for someone whose country isn't known */
export const Flag = ({
    country,
    size = 16,
}: {
    country: string | null;
    size?: number;
}) =>
    country && (
        <span className="flex shrink-0 outline-1 -outline-offset-1 outline-foreground/20">
            <FlagIcon country={country} size={size} withTooltip={false} />
        </span>
    );

interface PanelProps {
    title: string;
    note?: ReactNode;
    action?: ReactNode;
    children: ReactNode;
}

export const Panel = ({ title, note, action, children }: PanelProps) => (
    <section
        aria-label={title}
        className="@container overflow-hidden rounded-mobile-card border bg-card md:rounded-2xl"
    >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 pb-2.5 pt-3 md:px-5">
            <h2 className="text-base font-bold">{title}</h2>
            {note && (
                <p className="text-[13px] text-muted-foreground">{note}</p>
            )}
            {action}
        </div>
        {children}
    </section>
);

/** Places won or lost since the last solve everyone has made */
export const Move = ({
    moved,
    className,
}: {
    moved: number;
    className?: string;
}) => {
    if (moved === 0) {
        return (
            <span className={cn("text-faint", className)}>
                <span aria-hidden>–</span>
                <span className="sr-only">Same place</span>
            </span>
        );
    }
    const Icon = moved > 0 ? ArrowUp : ArrowDown;
    return (
        <span
            className={cn(
                "inline-flex items-center gap-0.5 text-[13px] font-semibold",
                moved > 0 ? "text-success" : "text-muted-foreground",
                className
            )}
        >
            <Icon aria-hidden className="size-3.5" />
            <span className="sr-only">{moved > 0 ? "Up" : "Down"} </span>
            {Math.abs(moved)}
        </span>
    );
};

/**
 * A number with its record badge at the top right, outside the flow, so
 * numbers under each other stay aligned
 */
export const Tagged = ({
    tag,
    children,
}: {
    tag?: RecordTag | null;
    children: ReactNode;
}) => (
    <span className="relative inline-block whitespace-nowrap tabular-nums">
        {children}
        {tag && (
            <RecordBadge
                tag={tag}
                className="absolute -top-2 left-full ml-0.5 px-1 py-0.5 text-[11px] leading-none"
            />
        )}
    </span>
);

/** The best single or the average, "~" in front of an average so far */
export const ResultValue = ({
    row,
    type,
}: {
    row: CommentaryRow;
    type: "single" | "average";
}) => {
    const { finalist, set, single, average, isDone } = row;
    if (type === "single") {
        const record = set.find(
            (r) => r.solve !== null && finalist.results[r.solve] === single
        );
        return <Tagged tag={record?.tag}>{resultText(single)}</Tagged>;
    }
    return (
        <Tagged tag={set.find((r) => r.type === "average")?.tag}>
            {!isDone && average !== null && "~"}
            {resultText(average)}
        </Tagged>
    );
};

/** The result the round ranks by */
export const MainResult = ({
    row,
    format,
}: {
    row: CommentaryRow;
    format: string;
}) => (
    <ResultValue
        row={row}
        type={isSingleFormat(format) ? "single" : "average"}
    />
);

/** BPA and WPA, only before the last solve of an average of 5 */
export const Bounds = ({
    row,
    format,
    className,
}: {
    row: CommentaryRow;
    format: string;
    className?: string;
}) => {
    const range = getBounds(format, row);
    if (!range) return null;
    const items = [
        ["BPA", "Best possible average", range.best],
        ["WPA", "Worst possible average", range.worst],
    ] as const;
    return (
        <span
            className={cn(
                "flex flex-wrap gap-x-3 gap-y-0.5 text-xs font-normal tabular-nums",
                className
            )}
        >
            {items.map(([label, meaning, value]) => (
                <span key={label} className="whitespace-nowrap">
                    <abbr
                        title={meaning}
                        className="text-muted-foreground no-underline"
                    >
                        {label}
                    </abbr>{" "}
                    <b
                        className={cn(
                            "font-semibold",
                            value < 0 ? "text-destructive" : "text-foreground"
                        )}
                    >
                        {resultText(value)}
                    </b>
                </span>
            ))}
        </span>
    );
};

interface ChanceProps {
    row: CommentaryRow;
    target: PlaceTarget;
    align?: "center" | "right";
    /** Off when a line below says it for every place at once */
    showPersonalBest?: boolean;
}

/** What a place takes, or why the question is settled */
export const Chance = ({
    row,
    target,
    align = "center",
    showPersonalBest = true,
}: ChanceProps) => {
    const { chance, need, certain, isProjected, mustSlip } = target;
    const box = cn(
        "flex flex-col gap-0.5",
        align === "right" ? "items-end text-right" : "items-center text-center"
    );
    const plain = cn(box, "text-[13px] text-muted-foreground");
    const small = "text-xs font-normal text-muted-foreground";
    if (chance === "sure") {
        return (
            <span className={box}>
                <StatusBadge tone="success">Sure</StatusBadge>
            </span>
        );
    }
    if (chance === "out") return <span className={plain}>Out</span>;
    if (row.isDone ? mustSlip > 0 : need?.kind === "none") {
        return (
            <span className={cn(box, "text-[13px] font-semibold")}>
                If others slip
                <span className="sr-only">. {slipText(target)}</span>
            </span>
        );
    }
    if (!row.isDone && !need) return <span className={plain}>Open</span>;
    if (!need || need.kind === "sure") {
        return (
            <span className={box}>
                <span className="text-[13px] font-semibold">Ahead</span>
                <span className={small}>
                    {certain?.kind === "time"
                        ? `sure with ${resultText(certain.value)}`
                        : "others can pass"}
                </span>
            </span>
        );
    }
    return (
        <span className={box}>
            <span className="text-base font-bold">
                {needText(need, isProjected)}
            </span>
            {showPersonalBest && needsPersonalBest(row.finalist, need) && (
                <span className={small}>needs a PR single</span>
            )}
        </span>
    );
};

export const LoadingRows = ({ rows }: { rows: number }) => (
    <ul aria-hidden className="divide-y">
        {Array.from({ length: rows }, (_, i) => (
            <li key={i} className="flex items-center gap-4 px-4 py-3.5 md:px-5">
                <span className="h-4 w-5 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                <span className="h-4 w-40 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                <span className="ml-auto h-4 w-16 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            </li>
        ))}
    </ul>
);
