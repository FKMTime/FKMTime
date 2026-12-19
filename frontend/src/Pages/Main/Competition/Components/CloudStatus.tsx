import { useState } from "react";

import { Button } from "@/Components/ui/button";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useToast } from "@/hooks/useToast";
import {
    CloudStatus as Status,
    cloudStatusQuery,
    invalidateCloudStatus,
    retryCloud,
} from "@/lib/cloud";
import { formatClockTime } from "@/lib/time";

const REFRESH_MS = 30_000;
/** How long the server gets to send before the status is read again */
const RETRY_REFRESH_MS = 2_000;

const cloudStatusText = (status: Status) => {
    const parts = [
        status.state === "off"
            ? "Cloud: off"
            : status.state === "upToDate"
              ? "Cloud: up to date"
              : status.lastSentAt
                ? `Cloud: last sent ${formatClockTime(status.lastSentAt)}`
                : "Cloud: not sent yet",
    ];
    if (status.state !== "off") {
        if (status.problem) parts.push(status.problem);
        if (status.rejected > 0) {
            parts.push(
                `${status.rejected} ${status.rejected === 1 ? "change" : "changes"} refused by the cloud`
            );
        }
    }
    return parts.join(", ");
};

/** Whether the competition's changes reach the FKMTime cloud */
const CloudStatus = () => {
    const { data } = useLiveQuery(cloudStatusQuery, {
        refetchInterval: REFRESH_MS,
    });
    const { toast } = useToast();
    const [isRetrying, setIsRetrying] = useState(false);
    if (!data?.state) return null;

    const retry = async () => {
        setIsRetrying(true);
        // fetch throws when the network is down
        const ok = await retryCloud().catch(() => false);
        if (!ok) {
            setIsRetrying(false);
            toast({
                title: "Could not reach the server",
                variant: "destructive",
            });
            return;
        }
        setTimeout(() => {
            setIsRetrying(false);
            void invalidateCloudStatus();
        }, RETRY_REFRESH_MS);
    };

    return (
        <p className="text-[13px] text-muted-foreground">
            <span>{cloudStatusText(data)}</span>
            {data.state === "behind" && data.canRetry && (
                <Button
                    variant="link"
                    size="sm"
                    className="ml-1 h-auto p-0 md:h-auto"
                    disabled={isRetrying}
                    onClick={() => void retry()}
                >
                    {isRetrying ? "Sending…" : "Retry"}
                </Button>
            )}
        </p>
    );
};

export default CloudStatus;
