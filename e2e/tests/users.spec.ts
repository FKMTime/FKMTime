import { Page } from "@playwright/test";

import { expect, freshDatabase, signedInAs, test } from "../fixtures";
import { createUserInDb, withDb } from "../helpers/db";
import { confirm, expectToast } from "../helpers/ui";
import { storageStatePath } from "../helpers/users";

freshDatabase();
signedInAs("delegate");

const usersTable = (page: Page) => page.getByRole("main").getByRole("table");
const userRow = (page: Page, name: string) =>
    usersTable(page).getByRole("row").filter({ hasText: name });

const pickRoles = async (
    page: Page,
    roles: string[],
    trigger = /Select roles/
) => {
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: trigger }).first().click();
    for (const role of roles) {
        await page.getByRole("option", { name: role, exact: true }).click();
    }
    await page.getByRole("option", { name: "Close" }).click();
};

test.describe("users", () => {
    test("lists the accounts with their type and roles", async ({ page }) => {
        await page.goto("/users");
        await expect(page.getByRole("tab", { name: "Users" })).toHaveAttribute(
            "aria-selected",
            "true"
        );
        const row = userRow(page, "Olive Organizer");
        await expect(row).toContainText("Panel account");
        await expect(row).toContainText("Organizer");
        await expect(userRow(page, "Admin")).toContainText("Admin");
    });

    test("only an admin can end team sessions and nobody edits the team account", async ({
        page,
        browser,
    }) => {
        await withDb((db) =>
            db.query(`
            WITH member AS (
                INSERT INTO users (id, full_name, roles, updated_at)
                VALUES (gen_random_uuid()::text, 'Team Tester', ARRAY['ADMIN']::"Role"[], now())
                RETURNING id
            )
            INSERT INTO team_identities (issuer, subject, user_id)
            SELECT 'https://auth.example.test', 'team-tester', id FROM member
        `)
        );
        await page.goto("/users");
        const row = userRow(page, "Team Tester");
        await expect(row).toContainText("FKMTime team");
        await expect(row.getByRole("button")).toHaveCount(0);
        const context = await browser.newContext({
            storageState: storageStatePath("admin"),
        });
        try {
            const admin = await context.newPage();
            await admin.goto("/users");
            const adminRow = userRow(admin, "Team Tester");
            await expect(adminRow.getByRole("button")).toHaveCount(1);
            await adminRow
                .getByRole("button", { name: "End team sessions" })
                .click();
            await confirm(admin);
            await expectToast(admin, "Team sessions ended");
        } finally {
            await context.close();
        }
    });

    test("creates a panel account", async ({ page }) => {
        await page.goto("/users");
        await page.getByRole("button", { name: "Create user" }).click();
        const dialog = page.getByRole("dialog", { name: "Create user" });
        await expect(
            dialog.getByRole("tab", { name: "Panel account" })
        ).toHaveAttribute("aria-selected", "true");
        await dialog.getByLabel("Username").fill("e2e-new-runner");
        await dialog.getByLabel("Full name").fill("Rory Runner");
        await dialog.getByLabel("Password").fill("runner-pass-1");
        await pickRoles(page, ["Staff", "Stage leader"]);
        // A stage lead needs rooms before the account can be created
        const create = dialog.getByRole("button", { name: "Create" });
        await expect(
            dialog.getByText("Choose at least one room")
        ).toBeVisible();
        await expect(create).toBeDisabled();
        await dialog.getByLabel("Side Hall").click();
        await create.click();

        await expect(dialog).toBeHidden();
        const row = userRow(page, "Rory Runner");
        await expect(row).toContainText("Panel account");
        await expect(row).toContainText("Staff");
        await expect(row).toContainText("Stage leader · Side Hall");
    });

    test("refuses a username that is taken", async ({ page }) => {
        await page.goto("/users");
        await page.getByRole("button", { name: "Create user" }).click();
        const dialog = page.getByRole("dialog", { name: "Create user" });
        await dialog.getByLabel("Username").fill("e2e-staff");
        await dialog.getByLabel("Full name").fill("Duplicate Staff");
        await dialog.getByLabel("Password").fill("duplicate-pass-1");
        await pickRoles(page, ["Staff"]);
        await dialog.getByRole("button", { name: "Create" }).click();
        await expect(dialog.getByText("Username already taken!")).toBeVisible();
    });

    test("creates an account for a WCA user", async ({ page }) => {
        await page.goto("/users");
        const wcaRowsBefore = await usersTable(page)
            .getByRole("row")
            .filter({ hasText: "WCA" })
            .count();
        await page.getByRole("button", { name: "Create user" }).click();
        const dialog = page.getByRole("dialog", { name: "Create user" });
        await dialog.getByRole("tab", { name: "WCA Login" }).click();
        await dialog.getByRole("combobox").first().click();
        // Every WCA ID has "20" in it
        await page.getByPlaceholder("Search for a person...").fill("20");
        await page.getByRole("option").first().click();
        await pickRoles(page, ["Delegate"]);
        await dialog.getByRole("button", { name: "Create" }).click();
        await expect(dialog).toBeHidden();
        await expect(
            usersTable(page).getByRole("row").filter({ hasText: "WCA" })
        ).toHaveCount(wcaRowsBefore + 1);
    });

    test("edits a user's name and roles", async ({ page }) => {
        await createUserInDb({
            username: "e2e-edit-me",
            password: "edit-pass-1",
            fullName: "Eddie Editable",
            roles: ["STAFF"],
        });
        await page.goto("/users");
        await userRow(page, "Eddie Editable")
            .getByRole("button", { name: "Edit user" })
            .click();
        const dialog = page.getByRole("dialog", { name: "Edit user" });
        await expect(dialog.getByLabel("Username")).toHaveValue("e2e-edit-me");
        await dialog.getByLabel("Full name").fill("Eddie Edited");
        // The trigger shows the roles already chosen
        await pickRoles(page, ["Organizer"], /Staff/);
        await dialog.getByRole("button", { name: "Edit", exact: true }).click();
        await expect(dialog).toBeHidden();
        const row = userRow(page, "Eddie Edited");
        await expect(row).toContainText("Organizer");
        await expect(row).toContainText("Staff");
    });

    test("sets a new password for another user", async ({ page }) => {
        await createUserInDb({
            username: "e2e-forgot-password",
            password: "forgotten-pass-1",
            fullName: "Fran Forgetful",
            roles: ["STAFF"],
        });
        await page.goto("/users");
        await page
            .getByRole("button", { name: "More actions for Fran Forgetful" })
            .click();
        await page.getByRole("menuitem", { name: "Change password" }).click();
        const dialog = page.getByRole("dialog", { name: "Change password" });
        await dialog.getByLabel("Password").fill("brand-new-pass-1");
        await dialog.getByRole("button", { name: "Edit", exact: true }).click();
        await expectToast(page, "Password changed");
    });

    test("deletes a user", async ({ page }) => {
        await createUserInDb({
            username: "e2e-delete-me",
            password: "delete-pass-1",
            fullName: "Dale Deletable",
            roles: ["STAFF"],
        });
        await page.goto("/users");
        await page
            .getByRole("button", { name: "More actions for Dale Deletable" })
            .click();
        await page.getByRole("menuitem", { name: "Delete user" }).click();
        await confirm(page);
        await expectToast(page, "Successfully deleted user.");
        await expect(userRow(page, "Dale Deletable")).toHaveCount(0);
    });

    test("organizers cannot hand out delegate or admin roles", async ({
        browser,
    }) => {
        const context = await browser.newContext({
            storageState: storageStatePath("organizer"),
        });
        const page = await context.newPage();
        await page.goto("/users");
        await page.getByRole("button", { name: "Create user" }).click();
        await page
            .getByRole("dialog", { name: "Create user" })
            .getByRole("button", { name: /Select roles/ })
            .click();
        await expect(
            page.getByRole("option", { name: "Organizer", exact: true })
        ).toBeVisible();
        await expect(
            page.getByRole("option", { name: "Delegate", exact: true })
        ).toHaveCount(0);
        await expect(
            page.getByRole("option", { name: "Admin", exact: true })
        ).toHaveCount(0);
        await context.close();
    });
});
