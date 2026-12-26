import { cn } from "@/lib/utils";

interface ProgressBarProps {
    value: number;
    max: number;
    label: string;
    className?: string;
}

const ProgressBar = ({ value, max, label, className }: ProgressBarProps) => {
    const percent =
        max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
    return (
        <div
            role="progressbar"
            aria-label={label}
            aria-valuenow={value}
            aria-valuemin={0}
            aria-valuemax={max}
            className={cn(
                "h-1.5 overflow-hidden rounded-full bg-track",
                className
            )}
        >
            <div
                className="h-full w-full rounded-full bg-primary-text transition-transform duration-300 motion-reduce:transition-none"
                // Slide a full-width bar in from the left: animates on the GPU and keeps the rounded end
                style={{ transform: `translateX(${percent - 100}%)` }}
            />
        </div>
    );
};

export default ProgressBar;
