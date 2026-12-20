interface PreviewBannerProps {
    prNumber?: string;
    prUrl?: string;
    demo?: boolean;
}

const bannerClassName =
    "bg-amber-400 px-4 py-1.5 text-center text-sm font-medium text-amber-950";

// Shown only in builds made for a preview environment (a pull request's, or
// the demo of main), so nobody mistakes one for a real competition instance
const PreviewBanner = ({
    prNumber = import.meta.env.VITE_PREVIEW_PR_NUMBER,
    prUrl = import.meta.env.VITE_PREVIEW_PR_URL,
    demo = import.meta.env.VITE_PREVIEW_DEMO === "true",
}: PreviewBannerProps) => {
    if (demo) {
        return (
            <div role="status" className={bannerClassName}>
                This is the FKMTime demo. Data here is for testing only and is
                reset every time a change is merged.
            </div>
        );
    }

    if (!prNumber || !prUrl) return null;

    return (
        <div role="status" className={bannerClassName}>
            This is a preview of{" "}
            <a
                href={prUrl}
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2"
            >
                pull request #{prNumber}
            </a>
            . Data here is for testing only.
        </div>
    );
};

export default PreviewBanner;
