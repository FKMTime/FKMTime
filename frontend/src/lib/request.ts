import { getToken } from "./auth";
import { Query, QueryError, queryFamily } from "./queryCache";
import { getScramblingDeviceToken } from "./scramblingDevicesAuth";

// this will be changed inside docker env
const dockerBackendOrigin = "{{BACKEND_ORIGIN}}";
const dockerWebsocketUrl = "{{WEBSOCKET_URL}}";
const dockerWcaOrigin = "{{WCA_ORIGIN}}";
const dockerWcaClientId = "{{WCA_CLIENT_ID}}";

export const WCA_ORIGIN = import.meta.env.VITE_DOCKERBUILD
    ? dockerWcaOrigin || "https://www.worldcubeassociation.org"
    : import.meta.env.PROD
      ? "https://www.worldcubeassociation.org"
      : import.meta.env.VITE_WCA_ORIGIN ||
        "https://staging.worldcubeassociation.org";

export const WCA_CLIENT_ID = import.meta.env.VITE_DOCKERBUILD
    ? dockerWcaClientId || "example-application-id"
    : import.meta.env.PROD
      ? import.meta.env.VITE_WCA_CLIENT_ID ||
        "ZODPEQQjPyCnAO-GAXtaHjN7iQyosQfSzPMZG6RcVJ0"
      : "example-application-id";

export const BACKEND_ORIGIN = import.meta.env.VITE_DOCKERBUILD
    ? dockerBackendOrigin || "/api"
    : import.meta.env.PROD
      ? "/api"
      : import.meta.env.VITE_BACKEND_ORIGIN || "http://localhost:5000";

export const WEBSOCKET_PATH = import.meta.env.PROD ? "/api/socket.io/" : "";

export const WEBSOCKET_URL = import.meta.env.VITE_DOCKERBUILD
    ? dockerWebsocketUrl
        ? `${dockerWebsocketUrl}/`
        : "/"
    : import.meta.env.PROD
      ? "/"
      : `${import.meta.env.VITE_BACKEND_ORIGIN || "http://localhost:5000"}/`;

/** Whether the path has a "." or ".." segment */
const hasDotSegment = (path: string) =>
    path
        .replace(/\p{Cc}/gu, "")
        .trim()
        .split(/[?#]/)[0]
        .split(/[/\\]|%2f|%5c/i)
        .some((segment) => /^(\.|%2e){1,2}$/i.test(segment));

/** Sends a request to the backend; refuses paths with "." or ".." segments */
const fetchFromBackend = (
    path: string,
    init: RequestInit
): Promise<Response> =>
    hasDotSegment(path)
        ? // Such an id belongs to nothing, so pages treat it as not found
          Promise.reject(new QueryError(404))
        : fetch(`${BACKEND_ORIGIN}/${path}`, init);

export const backendRequest = (
    path: string,
    method: string,
    useAuth: boolean,
    body?: unknown,
    options?: Pick<RequestInit, "keepalive">
) => {
    const token = getToken();
    const headers = new Headers();
    headers.append("Content-Type", "application/json");
    if (token && useAuth) {
        headers.append("Authorization", `Bearer ${token}`);
    }
    return fetchFromBackend(path, {
        ...options,
        method: method,
        headers: headers,
        redirect: "follow",
        body: JSON.stringify(body),
    });
};

/** A cached GET of a backend path, keyed by the path */
export const backendQuery = <T>(
    path: string,
    { useAuth = true }: { useAuth?: boolean } = {}
): Query<T> => ({
    key: path,
    fetch: async () => {
        const response = await backendRequest(path, "GET", useAuth);
        if (!response.ok) throw new QueryError(response.status);
        return await response.json();
    },
});

/** A cached GET of a searchable list, one query per search term */
export const backendSearchQuery = <T>(path: string) =>
    queryFamily((search) =>
        backendQuery<T>(
            search ? `${path}?search=${encodeURIComponent(search)}` : path
        )
    );

export const scramblingDeviceBackendRequest = (
    path: string,
    method: string,
    body?: unknown
) => {
    const token = getScramblingDeviceToken();
    const headers = new Headers();
    headers.append("Content-Type", "application/json");
    headers.append("Authorization", `Token ${token}`);
    return fetchFromBackend(path, {
        method: method,
        headers: headers,
        redirect: "follow",
        body: JSON.stringify(body),
    });
};

export const wcaApiRequest = (path: string, token?: string) => {
    const headers = new Headers();
    headers.append("Content-Type", "application/json");
    if (token) {
        headers.append("Authorization", `Bearer ${token}`);
    }
    return fetch(`${WCA_ORIGIN}/api/v0/${path}`, {
        method: "GET",
        headers: headers,
        redirect: "follow",
    });
};
