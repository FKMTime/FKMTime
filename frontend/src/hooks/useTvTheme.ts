import { useLayoutEffect } from "react";

/**
 * A TV opens in its own theme, whatever the panel's stored theme on this
 * browser: nobody can reach a toggle on a projector (SPEC-017). The panel's
 * own theme comes back on leaving.
 */
export const useTvTheme = (theme: "light" | "dark") => {
    useLayoutEffect(() => {
        const root = document.documentElement;
        const before = ["light", "dark"].filter((name) =>
            root.classList.contains(name)
        );
        root.classList.remove("light", "dark");
        root.classList.add(theme);
        return () => {
            root.classList.remove("light", "dark");
            root.classList.add(...before);
        };
    }, [theme]);
};
