import nginxConfig from "../../../../nginx/default.conf?raw";
import indexHtml from "../../../index.html?raw";

const scripts = [
    ...new DOMParser()
        .parseFromString(indexHtml, "text/html")
        .querySelectorAll("script"),
];

describe("index.html under the Content-Security-Policy", () => {
    it("is served with a policy that allows only the panel's own scripts", () => {
        expect(nginxConfig).toContain("script-src 'self';");
    });

    it("has no inline scripts and none from other hosts", () => {
        expect(scripts.length).toBeGreaterThan(0);
        for (const script of scripts) {
            expect(script.textContent?.trim()).toBe("");
            expect(script.getAttribute("src")).toMatch(/^\/[^/]/);
        }
    });
});
