import { expect, Page } from "@playwright/test";

/**
 * The time of an attempt or extra in a result's attempts table, by its name
 * ("Attempt 2", "Extra 1"); clicking it opens the attempt's details
 */
export const attemptTime = (page: Page, name: string) =>
    page
        .getByRole("region", { name: "Attempts" })
        .getByRole("button", { name: `${name} details`, exact: true });

/** Opens an attempt's details, where its Edit, Give extra and Delete are */
export const openAttempt = async (page: Page, name: string) => {
    const time = attemptTime(page, name);
    if ((await time.getAttribute("aria-expanded")) !== "true") {
        await time.click();
    }
    await expect(time).toHaveAttribute("aria-expanded", "true");
};

/** A button in the open attempt's details */
export const attemptAction = (page: Page, label: string) =>
    page
        .getByRole("region", { name: "Attempts" })
        .getByRole("button", { name: label, exact: true });

/** The attempts still waiting for their extra */
export const waitingForExtra = (page: Page) =>
    page
        .getByRole("region", { name: "Attempts" })
        .getByText("Waiting for the extra", { exact: true })
        .filter({ visible: true });

/** Picks an action from the ⋮ menu in the result's header */
export const chooseResultAction = async (page: Page, action: string) => {
    // A menu closed a moment ago stays in the page while it fades out, and
    // until it's gone it takes a press on ⋮ for a click outside it and
    // closes the menu that press opens
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page
        .getByRole("main")
        .locator("header")
        .getByRole("button", { name: /^More actions for/ })
        .click();
    // A menu on desktop, a bottom sheet on a phone
    await page
        .getByRole("menuitem", { name: action })
        .or(page.getByRole("dialog").getByRole("button", { name: action }))
        .click();
};
