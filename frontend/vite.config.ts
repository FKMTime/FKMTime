/// <reference types="vitest" />
import * as path from "node:path";

import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";
import checker from "vite-plugin-checker";
import { VitePWA } from "vite-plugin-pwa";
import svgrPlugin from "vite-plugin-svgr";

const manifestForPlugIn = {
    registerType: "prompt",
    workbox: {
        globPatterns: [],
    },
    includeAssets: ["favicon.ico", "apple-touch-icon.png"],
    manifest: {
        name: "FKMTime",
        short_name: "FKMTime",
        description: "FKMTime app",
        theme_color: "#0f1217",
        background_color: "#0f1217",
        display: "standalone",
        scope: "/",
        start_url: "/",
        orientation: "portrait",
        icons: [
            {
                src: "logo192.png",
                sizes: "192x192",
                type: "image/png",
            },
            {
                src: "logo512.png",
                sizes: "512x512",
                type: "image/png",
            },
        ],
    },
};

// These library tests need neither a browser nor the React test setup.
const nodeTests = [
    "src/lib/{attemptChains,deviceLogs,fkmTimeHistory,integratedLive,pageTips,queryClient}.test.ts",
    "src/lib/{scrambleSets,time,timeLimit}.test.ts",
    "src/lib/tests/{announcements,attemptOutcome,average,chime,commentary,commentaryRound}.test.ts",
    "src/lib/tests/{formSchemas,h2hPublic,liveForecast,liveRecords,liveSolving,loginErrorMessage}.test.ts",
    "src/lib/tests/{navigation,publicTv,queryCache,quickEntry,ranking,resultFormatters}.test.ts",
    "src/lib/tests/{roundOptions,scenes,stageLeadRooms,staleChunkReload,stationErrors,stationTester}.test.ts",
    "src/lib/tests/{stationTesterBulk,testPhone,tutorial,tvResults,utils}.test.ts",
];

export default defineConfig({
    plugins: [
        react(),
        // The checker's worker aborts the process when vitest exits
        !process.env.VITEST &&
            checker({
                overlay: { initialIsOpen: false },
                typescript: true,
                eslint: {
                    lintCommand: "eslint src",
                    useFlatConfig: true,
                },
            }),
        svgrPlugin(),
        //eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore
        VitePWA(manifestForPlugIn),
    ],
    resolve: {
        alias: {
            "@": path.resolve(import.meta.dirname, "./src"),
        },
    },
    server: {
        // The Docker dev stack sets this: on macOS, file events from the
        // bind-mounted source don't reach the container, so Vite has to poll.
        // Native `npm run dev` and CI keep the event-based watcher.
        watch: process.env.FKMTIME_WATCH_POLLING
            ? { usePolling: true, interval: 1000, binaryInterval: 3000 }
            : undefined,
    },
    build: {
        // flag-icons has hundreds of small SVGs: keep them as files the browser
        // loads per flag shown, instead of inlining them all into the CSS
        assetsInlineLimit: (file) =>
            file.includes("flag-icons") ? false : undefined,
    },
    test: {
        globals: true,
        projects: [
            {
                extends: true,
                test: { name: "node", environment: "node", include: nodeTests },
            },
            {
                extends: true,
                test: {
                    name: "dom",
                    environment: "jsdom",
                    setupFiles: "./src/setupTests.ts",
                    exclude: [...configDefaults.exclude, ...nodeTests],
                },
            },
        ],
        // Vitest empties CSS files; theme.test.ts reads the colours from this one
        css: { include: [/src\/index\.css/] },
    },
});
