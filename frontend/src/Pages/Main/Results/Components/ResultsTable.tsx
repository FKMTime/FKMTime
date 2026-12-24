import { Eraser, List, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import {
    AdvancingBadge,
    LiveSyncBadge,
} from "@/Components/IntegratedLive/LiveResultBadges";
import RowActions, { RowAction } from "@/Components/shared/RowActions";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/Components/ui/table";
import { useConfirm } from "@/hooks/useConfirm";
import { useDelegateAccess } from "@/hooks/useDelegateAccess";
import { useNow } from "@/hooks/useNow";
import { useToast } from "@/hooks/useToast";
import { formattedBest } from "@/lib/average";
import { refreshMyDelegateGrants } from "@/lib/delegateGrants";
import { H2hStage, STAGE_LABELS } from "@/lib/h2h";
import {
    IntegratedLiveOnlyInWca,
    IntegratedLiveResultView,
    Result,
} from "@/lib/interfaces";
import { RankedResult } from "@/lib/ranking";
import {
    attemptWithPenaltyToString,
    resultToString,
} from "@/lib/resultFormatters";
import { deleteResultById } from "@/lib/results";

import MobileResultRow from "./MobileResultRow";

/** WCA Integrated Live Results next to the table (SPEC-006 section 5) */
export interface ResultsTableLive {
    byResultId: Map<string, IntegratedLiveResultView>;
    /** Results the WCA has that FKMTime doesn't, shown greyed at the end */
    onlyInWca: IntegratedLiveOnlyInWca[];
    /** Extra row menu items, e.g. Clear and Quit from round */
    itemsFor: (result: Result, view?: IntegratedLiveResultView) => RowAction[];
    onClearOnlyInWca: (row: IntegratedLiveOnlyInWca) => void;
}

interface ResultsTableProps {
    rows: RankedResult[];
    maxAttempts: number;
    /** The round's WCIF format ("a", "m", "1"...) */
    format: string;
    /** After a result was deleted or a penalty changed */
    onChanged: () => void;
    /** Latest order: phone rows say which attempt was entered and when */
    showLastEntered?: boolean;
    live?: ResultsTableLive;
    /**
     * A head-to-head round (SPEC-001): the stage each result's competitor
     * reached. The table then has #, Competitor, Best and Stage reached,
     * and no attempts or average.
     */
    stageReached?: (result: Result) => H2hStage | null;
    /**
     * Opens a result beside the table instead of on its own page: a click
     * anywhere on its row does. The panel has Delete result and View
     * attempts itself, so the row drops them.
     */
    onOpenResult?: (resultId: string) => void;
    /** The result open beside the table, highlighted */
    selectedResultId?: string | null;
}

const averageText = (row: RankedResult) =>
    row.average === null ? "" : resultToString(row.average);

const ResultsTable = ({
    rows,
    maxAttempts: roundAttempts,
    format,
    onChanged,
    showLastEntered = false,
    live,
    stageReached,
    onOpenResult,
    selectedResultId,
}: ResultsTableProps) => {
    const isH2h = stageReached !== undefined;
    const maxAttempts = isH2h ? 0 : roundAttempts;
    const stageText = (result: Result) => {
        const stage = stageReached?.(result);
        return stage ? STAGE_LABELS[stage] : "";
    };
    const navigate = useNavigate();
    const confirm = useConfirm();
    const { toast } = useToast();
    const access = useDelegateAccess();
    const now = useNow();
    // One competitor's attempts open at a time on phones
    const [expandedId, setExpandedId] = useState<string | null>(null);

    const toggleRow = (id: string) => {
        const isOpening = expandedId !== id;
        setExpandedId(isOpening ? id : null);
        // Delegate access covers a competitor from their first solve in the
        // group, so who may be edited can have changed since it loaded
        if (isOpening && access.active.length > 0) {
            void refreshMyDelegateGrants();
        }
    };

    const handleDelete = (result: Result) => {
        confirm({
            title: `Delete the result of ${result.person.name}?`,
            description: "This action cannot be undone.",
            confirmLabel: "Delete result",
            onConfirm: async () => {
                const status = await deleteResultById(result.id);
                if (status === 204) {
                    onChanged();
                } else {
                    toast({
                        title: "Error",
                        description: "Something went wrong",
                        variant: "destructive",
                    });
                }
            },
        }).catch(() => undefined);
    };

    const menuItems = (result: Result) => [
        ...(live?.itemsFor(result, live.byResultId.get(result.id)) ?? []),
        {
            label: "Delete result",
            icon: Trash2,
            destructive: true,
            hidden: !!onOpenResult,
            onSelect: () => handleDelete(result),
        },
    ];

    const openResult = (resultId: string) =>
        onOpenResult
            ? onOpenResult(resultId)
            : navigate(`/results/${resultId}`);

    const actions = (result: Result) => (
        <RowActions
            subject={result.person.name}
            primary={{
                label: "View attempts",
                icon: List,
                hidden: !!onOpenResult,
                onSelect: () => openResult(result.id),
            }}
            items={menuItems(result)}
        />
    );

    const name = (result: Result) => (
        <>
            <span className="font-semibold">{result.person.name}</span>
            {result.person.registrantId && (
                <span className="text-faint">
                    {" "}
                    ({result.person.registrantId})
                </span>
            )}
        </>
    );

    const badges = (result: Result, className = "ml-2") => {
        const view = live?.byResultId.get(result.id);
        if (!view) return null;
        return (
            <span className={`${className} inline-flex gap-1 align-middle`}>
                <AdvancingBadge view={view} />
                <LiveSyncBadge view={view} />
            </span>
        );
    };

    const onlyInWca = live?.onlyInWca ?? [];
    const onlyInWcaName = (row: IntegratedLiveOnlyInWca) =>
        row.name ?? `Registration ${row.registrationId}`;
    const onlyInWcaActions = (row: IntegratedLiveOnlyInWca) => (
        <RowActions
            subject={onlyInWcaName(row)}
            items={[
                {
                    label: "Clear in WCA live results",
                    icon: Eraser,
                    destructive: true,
                    onSelect: () => live?.onClearOnlyInWca(row),
                },
            ]}
        />
    );

    return (
        <>
            <div className="hidden overflow-x-auto md:block">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead className="w-12 pl-5">#</TableHead>
                            <TableHead>Competitor</TableHead>
                            {Array.from({ length: maxAttempts }, (_, i) => (
                                <TableHead key={i} className="text-right">
                                    {i + 1}
                                </TableHead>
                            ))}
                            {!isH2h && (
                                <TableHead className="text-right">
                                    Average
                                </TableHead>
                            )}
                            <TableHead className="text-right">Best</TableHead>
                            {isH2h && <TableHead>Stage reached</TableHead>}
                            <TableHead>
                                <span className="sr-only">Actions</span>
                            </TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {rows.map((row) => (
                            <TableRow
                                key={row.result.id}
                                data-state={
                                    row.result.id === selectedResultId
                                        ? "selected"
                                        : undefined
                                }
                                aria-current={
                                    row.result.id === selectedResultId ||
                                    undefined
                                }
                                className={
                                    onOpenResult ? "cursor-pointer" : undefined
                                }
                                onClick={
                                    onOpenResult
                                        ? () => onOpenResult(row.result.id)
                                        : undefined
                                }
                            >
                                <TableCell className="pl-5 text-muted-foreground">
                                    {row.position}
                                </TableCell>
                                <TableCell>
                                    {onOpenResult ? (
                                        // The row's click opens it; the
                                        // button gives keyboards a way in
                                        <button
                                            type="button"
                                            className="text-left hover:underline"
                                        >
                                            {name(row.result)}
                                        </button>
                                    ) : (
                                        <Link
                                            to={`/results/${row.result.id}`}
                                            className="hover:underline"
                                        >
                                            {name(row.result)}
                                        </Link>
                                    )}
                                    {badges(row.result)}
                                </TableCell>
                                {Array.from({ length: maxAttempts }, (_, i) => (
                                    <TableCell
                                        key={i}
                                        className="whitespace-nowrap text-right"
                                    >
                                        {row.submitted[i]
                                            ? attemptWithPenaltyToString(
                                                  row.submitted[i]
                                              )
                                            : ""}
                                    </TableCell>
                                ))}
                                {!isH2h && (
                                    <TableCell className="text-right font-bold">
                                        {averageText(row)}
                                    </TableCell>
                                )}
                                <TableCell
                                    className={
                                        isH2h
                                            ? "text-right font-bold"
                                            : "text-right text-muted-foreground"
                                    }
                                >
                                    {formattedBest(row.submitted)}
                                </TableCell>
                                {isH2h && (
                                    <TableCell className="text-muted-foreground">
                                        {stageText(row.result)}
                                    </TableCell>
                                )}
                                <TableCell
                                    className="pr-3"
                                    // The menu's clicks, its portal's too,
                                    // aren't the row's
                                    onClick={(event) => event.stopPropagation()}
                                >
                                    {actions(row.result)}
                                </TableCell>
                            </TableRow>
                        ))}
                        {onlyInWca.map((row) => (
                            <TableRow
                                key={`wca-${row.registrationId}`}
                                className="text-muted-foreground"
                            >
                                <TableCell className="pl-5">—</TableCell>
                                <TableCell>
                                    <span className="font-semibold">
                                        {onlyInWcaName(row)}
                                    </span>
                                    <span className="ml-2 text-xs">
                                        Only in WCA live results
                                    </span>
                                </TableCell>
                                {Array.from({ length: maxAttempts }, (_, i) => (
                                    <TableCell
                                        key={i}
                                        className="whitespace-nowrap text-right"
                                    >
                                        {row.attempts[i] !== undefined
                                            ? resultToString(row.attempts[i])
                                            : ""}
                                    </TableCell>
                                ))}
                                <TableCell />
                                <TableCell />
                                <TableCell className="pr-3">
                                    {onlyInWcaActions(row)}
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </div>

            {!isH2h && rows.length > 0 && (
                <div
                    className="flex items-center gap-2 border-b py-1.5 pl-4 pr-1.5 text-xs text-faint md:hidden"
                    aria-hidden
                >
                    <span className="w-6">#</span>
                    <span className="flex-1">Competitor</span>
                    <span className="w-16 text-right">Average</span>
                    <span className="w-14 text-right">Best</span>
                    <span className="w-11" />
                </div>
            )}
            <ul className="flex flex-col divide-y md:hidden">
                {rows.map((row) =>
                    isH2h ? (
                        <li
                            key={row.result.id}
                            className="flex items-center gap-3 py-2.5 pl-4 pr-1.5"
                        >
                            <span className="w-6 text-sm text-faint">
                                {row.position}
                            </span>
                            <Link
                                to={`/results/${row.result.id}`}
                                className="min-w-0 flex-1"
                            >
                                <p className="truncate text-sm">
                                    {name(row.result)}
                                    {badges(row.result)}
                                </p>
                                <p className="truncate text-xs text-muted-foreground">
                                    {stageText(row.result)}
                                </p>
                            </Link>
                            <p className="text-right text-sm font-bold">
                                {formattedBest(row.submitted)}
                            </p>
                            {actions(row.result)}
                        </li>
                    ) : (
                        <MobileResultRow
                            key={row.result.id}
                            row={row}
                            maxAttempts={maxAttempts}
                            format={format}
                            isExpanded={expandedId === row.result.id}
                            canEdit={access.canEditResult(row.result)}
                            onToggle={() => toggleRow(row.result.id)}
                            onChanged={onChanged}
                            badges={badges(row.result, "")}
                            actions={
                                <RowActions
                                    subject={row.result.person.name}
                                    items={menuItems(row.result)}
                                />
                            }
                            now={showLastEntered ? now : undefined}
                        />
                    )
                )}
                {onlyInWca.map((row) => (
                    <li
                        key={`wca-${row.registrationId}`}
                        className="flex items-center gap-3 py-2.5 pl-4 pr-1.5 text-muted-foreground"
                    >
                        <span className="w-6 text-sm text-faint">—</span>
                        <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold">
                                {onlyInWcaName(row)}
                            </p>
                            <p className="truncate text-xs">
                                Only in WCA live results:{" "}
                                {row.attempts.map(resultToString).join("  ")}
                            </p>
                        </div>
                        {onlyInWcaActions(row)}
                    </li>
                ))}
            </ul>
        </>
    );
};

export default ResultsTable;
