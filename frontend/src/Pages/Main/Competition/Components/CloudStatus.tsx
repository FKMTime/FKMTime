import { useLiveQuery } from "@/hooks/useLiveQuery";
import { CloudStatus as Status, cloudStatusQuery } from "@/lib/cloud";

const REFRESH_MS = 30_000;

const formatTime = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
    });

const cloudStatusText = (status: Status) => {
    const parts = [
        status.state === "off"
            ? "Cloud: off"
            : status.state === "upToDate"
              ? "Cloud: up to date"
              : status.lastSentAt
                ? `Cloud: last sent ${formatTime(status.lastSentAt)}`
                : "Cloud: not sent yet",
    ];
    if (status.state !== "off") {
        if (status.problem) parts.push(status.problem);
        if (status.rejected > 0) {
            parts.push(
                `${status.rejected} ${status.rejected === 1 ? "entry" : "entries"} rejected`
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
    if (!data?.state) return null;
    return (
        <p className="text-[13px] text-muted-foreground">
            {cloudStatusText(data)}
        </p>
    );
};

export default CloudStatus;
