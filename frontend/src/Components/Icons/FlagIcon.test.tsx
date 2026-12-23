import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import FlagIcon from "./FlagIcon";

describe("FlagIcon", () => {
    it("names the country on the button that shows the tooltip", () => {
        render(<FlagIcon country="PL" />);

        expect(screen.getByRole("button", { name: "Poland" })).toBeTruthy();
    });

    it("is an image named after the country without a tooltip", () => {
        render(<FlagIcon country="PL" withTooltip={false} />);

        expect(screen.queryByRole("button")).toBeNull();
        expect(screen.getByRole("img", { name: "Poland" })).toBeTruthy();
    });
});
