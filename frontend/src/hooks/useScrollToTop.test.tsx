import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useScrollToTop } from "./useScrollToTop";

const Shell = () => {
    useScrollToTop();
    return <Outlet />;
};

const renderShell = async () => {
    const router = createMemoryRouter(
        [
            {
                path: "/",
                element: <Shell />,
                children: [
                    { path: "persons", element: <p>Persons</p> },
                    { path: "results/round/:id", element: <p>Round</p> },
                    {
                        path: "incidents",
                        element: <Outlet />,
                        children: [
                            { index: true, element: <p>Incidents</p> },
                            { path: ":id", element: <p>Incident</p> },
                        ],
                    },
                ],
            },
        ],
        { initialEntries: ["/persons"] }
    );
    render(<RouterProvider router={router} />);
    await screen.findByText("Persons");
    return (to: string | number) =>
        act(() => router.navigate(to as string) as Promise<void>);
};

const scrollTo = vi.fn();
beforeEach(() => vi.stubGlobal("scrollTo", scrollTo));
afterEach(() => {
    vi.unstubAllGlobals();
    scrollTo.mockClear();
});

it("opens a new page at the top", async () => {
    const go = await renderShell();
    expect(scrollTo).not.toHaveBeenCalled();
    await go("/incidents");
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
});

it("leaves going back to the browser", async () => {
    const go = await renderShell();
    await go("/incidents");
    scrollTo.mockClear();
    await go(-1);
    screen.getByText("Persons");
    expect(scrollTo).not.toHaveBeenCalled();
});

it("keeps the scroll within a page", async () => {
    const go = await renderShell();
    await go("/results/round/333-r1");
    await go("/incidents");
    scrollTo.mockClear();
    await go("/incidents/i1");
    expect(scrollTo).not.toHaveBeenCalled();
    await go("/results/round/333-r1");
    scrollTo.mockClear();
    await go("/results/round/333-r2");
    await go("/results/round/333-r2?result=r1");
    expect(scrollTo).not.toHaveBeenCalled();
});
