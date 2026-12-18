import { beforeEach, describe, expect, it, vi } from "vitest";

import { backendRequest } from "@/lib/request";

import {
    compressPoint,
    createTestPhone,
    signTap,
    tapMessage,
} from "../testPhone";

vi.mock("@/lib/request", () => ({ backendRequest: vi.fn() }));

const fromHex = (hex: string) =>
    new Uint8Array((hex.match(/../g) ?? []).map((byte) => parseInt(byte, 16)));

describe("testPhone", () => {
    beforeEach(() => {
        vi.mocked(backendRequest).mockResolvedValue(
            new Response(JSON.stringify({ cardId: "9300000000000000001" }))
        );
    });

    it("signs the message format with the station id big-endian", () => {
        const nonce = new Uint8Array(16).fill(7);
        const message = tapMessage(0x01020304, nonce);
        expect(new TextDecoder().decode(message.subarray(0, 14))).toBe(
            "FKMTime tap v1"
        );
        expect([...message.subarray(14, 18)]).toEqual([1, 2, 3, 4]);
        expect([...message.subarray(18)]).toEqual([...nonce]);
    });

    it("compresses a point by the parity of y", () => {
        const raw = new Uint8Array(65);
        raw[0] = 4;
        raw[1] = 0xaa;
        raw[64] = 3;
        const compressed = compressPoint(raw);
        expect(compressed).toHaveLength(33);
        expect(compressed[0]).toBe(3);
        expect(compressed[1]).toBe(0xaa);
    });

    it("links the phone to the person and signs taps the backend can check", async () => {
        const phone = await createTestPhone("person-1");
        expect(backendRequest).toHaveBeenCalledWith(
            "station-tester/phone",
            "POST",
            true,
            { personId: "person-1", publicKey: phone.publicKey }
        );
        expect(phone.publicKey).toMatch(/^0[23][0-9a-f]{64}$/);
        expect(phone.cardId).toBe("9300000000000000001");

        const proof = await signTap(phone, 123456);
        expect(proof.nonce).toMatch(/^[0-9a-f]{32}$/);
        expect(proof.signature).toMatch(/^[0-9a-f]{128}$/);

        const publicKey = await crypto.subtle.importKey(
            "raw",
            fromHex(phone.publicKey),
            { name: "ECDSA", namedCurve: "P-256" },
            false,
            ["verify"]
        );
        const verify = (espId: number) =>
            crypto.subtle.verify(
                { name: "ECDSA", hash: "SHA-256" },
                publicKey,
                fromHex(proof.signature),
                tapMessage(espId, fromHex(proof.nonce))
            );
        expect(await verify(123456)).toBe(true);
        expect(await verify(123457)).toBe(false);
    });

    it("fails when the backend refuses the key", async () => {
        vi.mocked(backendRequest).mockResolvedValue(
            new Response("{}", { status: 400 })
        );
        await expect(createTestPhone("person-1")).rejects.toThrow(
            "Couldn't link the phone (400)"
        );
    });
});
