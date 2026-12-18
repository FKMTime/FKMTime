import { backendRequest } from "./request";

/** A phone the station tester plays: a P-256 key pair kept in this tab */
export interface TestPhone {
    privateKey: CryptoKey;
    /** Compressed public key, hex */
    publicKey: string;
    /** The id it taps with, as the backend linked it */
    cardId: string;
}

/** What a phone sends with a tap, hex-encoded, as a station passes it on */
export interface PhoneProof {
    publicKey: string;
    nonce: string;
    signature: string;
}

const TAP_MESSAGE_PREFIX = "FKMTime tap v1";

const toHex = (bytes: Uint8Array) =>
    Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/** crypto.subtle only exists on https and localhost, not on a LAN address */
export const canPlayPhones = () => !!globalThis.crypto?.subtle;

/** A raw uncompressed P-256 point (0x04, x, y) in compressed form */
export const compressPoint = (raw: Uint8Array) => {
    const compressed = new Uint8Array(33);
    compressed[0] = 0x02 + (raw[64] & 1);
    compressed.set(raw.subarray(1, 33), 1);
    return compressed;
};

/** The bytes a phone signs for a tap on this station */
export const tapMessage = (espId: number, nonce: Uint8Array) => {
    const prefix = new TextEncoder().encode(TAP_MESSAGE_PREFIX);
    const message = new Uint8Array(prefix.length + 4 + nonce.length);
    message.set(prefix);
    new DataView(message.buffer).setUint32(prefix.length, espId >>> 0);
    message.set(nonce, prefix.length + 4);
    return message;
};

/** Makes a new phone and links it to the person, as if they had signed in */
export const createTestPhone = async (personId: string): Promise<TestPhone> => {
    const keyPair = await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign", "verify"]
    );
    const raw = new Uint8Array(
        await crypto.subtle.exportKey("raw", keyPair.publicKey)
    );
    const publicKey = toHex(compressPoint(raw));
    const response = await backendRequest(
        "station-tester/phone",
        "POST",
        true,
        {
            personId,
            publicKey,
        }
    );
    if (!response.ok) {
        throw new Error(`Couldn't link the phone (${response.status})`);
    }
    const { cardId } = (await response.json()) as { cardId: string };
    return { privateKey: keyPair.privateKey, publicKey, cardId };
};

/** Signs a tap on this station with a fresh nonce, as the phone does */
export const signTap = async (
    phone: TestPhone,
    espId: number
): Promise<PhoneProof> => {
    const nonce = crypto.getRandomValues(new Uint8Array(16));
    // WebCrypto gives r and s as they are, 32 bytes each
    const signature = new Uint8Array(
        await crypto.subtle.sign(
            { name: "ECDSA", hash: "SHA-256" },
            phone.privateKey,
            tapMessage(espId, nonce)
        )
    );
    return {
        publicKey: phone.publicKey,
        nonce: toHex(nonce),
        signature: toHex(signature),
    };
};
