import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useInfiniteScroll } from "./useInfiniteScroll";

type Callback = (entries: { isIntersecting: boolean }[]) => void;
let observers: { callback: Callback; disconnected: boolean }[] = [];

class FakeIntersectionObserver {
    record: { callback: Callback; disconnected: boolean };
    constructor(callback: Callback) {
        this.record = { callback, disconnected: false };
        observers.push(this.record);
    }
    observe() {}
    disconnect() {
        this.record.disconnected = true;
    }
}

const List = (props: {
    onLoadMore: () => void;
    hasMore: boolean;
    itemCount: number;
}) => {
    const ref = useInfiniteScroll<HTMLDivElement>(props);
    return <div ref={ref} />;
};

const live = () => observers.filter((observer) => !observer.disconnected);

beforeEach(() => {
    observers = [];
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
});
afterEach(() => vi.unstubAllGlobals());

describe("useInfiniteScroll", () => {
    it("loads more once when the end of the list comes into view", () => {
        const onLoadMore = vi.fn();
        render(<List onLoadMore={onLoadMore} hasMore itemCount={25} />);

        live()[0].callback([{ isIntersecting: false }]);
        expect(onLoadMore).not.toHaveBeenCalled();
        live()[0].callback([{ isIntersecting: true }]);
        expect(onLoadMore).toHaveBeenCalledTimes(1);
        // It stops watching until the next rows arrive
        expect(live()).toHaveLength(0);
    });

    it("watches again after more rows arrive, for an end still on screen", () => {
        const onLoadMore = vi.fn();
        const { rerender } = render(
            <List onLoadMore={onLoadMore} hasMore itemCount={25} />
        );
        live()[0].callback([{ isIntersecting: true }]);

        rerender(<List onLoadMore={onLoadMore} hasMore itemCount={50} />);
        live()[0].callback([{ isIntersecting: true }]);
        expect(onLoadMore).toHaveBeenCalledTimes(2);
    });

    it("doesn't watch while there is nothing more to load", () => {
        render(<List onLoadMore={vi.fn()} hasMore={false} itemCount={25} />);
        expect(live()).toHaveLength(0);
    });
});
