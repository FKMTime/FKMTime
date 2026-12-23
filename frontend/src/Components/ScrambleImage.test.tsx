import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ScrambleImage from "./ScrambleImage";

const drawScramble = vi.hoisted(() => vi.fn());
vi.mock("@/lib/scrambleImage", () => ({ drawScramble }));

const image = (label: string) => {
    const element = document.createElement("span");
    element.textContent = label;
    return element;
};

describe("ScrambleImage", () => {
    beforeEach(() => drawScramble.mockReset());

    it("shows the image of the current scramble only", async () => {
        let finishFirst: (element: HTMLElement) => void = () => undefined;
        drawScramble.mockImplementation((scramble: string) =>
            scramble === "R"
                ? new Promise((resolve) => (finishFirst = resolve))
                : Promise.resolve(image(scramble))
        );
        const { rerender } = render(
            <ScrambleImage scramble="R" eventId="333" />
        );
        rerender(<ScrambleImage scramble="U" eventId="333" />);
        await screen.findByText("U");
        finishFirst(image("R"));
        await Promise.resolve();

        expect(screen.queryByText("R")).toBeNull();
        expect(screen.getByText("U")).toBeTruthy();
    });

    it("clears the old image when the next scramble can't be drawn", async () => {
        drawScramble.mockResolvedValueOnce(image("R"));
        const { rerender } = render(
            <ScrambleImage scramble="R" eventId="333" />
        );
        await screen.findByText("R");
        drawScramble.mockRejectedValueOnce(new Error("unreadable"));
        rerender(<ScrambleImage scramble="(" eventId="333" />);

        await waitFor(() => expect(drawScramble).toHaveBeenCalledTimes(2));
        expect(screen.queryByText("R")).toBeNull();
    });
});
