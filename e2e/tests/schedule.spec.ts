import { expect, freshDatabase, signedInAs, test } from "../fixtures";

freshDatabase();
signedInAs("delegate");

test("the schedule table fits a 1280px wide laptop", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/schedule");

    const main = page.getByRole("main");
    const results = main
        .getByRole("link", { name: "Results", exact: true })
        .filter({ visible: true })
        .first();
    await expect(results).toBeInViewport({ ratio: 1 });
    await expect(
        main
            .getByRole("link", { name: "Attendance", exact: true })
            .filter({ visible: true })
            .first()
    ).toBeInViewport({ ratio: 1 });

    // The table scrolls inside its own box, so the page never shows it
    const hiddenWidth = await results.evaluate((link) => {
        const table = link.closest(".overflow-x-auto")!;
        return table.scrollWidth - table.clientWidth;
    });
    expect(hiddenWidth).toBe(0);
});
