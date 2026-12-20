import { BACKEND_URL, FRONTEND_URL } from "../env";
import { expect, freshDatabase, test } from "../fixtures";
import { ROLE_USERS, signToken, userInfoFor } from "../helpers/users";

freshDatabase();

const api = BACKEND_URL + "/auth/team";
const button = "FKMTime team sign-in";

test("an unconfigured panel keeps both ordinary sign-ins", async ({ page }) => {
    const config = page.waitForResponse(api);
    await page.goto("/auth/login");
    expect(await (await config).json()).toEqual({ enabled: false });
    await expect(page.getByRole("button", { name: button })).toHaveCount(0);
    await expect(page.getByLabel("Username")).toBeEnabled();
    await expect(
        page.getByRole("button", { name: "Sign in with WCA" })
    ).toBeEnabled();
});

// The backend suite verifies signed responses. Here the browser crosses
// the redirect and must send the tab's one-time proof back only to the panel.
for (const outcome of ["success", "refused", "cancelled", "offline"]) {
    test(`team sign-in when ${outcome}`, async ({ page }) => {
        await page.route(api, (route) =>
            route.fulfill({ json: { enabled: true } })
        );
        const callback =
            outcome === "cancelled" ? "error=access_denied" : "code=issued";
        await page.route(api + "/start", (route) =>
            outcome === "offline"
                ? route.abort()
                : route.fulfill({
                      json: {
                          url:
                              FRONTEND_URL +
                              "/auth/team?state=started&" +
                              callback,
                          proof: "one-tab",
                      },
                  })
        );
        let exchanges = 0;
        await page.route(api + "/login", async (route) => {
            exchanges++;
            expect(route.request().postDataJSON()).toEqual({
                state: "started",
                code: "issued",
                proof: "one-tab",
            });
            if (outcome === "refused") {
                await route.fulfill({
                    status: 403,
                    json: { message: "Team membership required." },
                });
                return;
            }
            await route.fulfill({
                json: {
                    token: signToken(ROLE_USERS.admin),
                    userInfo: {
                        ...userInfoFor(ROLE_USERS.admin),
                        teamAccount: true,
                    },
                },
            });
        });
        await page.goto("/auth/login");
        await page.getByRole("button", { name: button }).click();
        if (outcome === "success") {
            await expect(
                page.getByRole("button", { name: "Account" })
            ).toBeVisible();
            await expect(page).toHaveURL(FRONTEND_URL + "/");
        } else {
            const message =
                outcome === "cancelled"
                    ? "cancelled"
                    : outcome === "refused"
                      ? "Team membership required"
                      : "Cannot reach FKMTime Auth";
            await expect(
                page.getByText(message, { exact: false })
            ).toBeVisible();
            await expect(page).toHaveURL(FRONTEND_URL + "/auth/login");
            await expect(page.getByLabel("Username")).toBeEnabled();
            expect(
                await page.evaluate(() => localStorage.getItem("fkmtime-token"))
            ).toBeNull();
        }
        expect(exchanges).toBe(
            outcome === "success" || outcome === "refused" ? 1 : 0
        );
        expect(
            await page.evaluate(() =>
                sessionStorage.getItem("fkmtime-team-proof")
            )
        ).toBeNull();
    });
}
