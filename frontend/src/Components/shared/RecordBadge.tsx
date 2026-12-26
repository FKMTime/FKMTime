import { RecordTag, recordTagLevel } from "@/lib/liveRecords";
import { cn } from "@/lib/utils";

const SOLID = {
    world: "bg-brand-red text-white",
    continental: "bg-brand-yellow text-black",
    national: "bg-success text-success-foreground",
    personal: "bg-primary text-primary-foreground",
};

const LETTERS = {
    world: "text-destructive",
    continental: "text-warning",
    national: "text-success",
    personal: "text-primary",
};

interface RecordBadgeProps {
    tag: RecordTag;
    /** A projected value: just the coloured letters, as nothing is set yet */
    pace?: boolean;
    className?: string;
}

/** WR, ER, NR…, coloured like WCA Live, and PR in the shared navy (SPEC-017) */
const RecordBadge = ({ tag, pace = false, className }: RecordBadgeProps) => {
    const level = recordTagLevel(tag);
    return (
        <span
            title={pace ? `On ${tag} pace` : tag}
            className={cn(
                "inline-flex items-center font-bold leading-none",
                pace ? LETTERS[level] : cn("rounded", SOLID[level]),
                className
            )}
        >
            {tag}
        </span>
    );
};

export default RecordBadge;
