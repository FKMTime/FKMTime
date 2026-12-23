/**
 * The library that draws puzzles is big and only the scrambling device shows
 * scrambles, so it is loaded there. The device calls this when it opens, so
 * that the first scramble's image doesn't wait for the network.
 */
export const loadScrambleImages = async () => {
    const [{ TwistyPlayer }, { eventInfo }, { Alg }] = await Promise.all([
        import("cubing/twisty"),
        import("cubing/puzzles"),
        import("cubing/alg"),
    ]);
    return { TwistyPlayer, eventInfo, Alg };
};

/** The scrambled puzzle as an element, or null when it can't be drawn */
export const drawScramble = async (scramble: string, eventId: string) => {
    // Multi-Blind keeps one scramble per line, one for each cube
    if (eventId === "333mbf" && scramble.trim().includes("\n")) return null;
    const { TwistyPlayer, eventInfo, Alg } = await loadScrambleImages();
    // Mirror Blocks is a 3x3x3 Cube with other shapes
    const puzzle = eventInfo(eventId === "mirror" ? "333" : eventId)?.puzzleID;
    if (!puzzle) return null;
    const player = new TwistyPlayer({
        puzzle,
        // Throws on a scramble it can't read
        experimentalSetupAlg: Alg.fromString(scramble),
        visualization: "2D",
        hintFacelets: "none",
        background: "none",
        controlPanel: "none",
    });
    player.setAttribute("role", "img");
    player.setAttribute("aria-label", "Scrambled puzzle");
    player.style.width = "100%";
    player.style.height = "100%";
    return player;
};
