/// <reference types="vite/client" />
/// <reference types="vite-plugin-svgr/client" />

interface ImportMetaEnv {
    readonly VITE_PREVIEW_PR_NUMBER?: string;
    readonly VITE_PREVIEW_PR_URL?: string;
    /** "true" in the demo's build: a preview of main, reset on every merge */
    readonly VITE_PREVIEW_DEMO?: string;
    /** "true" puts the station tester in a production build (PR previews) */
    readonly VITE_STATION_TESTER?: string;
}

// The package's main export is a CSS file without a .css name, so vite/client's
// "*.css" declaration doesn't match it and TypeScript 6 rejects the import.
declare module "@cubing/icons";
