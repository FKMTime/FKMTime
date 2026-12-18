import { backendQuery, backendRequest } from "./request";

export interface PhoneKeysStatus {
    /** Whether this server is connected to the FKMTime cloud */
    configured: boolean;
    /** When the phones were last fetched since the server started */
    fetchedAt: string | null;
}

/** Admins only: whether phones can be fetched */
export const phoneKeysStatusQuery =
    backendQuery<PhoneKeysStatus>("phone-keys/status");

/** Fetches the phones again; on failure the stored ones stay */
export const refreshPhoneKeys = async (): Promise<{
    ok: boolean;
    message: string;
}> => {
    const response = await backendRequest("phone-keys/refresh", "POST", true);
    const data = await response.json().catch(() => ({}));
    if (!response.ok)
        return { ok: false, message: data.message ?? "Something went wrong" };
    const total: number = data.total ?? 0;
    return {
        ok: true,
        message: `Phones refreshed, ${total} linked`,
    };
};
