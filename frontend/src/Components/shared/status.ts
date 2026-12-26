/**
 * Semantic status colours: live = happens now or advances, success =
 * done/ready, warning = delay/inspection, destructive =
 * incidents/destructive, primary = worth noticing. Only live is solid green
 * (SPEC-030 in FKMTime/fkm-monorepo).
 */
export type StatusTone =
    "live" | "success" | "warning" | "destructive" | "primary" | "neutral";

export const STATUS_TEXT: Record<StatusTone, string> = {
    live: "text-success",
    success: "text-success",
    warning: "text-warning",
    destructive: "text-destructive",
    primary: "text-primary",
    neutral: "text-muted-foreground",
};

export const STATUS_SOFT: Record<StatusTone, string> = {
    live: "bg-success text-success-foreground",
    success: "bg-secondary text-foreground [&>svg]:text-success",
    warning: "bg-warning-soft text-warning",
    destructive: "bg-destructive-soft text-destructive",
    primary: "bg-primary-soft text-primary",
    neutral: "bg-secondary text-muted-foreground",
};

export const STATUS_DOT: Record<StatusTone, string> = {
    live: "bg-success-text",
    success: "bg-primary-text",
    warning: "bg-warning",
    destructive: "bg-destructive",
    primary: "bg-primary-text",
    neutral: "bg-faint",
};

/**
 * A time that is running now. Solid green, so it still differs from a stopped
 * one in the dark theme, where green text can't be read.
 */
export const RUNNING_TIME = "rounded-md bg-success text-success-foreground";
