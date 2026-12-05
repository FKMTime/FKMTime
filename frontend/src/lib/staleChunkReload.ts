// A deploy replaces the hashed chunks in /assets, so a tab still running the
// previous build fails the first time it lazy-loads a page it hasn't opened
// yet. Reloading fetches the new index.html and its chunks. A second failure
// soon after the reload means the chunk is really missing: let the error
// reach the error page instead of reloading in a loop.

const STORAGE_KEY = "staleChunkReloadAt";
const RETRY_WINDOW_MS = 10_000;

interface ReloadDeps {
    storage: Pick<Storage, "getItem" | "setItem">;
    reload: () => void;
    now: () => number;
}

export const reloadForStaleChunk = ({
    storage,
    reload,
    now,
}: ReloadDeps): boolean => {
    const lastReloadAt = Number(storage.getItem(STORAGE_KEY));
    if (lastReloadAt && now() - lastReloadAt < RETRY_WINDOW_MS) {
        return false;
    }
    storage.setItem(STORAGE_KEY, String(now()));
    reload();
    return true;
};

export const installStaleChunkReload = () => {
    window.addEventListener("vite:preloadError", (event) => {
        const reloading = reloadForStaleChunk({
            storage: window.sessionStorage,
            reload: () => window.location.reload(),
            now: Date.now,
        });
        // Keeps the import from rejecting while the page reloads
        if (reloading) event.preventDefault();
    });
};
