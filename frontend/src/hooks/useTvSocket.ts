import { useEffect, useSyncExternalStore } from "react";

import { socket } from "@/socket";

const subscribe = (onChange: () => void) => {
    socket.on("connect", onChange);
    socket.on("disconnect", onChange);
    return () => {
        socket.off("connect", onChange);
        socket.off("disconnect", onChange);
    };
};
const isConnected = () => socket.connected;

/**
 * A public page runs its own connection, apart from the panel's. True while
 * connected, so the screen can say it is reconnecting.
 */
export const useTvSocket = () => {
    // Read again once subscribed: the panel closes its connection between the
    // first render and then
    const isLive = useSyncExternalStore(subscribe, isConnected);
    useEffect(() => {
        socket.connect();
        return () => {
            socket.disconnect();
        };
    }, []);
    return isLive;
};
