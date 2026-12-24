import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useDelegateAccessSocket } from "./useDelegateAccessSocket";

vi.mock("@/lib/permissions", () => ({ isDelegate: () => true }));
vi.mock("@/lib/delegateGrants", () => ({ invalidateDelegateGrants: vi.fn() }));

describe("useDelegateAccessSocket", () => {
    const socket = {
        connected: true,
        emit: vi.fn(),
        on: vi.fn(),
        off: vi.fn(),
    };
    const emitted = () => socket.emit.mock.calls.map(([event]) => event);
    const render = () =>
        renderHook(() =>
            useDelegateAccessSocket(socket as never, "user-1", vi.fn())
        );

    beforeEach(() => {
        socket.connected = true;
        socket.emit.mockClear();
    });

    it("leaves the delegates' room on unmount", () => {
        const { unmount } = render();
        unmount();

        expect(emitted()).toEqual([
            "joinDelegateAccess",
            "joinDelegateGrants",
            "leaveDelegateGrants",
        ]);
    });

    it("sends no leave once the connection is closed", () => {
        const { unmount } = render();
        socket.connected = false;
        unmount();

        expect(emitted()).toEqual(["joinDelegateAccess", "joinDelegateGrants"]);
    });
});
