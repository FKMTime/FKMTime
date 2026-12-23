import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { login, loginWithWca } from "@/lib/auth";
import { createOAuthState } from "@/lib/oauthState";
import { renderWithQueryClient } from "@/test/queryClient";

import Login from "./Login";

vi.mock("@/lib/auth", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    isUserLoggedIn: vi.fn(() => Promise.resolve(false)),
    teamSignInEnabled: vi.fn(() => Promise.resolve(false)),
    login: vi.fn(),
    loginWithWca: vi.fn(),
}));
vi.mock("@/lib/competition", () => ({
    loginInfoQuery: { key: "login-info", fetch: () => Promise.resolve({}) },
}));

const renderLogin = () =>
    renderWithQueryClient(
        <MemoryRouter>
            <Login />
        </MemoryRouter>
    );

const usernameIsInvalid = () =>
    screen.getByLabelText("Username").getAttribute("aria-invalid");

describe("Login", () => {
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => {
        window.history.replaceState(null, "", "/");
        sessionStorage.clear();
    });

    const signIn = async () => {
        renderLogin();
        await userEvent.type(screen.getByLabelText("Username"), "helper");
        await userEvent.type(screen.getByLabelText("Password"), "secret");
        await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    };

    it("marks the fields when the username or password is wrong", async () => {
        vi.mocked(login).mockResolvedValue({ status: 401 });
        await signIn();
        await screen.findByText("Wrong username or password");
        expect(usernameIsInvalid()).toBe("true");
    });

    it("leaves the fields alone when the server can't be reached", async () => {
        vi.mocked(login).mockRejectedValue(new Error("offline"));
        await signIn();
        await screen.findByText(/Cannot reach the server/);
        expect(usernameIsInvalid()).toBe("false");
    });

    it("clears a failed WCA sign-in from the address", async () => {
        const state = createOAuthState("login");
        const address = `${window.location.origin}/auth/login?code=used`;
        window.history.replaceState(null, "", `${address}&state=${state}`);
        vi.mocked(loginWithWca).mockResolvedValue({
            status: 403,
            data: { message: "You are not allowed to manage this competition" },
        });
        renderLogin();

        await screen.findByText(/not allowed to manage/);
        expect(loginWithWca).toHaveBeenCalledExactlyOnceWith("used", address);
        await waitFor(() => expect(window.location.search).toBe(""));
        expect(usernameIsInvalid()).toBe("false");
    });
});
