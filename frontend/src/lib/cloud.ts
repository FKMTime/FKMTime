import { queryClient } from "./queryClient";
import { backendQuery, backendRequest } from "./request";

export interface CloudStatus {
    state: "off" | "upToDate" | "behind";
    /** When the cloud last acknowledged the venue's changes */
    lastSentAt: string | null;
    /** Why sending stopped or fails, if it does */
    problem: string | null;
    /** Changes the cloud refused since the server started */
    rejected: number;
    /** Whether a retry would send sooner than waiting */
    canRetry: boolean;
}

/** Whether the venue's changes reach the FKMTime cloud */
export const cloudStatusQuery = backendQuery<CloudStatus>("cloud/status");

/** Has the server send its changes to the cloud now, instead of waiting */
export const retryCloud = async () => {
    const response = await backendRequest("cloud/retry", "POST", true);
    return response.ok;
};

export const invalidateCloudStatus = () =>
    queryClient.invalidateQueries({ queryKey: [cloudStatusQuery.key] });
