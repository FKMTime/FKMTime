import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { changePassword } from "@/lib/settings";

import ChangePasswordModal from "./ChangePasswordModal";

vi.mock("@/lib/settings", () => ({ changePassword: vi.fn() }));

const fill = async (current: string, next: string) => {
    render(<ChangePasswordModal isOpen onClose={onClose} />);
    if (current)
        await userEvent.type(
            screen.getByLabelText("Current password"),
            current
        );
    await userEvent.type(screen.getByLabelText("New password"), next);
    await userEvent.type(screen.getByLabelText("Confirm new password"), next);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
};

const onClose = vi.fn();

describe("ChangePasswordModal", () => {
    beforeEach(() => {
        vi.mocked(changePassword).mockReset();
        onClose.mockReset();
    });

    it("accepts a current password shorter than a new one may be", async () => {
        vi.mocked(changePassword).mockResolvedValue({
            status: 200,
            message: "Password changed",
        });
        await fill("short", "longer-password");
        expect(changePassword).toHaveBeenCalledWith("short", "longer-password");
        expect(onClose).toHaveBeenCalled();
    });

    it("says that the current password is wrong", async () => {
        vi.mocked(changePassword).mockResolvedValue({
            status: 403,
            message: "Current password is wrong",
        });
        await fill("not-this-one", "longer-password");
        await screen.findByText("Current password is wrong");
        expect(onClose).not.toHaveBeenCalled();
    });

    it("asks for the current password and still limits the new one", async () => {
        await fill("", "tiny");
        await screen.findByText("Enter your current password");
        screen.getByText("New password must be at least 6 characters");
        expect(changePassword).not.toHaveBeenCalled();
    });
});
