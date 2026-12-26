import { Page } from "@playwright/test";

import { expect, freshDatabase, test } from "../fixtures";
import { createUserInDb } from "../helpers/db";
import { signInAs } from "../helpers/session";

freshDatabase();

const waitForSave = (page: Page, tips: { enabled: boolean; seen: string[] }) =>
    page.waitForResponse(
        (response) =>
            response.url().endsWith("/settings/tips") &&
            response.request().method() === "PUT" &&
            response.request().postData() === JSON.stringify(tips)
    );

test("a new user turns tips on and sees each page's tip once", async ({
    page,
}) => {
    const user = await createUserInDb({
        username: "e2e-tips-delegate",
        password: "tips-pass-1",
        fullName: "Nina Newdelegate",
        roles: ["DELEGATE"],
    });
    await signInAs(page, user);

    const welcome = page.getByRole("region", { name: "Welcome" });
    const tip = page.getByRole("region", { name: "Page tip" });
    await expect(welcome).toContainText("Welcome to FKMTime");
    await welcome.getByRole("button", { name: "Turn on tips" }).click();
    await expect(tip).toContainText("Run a group");
    await tip.getByRole("button", { name: "Got it" }).click();
    await expect(tip).toBeHidden();

    const sidebar = page.getByRole("navigation").first();
    await sidebar.getByRole("link", { name: "Persons" }).click();
    await expect(tip).toContainText("Find a competitor");
    const saved = waitForSave(page, {
        enabled: true,
        seen: ["home", "persons"],
    });
    await sidebar.getByRole("link", { name: "Schedule" }).click();
    await expect(tip).toContainText("See what's next");
    await saved;

    // The panel remembers it, so another device shows the same
    await page.evaluate(() => localStorage.clear());
    await signInAs(page, user, "/persons");
    await expect(page.getByRole("searchbox").first()).toBeVisible();
    await expect(tip).toBeHidden();

    await page.getByRole("button", { name: "Account" }).click();
    const toggle = page.getByRole("menuitemcheckbox", {
        name: "Show page tips",
    });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await sidebar.getByRole("link", { name: "Schedule" }).click();
    await expect(page).toHaveURL(/\/schedule$/);
    await expect(tip).toBeHidden();
});

test("a user who skips the welcome isn't asked again", async ({ page }) => {
    const user = await createUserInDb({
        username: "e2e-tips-staff",
        password: "tips-pass-1",
        fullName: "Nico Newstaff",
        roles: ["STAFF"],
    });
    await signInAs(page, user);

    const welcome = page.getByRole("region", { name: "Welcome" });
    await expect(welcome).toContainText("Open Check in");
    const saved = waitForSave(page, { enabled: false, seen: [] });
    await welcome.getByRole("button", { name: "Skip" }).click();
    await expect(welcome).toBeHidden();
    await saved;

    await page.reload();
    await expect(
        page.getByRole("region", { name: /Hall|Room|Stage/ }).last()
    ).toBeVisible();
    await expect(welcome).toBeHidden();
});
