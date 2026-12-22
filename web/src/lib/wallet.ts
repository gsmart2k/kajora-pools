// The user's account. Everything comes from one 32-byte root secret:
//
//   root secret -> Stellar account key
//               -> one pickup code per pool
//
// With a passkey, the root is produced by the passkey itself (the WebAuthn PRF
// extension) each time the user unlocks it. It is never stored or sent anywhere,
// and a synced passkey gives the same account on another device.

import { Keypair, type Transaction } from "@stellar/stellar-sdk";

const text = new TextEncoder();
const SALT = text.encode("kajora/root/v1");
const SESSION = "kajora.session";
const DEVICE_ROOT = "kajora.device-root";

export type WalletKind = "passkey" | "device";

export interface Wallet {
  kind: WalletKind;
  address: string;
  sign(tx: Transaction): void;
  /** The secret that pays the seller for this buyer's shares in one pool. */
  codeFor(contractId: string, poolId: number): Promise<string>;
}

export interface Session {
  kind: WalletKind;
  address: string;
}

export class PasskeyUnsupported extends Error {}

export async function derive(root: Uint8Array, purpose: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", root as BufferSource, "HKDF", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: text.encode(purpose) },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16));

export async function sha256Hex(hex: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", fromHex(hex))));
}

export async function walletFrom(root: Uint8Array, kind: WalletKind): Promise<Wallet> {
  const keypair = Keypair.fromRawEd25519Seed((await derive(root, "kajora/account/v1")) as never);
  return {
    kind,
    address: keypair.publicKey(),
    sign: (tx) => tx.sign(keypair),
    codeFor: async (contractId, poolId) =>
      toHex(await derive(root, `kajora/pickup-code/v1/${contractId}/${poolId}`)),
  };
}

// ---------------------------------------------------------------- passkeys

const challenge = () => crypto.getRandomValues(new Uint8Array(32));
const prf = { prf: { eval: { first: SALT } } } as AuthenticationExtensionsClientInputs;

function prfResult(credential: Credential | null): Uint8Array | null {
  const results = (credential as PublicKeyCredential | null)?.getClientExtensionResults() as
    | { prf?: { results?: { first?: ArrayBuffer } } }
    | undefined;
  const first = results?.prf?.results?.first;
  return first ? new Uint8Array(first) : null;
}

/** Unlocks an existing passkey. The browser shows its own chooser. */
export async function openPasskey(): Promise<Wallet> {
  if (!window.PublicKeyCredential) throw new PasskeyUnsupported();
  const credential = await navigator.credentials.get({
    publicKey: { challenge: challenge(), userVerification: "required", extensions: prf },
  });
  const root = prfResult(credential);
  if (!root) throw new PasskeyUnsupported();
  return walletFrom(root, "passkey");
}

export async function createPasskey(): Promise<Wallet> {
  if (!window.PublicKeyCredential) throw new PasskeyUnsupported();
  const label = `Kajora, ${new Date().toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}`;
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: challenge(),
      rp: { name: "Kajora Pools" },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: label, displayName: label },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      extensions: prf,
    },
  });
  // Some devices only produce the secret when the passkey is next used.
  const root = prfResult(credential);
  return root ? walletFrom(root, "passkey") : openPasskey();
}

// ----------------------------------------- fallback for unsupported devices

/** A throwaway account kept in this browser. Fine for testnet, not for real money. */
export async function openDeviceAccount(): Promise<Wallet> {
  let hex = localStorage.getItem(DEVICE_ROOT);
  if (!hex) {
    hex = toHex(crypto.getRandomValues(new Uint8Array(32)));
    localStorage.setItem(DEVICE_ROOT, hex);
  }
  return walletFrom(fromHex(hex), "device");
}

// ----------------------------------------------------------------- session

/** Remembers who is signed in, never the secret. */
export const session = {
  load(): Session | null {
    try {
      return JSON.parse(localStorage.getItem(SESSION) ?? "null");
    } catch {
      return null;
    }
  },
  save({ kind, address }: Session) {
    localStorage.setItem(SESSION, JSON.stringify({ kind, address }));
  },
  clear() {
    localStorage.removeItem(SESSION);
  },
};
