import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AnnouncementPreset } from "@/lib/announcements";

import SavedMessages from "./SavedMessages";

const { announcePreset, addAnnouncementPreset, removeAnnouncementPreset } =
    vi.hoisted(() => ({
        announcePreset: vi.fn(),
        addAnnouncementPreset: vi.fn(),
        removeAnnouncementPreset: vi.fn(),
    }));
vi.mock("@/lib/announcements", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/announcements")>()),
    announcePreset,
    addAnnouncementPreset,
    removeAnnouncementPreset,
}));

const lunch: AnnouncementPreset = {
    id: "lunch",
    title: "Lunch break",
    subtitle: "Back at 13:00",
};
const awards: AnnouncementPreset = {
    id: "awards",
    title: "Awards ceremony",
    subtitle: null,
};

const savedMessages = () =>
    within(screen.getByRole("region", { name: "Saved messages" }));

describe("SavedMessages", () => {
    beforeEach(() => {
        announcePreset.mockReset().mockResolvedValue({ ok: true });
        addAnnouncementPreset.mockReset().mockResolvedValue({ ok: true });
        removeAnnouncementPreset.mockReset().mockResolvedValue({ ok: true });
    });

    it("puts a saved message on the screens in one click", async () => {
        render(<SavedMessages presets={[lunch, awards]} />);
        await userEvent.click(
            savedMessages().getByRole("button", { name: "Lunch break" })
        );
        expect(announcePreset).toHaveBeenCalledWith(lunch);
    });

    it("offers to save one when there are none", () => {
        render(<SavedMessages presets={[]} />);
        expect(
            savedMessages().getByRole("button", { name: "Save a message" })
        ).toBeTruthy();
    });

    it("saves a new message with its subtitle", async () => {
        render(<SavedMessages presets={[lunch]} />);
        await userEvent.click(
            screen.getByRole("button", { name: "Edit saved messages" })
        );
        await userEvent.type(
            screen.getByLabelText("A new message"),
            "  Please return your scorecards "
        );
        await userEvent.type(
            screen.getByLabelText("Subtitle (optional)"),
            "At the desk"
        );
        await userEvent.click(screen.getByRole("button", { name: "Save" }));
        expect(addAnnouncementPreset).toHaveBeenCalledWith({
            title: "Please return your scorecards",
            subtitle: "At the desk",
        });
        expect(
            (screen.getByLabelText("A new message") as HTMLInputElement).value
        ).toBe("");
    });

    it("removes a saved message", async () => {
        render(<SavedMessages presets={[lunch, awards]} />);
        await userEvent.click(
            screen.getByRole("button", { name: "Edit saved messages" })
        );
        await userEvent.click(
            screen.getByRole("button", { name: "Remove Awards ceremony" })
        );
        expect(removeAnnouncementPreset).toHaveBeenCalledWith("awards");
    });

    it("shows why saving failed", async () => {
        addAnnouncementPreset.mockResolvedValue({
            ok: false,
            message: "title should not be empty",
        });
        render(<SavedMessages presets={[]} />);
        await userEvent.click(
            screen.getByRole("button", { name: "Save a message" })
        );
        await userEvent.type(screen.getByLabelText("A new message"), "x");
        await userEvent.click(screen.getByRole("button", { name: "Save" }));
        expect(
            await screen.findByText("title should not be empty")
        ).toBeTruthy();
    });
});
