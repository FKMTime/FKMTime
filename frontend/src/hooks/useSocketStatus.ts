import { useEffect, useState } from "react";

import { socket } from "@/socket";

/** Grace period before a socket that never connected counts as down */
const FIRST_CONNECT_GRACE_MS = 3000;

/**
 * Whether the live connection is down. False while connected, and during a
 * short grace period on page load so the first connect doesn't flash it.
 */
export const useIsSocketDown = () => {
    const [isConnected, setIsConnected] = useState(socket.connected);
    const [isPastGrace, setIsPastGrace] = useState(socket.connected);

    useEffect(() => {
        const handleConnect = () => {
            setIsConnected(true);
            setIsPastGrace(true);
        };
        const handleDisconnect = () => setIsConnected(false);
        socket.on("connect", handleConnect);
        socket.on("disconnect", handleDisconnect);
        const timeout = setTimeout(
            () => setIsPastGrace(true),
            FIRST_CONNECT_GRACE_MS
        );
        return () => {
            socket.off("connect", handleConnect);
            socket.off("disconnect", handleDisconnect);
            clearTimeout(timeout);
        };
    }, []);

    return !isConnected && isPastGrace;
};

/**
 * When the live connection went down; null while it's up. A page that never
 * connected counts from when it opened.
 */
export const useDisconnectedSince = () => {
    const isDown = useIsSocketDown();
    const [since, setSince] = useState(() => new Date());
    useEffect(() => {
        const handleDisconnect = () => setSince(new Date());
        socket.on("disconnect", handleDisconnect);
        return () => {
            socket.off("disconnect", handleDisconnect);
        };
    }, []);
    return isDown ? since : null;
};
