import { act, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useTvSocket } from "./useTvSocket";

const socket = vi.hoisted(() => {
    const handlers = new Map<string, () => void>();
    return {
        connected: true,
        handlers,
        on: (event: string, handler: () => void) =>
            handlers.set(event, handler),
        off: (event: string) => handlers.delete(event),
        connect: vi.fn(),
        disconnect: () => {
            socket.connected = false;
            handlers.get("disconnect")?.();
        },
    };
});
vi.mock("@/socket", () => ({ socket }));

/** Closes its connection when left, as the panel's layout does */
const Panel = () => {
    useEffect(() => () => socket.disconnect(), []);
    return null;
};
const PublicPage = () => <p>{useTvSocket() ? "Live" : "Reconnecting"}</p>;

describe("useTvSocket", () => {
    beforeEach(() => {
        socket.connected = true;
        socket.handlers.clear();
        socket.connect.mockClear();
    });

    it("waits for its own connection after the panel closed the last one", () => {
        const { rerender } = render(<Panel />);
        rerender(<PublicPage />);
        expect(socket.connect).toHaveBeenCalledTimes(1);
        expect(screen.getByText("Reconnecting")).toBeTruthy();

        act(() => {
            socket.connected = true;
            socket.handlers.get("connect")?.();
        });
        expect(screen.getByText("Live")).toBeTruthy();
    });

    it("says when the connection drops", () => {
        render(<PublicPage />);
        expect(screen.getByText("Live")).toBeTruthy();

        act(() => socket.disconnect());
        expect(screen.getByText("Reconnecting")).toBeTruthy();
    });
});
