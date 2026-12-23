import { cleanup, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import CreateAttemptModal from "./CreateAttemptModal";

const access = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock("@/hooks/useDelegateAccess", () => ({
    useDelegateAccess: () => ({
        can: (permission: string) => access.permissions.includes(permission),
    }),
}));

describe("CreateAttemptModal", () => {
    it("offers an extra only to who may give one", () => {
        const offersExtra = (permissions: string[]) => {
            access.permissions = permissions;
            render(
                <CreateAttemptModal
                    isOpen
                    onClose={vi.fn()}
                    roundId="333-r1"
                    competitorId="p1"
                />
            );
            const extra = screen.queryByRole("radio", {
                name: "Extra granted",
            });
            cleanup();
            return extra !== null;
        };
        expect(offersExtra(["ADD_ATTEMPT", "GIVE_EXTRA"])).toBe(true);
        expect(offersExtra(["ADD_ATTEMPT"])).toBe(false);
    });
});
