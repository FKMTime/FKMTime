import { backendQuery, backendRequest } from "./request";

export interface RecordsStatus {
    /** When the WCA records were last fetched; null if never */
    fetchedAt: string | null;
}

/** When the records live solving tags with were fetched (SPEC-017) */
export const recordsStatusQuery = backendQuery<RecordsStatus>("records/status");

/** Fetches the WCA's records again; on failure the stored ones stay */
export const refreshRecords = async (): Promise<{
    ok: boolean;
    message: string;
}> => {
    const response = await backendRequest("records/refresh", "POST", true);
    if (response.ok)
        return { ok: true, message: "Records fetched from the WCA" };
    const data = await response.json().catch(() => ({}));
    return { ok: false, message: data.message ?? "Something went wrong" };
};
