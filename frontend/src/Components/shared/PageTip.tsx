import { Lightbulb } from "lucide-react";
import { MouseEvent, useRef } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/Components/ui/alert";
import { Button } from "@/Components/ui/button";
import { usePageTip } from "@/hooks/usePageTip";
import { closePageTip, turnOffPageTips, turnOnPageTips } from "@/lib/pageTips";

/** A click leaves focus where it was, e.g. in the field a card is scanned into */
const keepFocus = (event: MouseEvent) => event.preventDefault();

/** The welcome on Home, or the page's tip for a user who turned tips on */
const PageTip = () => {
    const { page, isWelcome, content } = usePageTip();
    const tipRef = useRef<HTMLDivElement>(null);
    if (!page || !content) return null;

    /** The buttons go away with the tip, so keyboard focus moves to the page */
    const releaseFocus = () => {
        if (tipRef.current?.contains(document.activeElement))
            document.querySelector("main")?.focus({ preventScroll: true });
    };

    const close = () => {
        releaseFocus();
        closePageTip(page);
    };
    const turnOff = () => {
        releaseFocus();
        turnOffPageTips();
    };
    // "Got it" takes the place of "Turn on tips", so the second click of a
    // double click would close the first tip unread
    const onPrimaryClick = (event: MouseEvent) => {
        if (event.detail > 1) return;
        if (isWelcome) turnOnPageTips();
        else close();
    };

    return (
        <Alert
            ref={tipRef}
            role="region"
            aria-label={isWelcome ? "Welcome" : "Page tip"}
        >
            <Lightbulb />
            <div aria-live="polite">
                <AlertTitle className="leading-snug">
                    {content.title}
                </AlertTitle>
                <AlertDescription className="max-w-prose">
                    <p>{content.text}</p>
                </AlertDescription>
            </div>
            <div
                className="mt-2.5 flex flex-wrap gap-2"
                onMouseDown={keepFocus}
            >
                <Button size="sm" onClick={onPrimaryClick}>
                    {isWelcome ? "Turn on tips" : "Got it"}
                </Button>
                <Button
                    size="sm"
                    variant="ghost"
                    onClick={isWelcome ? close : turnOff}
                >
                    {isWelcome ? "Skip" : "Turn off tips"}
                </Button>
            </div>
        </Alert>
    );
};

export default PageTip;
