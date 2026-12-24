import { clearQueryCache } from "./queryCache";
import { backendRequest } from "./request";
import { logoutScramblingDevice } from "./scramblingDevicesAuth";

const TOKEN_NAME = "fkmtime-token";
const USER_INFO_NAME = "fkmtime-userInfo";

const saveSession = (data: { token: string; userInfo: unknown }) => {
    logoutScramblingDevice();
    localStorage.setItem(TOKEN_NAME, data.token);
    localStorage.setItem(USER_INFO_NAME, JSON.stringify(data.userInfo));
};

const TEAM_PROOF = "fkmtime-team-proof";

export const teamSignInEnabled = async () => {
    const response = await backendRequest("auth/team", "GET", false);
    return response.ok && (await response.json()).enabled === true;
};

export const startTeamSignIn = async () => {
    const response = await backendRequest("auth/team/start", "POST", false);
    const data = await response.json();
    if (!response.ok) return loginErrorMessage(response.status, data.message);
    sessionStorage.setItem(TEAM_PROOF, data.proof);
    window.location.assign(data.url);
};

export const finishTeamSignIn = async (params: URLSearchParams) => {
    const proof = sessionStorage.getItem(TEAM_PROOF);
    sessionStorage.removeItem(TEAM_PROOF);
    const code = params.get("code");
    const state = params.get("state");
    if (params.has("error")) return "Team sign-in was cancelled.";
    if (!proof || !code || !state)
        return "Start team sign-in again from this tab.";
    const response = await backendRequest("auth/team/login", "POST", false, {
        code,
        state,
        proof,
    });
    const data = await response.json();
    if (!response.ok) return loginErrorMessage(response.status, data.message);
    saveSession(data);
};

export const login = async (
    username: string,
    password: string
): Promise<{ status: number; message?: string }> => {
    const response = await backendRequest("auth/login", "POST", false, {
        username: username.trim(),
        password: password,
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 200) {
        saveSession(data);
    }
    return { status: response.status, message: data.message };
};

/** What to tell someone whose sign-in failed, from the backend's answer */
export const loginErrorMessage = (status: number, errorMessage?: string) => {
    if (status === 401) return "Wrong username or password";
    if (status === 429)
        return "Too many sign-in attempts. Wait a minute and try again.";
    return errorMessage || "Something went wrong";
};

export const loginWithWca = async (code: string, redirectUri: string) => {
    const response = await backendRequest("auth/wca/login", "POST", false, {
        code: code,
        redirectUri: redirectUri,
    });
    const data = await response.json();
    if (response.status === 200) {
        saveSession(data);
    }
    return {
        status: response.status,
        data: data,
    };
};

export const updateUserInfo = async () => {
    const me = await backendRequest("auth/me", "GET", true);
    const userInfo = await me.json();
    localStorage.setItem(USER_INFO_NAME, JSON.stringify(userInfo));
};

/** Replaces the stored token, e.g. with the fresh one after a password change */
export const setToken = (token: string) => {
    localStorage.setItem(TOKEN_NAME, token);
};

export const getToken = () => {
    return localStorage.getItem(TOKEN_NAME);
};

/**
 * Signs this browser out at once and tells the server to end the session.
 * Without a connection the server isn't told; the token then expires there
 * within hours.
 */
export const logout = () => {
    if (getToken()) {
        // Sent before the token is cleared; survives leaving the page
        backendRequest("auth/logout", "POST", true, undefined, {
            keepalive: true,
        }).catch(() => undefined);
    }
    clearQueryCache();
    localStorage.removeItem(TOKEN_NAME);
    localStorage.removeItem(USER_INFO_NAME);
};

/**
 * What the server says about a stored sign-in. "unknown" means it didn't say:
 * the network failed, or the server had an error or was busy.
 */
export type SessionStatus = "active" | "ended" | "unknown";

/** Only a 401 ends a session, so a flaky network doesn't sign anyone out */
export const getSessionStatus = async (): Promise<SessionStatus> => {
    if (!getToken()) return "ended";
    try {
        const { status } = await backendRequest("auth/me", "GET", true);
        if (status === 401) return "ended";
        return status === 200 ? "active" : "unknown";
    } catch {
        return "unknown";
    }
};

export const getUserInfo = () => {
    const userInfo = localStorage.getItem(USER_INFO_NAME);
    if (userInfo === null) {
        return null;
    }
    return JSON.parse(userInfo);
};
