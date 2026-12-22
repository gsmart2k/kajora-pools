import { Networks, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import { isExactCall } from "../../../shared/calls.mjs";
import { api } from "./api";
import type { Config } from "./types";
import type { Wallet } from "./wallet";

const read = (xdr: string) => TransactionBuilder.fromXdr(xdr, Networks.TESTNET) as Transaction;
const TAMPERED = "That transaction isn't what you asked for, so it wasn't signed.";

/** Prepares, checks, signs and sends one contract call. The network fee is paid for you. */
export async function callContract(
  wallet: Wallet,
  config: Config,
  method: string,
  args: Record<string, unknown>,
): Promise<string> {
  const tx = read((await api.prepare(wallet.address, method, args)).xdr);
  const wanted = { source: wallet.address, contractId: config.contractId, method, args };
  if (!isExactCall(tx, wanted)) throw new Error(TAMPERED);
  wallet.sign(tx);
  return (await api.sponsor(tx.toXdr())).hash;
}

/** The only thing a new user signs here is permission to hold the test dollar. */
export function isExactWelcome(tx: Transaction, address: string, dollarIssuer: string): boolean {
  const own = tx.operations.filter((operation) => (operation.source ?? tx.source) === address);
  const [only] = own;
  return (
    tx.source === address &&
    own.length === 1 &&
    only.type === "changeTrust" &&
    "code" in only.line &&
    only.line.code === "KUSD" &&
    only.line.issuer === dollarIssuer
  );
}

/** Creates the account on testnet and accepts the free test dollars. Safe to repeat. */
export async function setUpAccount(wallet: Wallet, config: Config): Promise<void> {
  const { xdr } = await api.welcome(wallet.address);
  if (!xdr) return;
  const tx = read(xdr);
  if (!isExactWelcome(tx, wallet.address, config.dollarIssuer)) throw new Error(TAMPERED);
  wallet.sign(tx);
  await api.sponsor(tx.toXdr());
}
