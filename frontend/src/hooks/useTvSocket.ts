import { useEffect, useState } from "react";

import { socket } from "@/socket";

/**
 * A TV page runs its own connection, outside the layouts. True while
 * connected, so the screen can say it is reconnecting.
 */
export const useTvSocket = () => {
    const [isLive, setIsLive] = useState(socket.connected);
    useEffect(() => {
        const handleConnect = () => setIsLive(true);
        const handleDisconnect = () => setIsLive(false);
        socket.on("connect", handleConnect);
        socket.on("disconnect", handleDisconnect);
        socket.connect();
        return () => {
            socket.off("connect", handleConnect);
            socket.off("disconnect", handleDisconnect);
            socket.disconnect();
        };
    }, []);
    return isLive;
};
