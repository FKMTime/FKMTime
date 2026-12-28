import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useInfiniteScroll } from "./useInfiniteScroll";

type Callback = (entries: { isIntersecting: boolean }[]) => void;
const observers = new Map<Callback, Element>();
class FakeIntersectionObserver {
    constructor(private callback: Callback) {}
    observe(element: Element) {
        observers.set(this.callback, element);
    }
    disconnect() {
        observers.delete(this.callback);
    }
}

const intersect = (element: Element | null, isIntersecting: boolean) => {
    const watching = [...observers].filter(([, target]) => target === element);
    expect(watching).toHaveLength(1);
    watching[0][0]([{ isIntersecting }]);
};

const List = (props: {
    onLoadMore: () => void;
    hasMore: boolean;
    itemCount: number;
}) => {
    const ref = useInfiniteScroll<HTMLDivElement>(props);
    return <div ref={ref} />;
};

beforeEach(() => {
    observers.clear();
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
});
afterEach(() => vi.unstubAllGlobals());

describe("useInfiniteScroll", () => {
    it("loads more once when the end of the list comes into view", () => {
        const onLoadMore = vi.fn();
        const { container } = render(
            <List onLoadMore={onLoadMore} hasMore itemCount={25} />
        );

        intersect(container.firstElementChild, false);
        expect(onLoadMore).not.toHaveBeenCalled();
        intersect(container.firstElementChild, true);
        expect(onLoadMore).toHaveBeenCalledTimes(1);
        // It stops watching until the next rows arrive
        expect(observers.size).toBe(0);
    });

    it("watches again after more rows arrive, for an end still on screen", () => {
        const onLoadMore = vi.fn();
        const { container, rerender } = render(
            <List onLoadMore={onLoadMore} hasMore itemCount={25} />
        );
        intersect(container.firstElementChild, true);

        rerender(<List onLoadMore={onLoadMore} hasMore itemCount={50} />);
        intersect(container.firstElementChild, true);
        expect(onLoadMore).toHaveBeenCalledTimes(2);
    });

    it("doesn't watch while there is nothing more to load", () => {
        render(<List onLoadMore={vi.fn()} hasMore={false} itemCount={25} />);
        expect(observers.size).toBe(0);
    });
});
