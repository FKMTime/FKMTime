import { Maximize2, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";

import { Button } from "@/Components/ui/button";

import { ResultDetail } from "../SingleResult/SingleResult";

interface ResultSidePanelProps {
    resultId: string;
    onClose: () => void;
}

/**
 * A result beside the round's table on wide screens. Not a dialog: the
 * table stays as it is, scrolling and clickable, and picking another
 * competitor there swaps what's shown here.
 */
const ResultSidePanel = ({ resultId, onClose }: ResultSidePanelProps) => {
    const ref = useRef<HTMLElement>(null);

    // Keyboard and screen reader users land on the result they opened
    useEffect(() => {
        ref.current?.focus({ preventScroll: true });
    }, [resultId]);

    return (
        <aside
            ref={ref}
            tabIndex={-1}
            aria-label="Result"
            // Below the sticky desktop header (4rem) and main's top padding
            className="sticky top-[5.5rem] flex max-h-[calc(100dvh-7rem)] w-[460px] shrink-0 flex-col overflow-hidden rounded-2xl border bg-background outline-none 2xl:w-[520px]"
        >
            <div className="flex items-center justify-end gap-1 border-b px-2 py-1.5">
                <Button
                    asChild
                    variant="ghost"
                    size="icon-sm"
                    title="Open as a page"
                >
                    <Link
                        to={`/results/${resultId}`}
                        aria-label="Open as a page"
                    >
                        <Maximize2 />
                    </Link>
                </Button>
                <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Close"
                    title="Close"
                    onClick={onClose}
                >
                    <X />
                </Button>
            </div>
            <div className="overflow-y-auto p-4">
                <ResultDetail
                    key={resultId}
                    resultId={resultId}
                    onClose={onClose}
                />
            </div>
        </aside>
    );
};

export default ResultSidePanel;
