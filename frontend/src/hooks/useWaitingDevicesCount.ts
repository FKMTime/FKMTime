import { useState } from "react";

import { useSocketEvents } from "@/hooks/useSocketEvents";
import { useSocketRoom } from "@/hooks/useSocketRoom";

/**
 * How many devices are waiting to be connected, kept live over the socket
 * while `enabled`. Its room only gets the count, not the Devices page's
 * per-station updates.
 */
export const useWaitingDevicesCount = (enabled: boolean) => {
    const [count, setCount] = useState(0);
    useSocketRoom(enabled ? "DeviceRequests" : null);
    useSocketEvents({
        deviceRequestCount: (data) =>
            setCount((data as { count: number }).count),
    });
    return enabled ? count : 0;
};
