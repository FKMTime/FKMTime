import { useCallback, useEffect, useRef, useState } from "react";

import ScreenStage, {
    ScreenStageStatus,
} from "@/Components/screen/ScreenStage";
import FKMTimeLogo from "@/Components/shared/FKMTimeLogo";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useSocketEvents } from "@/hooks/useSocketEvents";
import { useTvSocket } from "@/hooks/useTvSocket";
import { useTvTheme } from "@/hooks/useTvTheme";
import { useWakeLock } from "@/hooks/useWakeLock";
import { playChime } from "@/lib/chime";
import {
    SCREEN_TOKEN_KEY,
    ScreenCommand,
    ScreenSettings,
    WaitingScreen,
} from "@/lib/screens";
import { socket } from "@/socket";

const IDENTIFY_MS = 10_000;

const readToken = () => {
    try {
        return localStorage.getItem(SCREEN_TOKEN_KEY);
    } catch {
        return null;
    }
};

const writeToken = (token: string | null) => {
    try {
        if (token) localStorage.setItem(SCREEN_TOKEN_KEY, token);
        else localStorage.removeItem(SCREEN_TOKEN_KEY);
    } catch {
        // A browser without storage pairs again after a restart
    }
};

/**
 * A venue screen paired in the panel (SPEC-022). The first time, it shows a
 * code to add it with; from then on it shows the program the panel picks.
 */
const ScreenPage = () => {
    const isLive = useTvSocket();
    const [settings, setSettings] = useState<ScreenSettings | null>(null);
    const [pairing, setPairing] = useState<WaitingScreen | null>(null);
    const [identifying, setIdentifying] = useState(false);
    const tokenRef = useRef(readToken());
    useTvTheme(settings?.theme ?? "light");
    useDocumentTitle(settings?.name ?? "Add this screen");
    useWakeLock();

    const join = useCallback(() => {
        socket.emit("joinScreen", { token: tokenRef.current ?? undefined });
    }, []);

    // On every connect: the token, or a request for a code
    useEffect(() => {
        if (socket.connected) join();
        socket.on("connect", join);
        return () => {
            socket.off("connect", join);
        };
    }, [join]);

    useSocketEvents({
        screenPairing: (data) => {
            setSettings(null);
            setPairing(data as WaitingScreen);
        },
        screenPaired: (data) => {
            const paired = data as {
                token: string;
                settings: ScreenSettings;
            };
            tokenRef.current = paired.token;
            writeToken(paired.token);
            setPairing(null);
            setSettings(paired.settings);
        },
        screenProgram: (data) => {
            setPairing(null);
            setSettings(data as ScreenSettings);
        },
        // Removed in the panel: forget the token and show a new code
        screenRevoked: () => {
            tokenRef.current = null;
            writeToken(null);
            setSettings(null);
            join();
        },
        screenCommand: (data) => {
            const { kind } = data as { kind: ScreenCommand };
            if (kind === "identify") setIdentifying(true);
            if (kind === "hideName") setIdentifying(false);
            if (kind === "reload") window.location.reload();
            if (kind === "testSound") playChime(settings?.volume ?? 100);
        },
    });

    useEffect(() => {
        if (!identifying) return;
        const done = setTimeout(() => setIdentifying(false), IDENTIFY_MS);
        return () => clearTimeout(done);
    }, [identifying]);

    // An expired code is replaced by a new one
    useEffect(() => {
        if (!pairing) return;
        const wait = new Date(pairing.expiresAt).getTime() - Date.now();
        const renew = setTimeout(join, Math.max(wait, 0));
        return () => clearTimeout(renew);
    }, [pairing, join]);

    // What the screen shows, for the panel's thumbnail; sent again after
    // a reconnect, as the server forgets it with the connection
    const [status, setStatus] = useState<ScreenStageStatus | null>(null);
    const onStatus = useCallback(
        (next: ScreenStageStatus) => setStatus(next),
        []
    );
    useEffect(() => {
        if (!status || !settings || !isLive) return;
        socket.emit("screenStatus", {
            showing: status.showing,
            soundAllowed: !status.soundBlocked,
            size: `${window.innerWidth}x${window.innerHeight}`,
        });
    }, [status, settings, isLive]);

    if (settings) {
        return (
            <ScreenStage
                screenId={settings.id}
                program={settings.program}
                roomId={settings.roomId}
                isLive={isLive}
                sound={settings.soundEnabled}
                volume={settings.volume}
                announcements={settings.announcements}
                identify={identifying ? settings.name : null}
                onStatus={onStatus}
            />
        );
    }

    return (
        <main className="flex h-dvh flex-col items-center justify-center gap-10 bg-background p-10 text-center">
            <FKMTimeLogo className="h-12" />
            {pairing ? (
                <>
                    <p className="text-3xl text-muted-foreground">
                        Add this screen in the FKMTime panel, under Screens,
                        with the code
                    </p>
                    <p
                        aria-label={`Code ${pairing.code.split("").join(" ")}`}
                        className="font-mono text-[10rem] leading-none font-bold tracking-[0.2em]"
                    >
                        {pairing.code}
                    </p>
                    <p className="text-xl text-muted-foreground">
                        A new code comes up every 10 minutes.
                    </p>
                </>
            ) : (
                <p role="status" className="text-3xl text-muted-foreground">
                    {isLive ? "Connecting…" : "Waiting for the server…"}
                </p>
            )}
        </main>
    );
};

export default ScreenPage;
