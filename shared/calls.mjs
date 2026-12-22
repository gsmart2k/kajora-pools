// The one place that knows how to turn plain JSON into contract arguments.
// The server uses it to prepare a transaction, and the browser uses it again to
// check that what it was asked to sign is exactly what the user chose.

import { Contract, contract } from "@stellar/stellar-sdk";
import entries from "./contract-spec.json" with { type: "json" };

export const spec = new contract.Spec(entries);

const id = (value) => {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) throw new Error("Bad number");
  return value;
};
const hex32 = (value) => {
  if (!/^[0-9a-f]{64}$/.test(value)) throw new Error("Bad code");
  return Uint8Array.from(value.match(/../g), (byte) => parseInt(byte, 16));
};
const forBuyer = (a) => ({ pool_id: id(a.pool_id), buyer: String(a.buyer) });

/** Every call a signed-in user can make. Anything else is refused. */
const USER_CALLS = {
  open: (a) => ({
    creator: String(a.creator),
    terms: {
      title: String(a.terms.title),
      seller: String(a.terms.seller),
      arbiter: String(a.terms.arbiter),
      price: BigInt(a.terms.price),
      shares: id(a.terms.shares),
      fund_by: BigInt(a.terms.fund_by),
      ready_secs: BigInt(a.terms.ready_secs),
      pickup_secs: BigInt(a.terms.pickup_secs),
      ruling_secs: BigInt(a.terms.ruling_secs),
    },
  }),
  join: (a) => ({ ...forBuyer(a), shares: id(a.shares), code_hash: hex32(a.code_hash) }),
  leave: forBuyer,
  dispute: forBuyer,
  refund: forBuyer,
  claim_no_show: forBuyer,
  mark_ready: (a) => ({ pool_id: id(a.pool_id) }),
  cancel: (a) => ({ pool_id: id(a.pool_id), caller: String(a.caller) }),
  resolve: (a) => ({ ...forBuyer(a), buyer_bps: id(a.buyer_bps) }),
};
export const isUserCall = (method) => Object.hasOwn(USER_CALLS, method);

const encoders = {
  ...USER_CALLS,
  redeem: (a) => ({ ...forBuyer(a), code: hex32(a.code) }),
  pool_count: () => ({}),
};

export const encodeArgs = (method, args) =>
  spec.funcArgsToScVals(method, encoders[method](args));

export const callOperation = (contractId, method, args) =>
  new Contract(contractId).call(method, ...encodeArgs(method, args));

const base64 = (value) => value.toXdr("base64");

/** Reads the single contract call in a transaction, or null if it is anything else. */
export function readCall(tx) {
  if (tx.operations?.length !== 1) return null;
  const [operation] = tx.operations;
  if (operation.type !== "invokeHostFunction") return null;
  if (operation.source && operation.source !== tx.source) return null;
  if (operation.func.type !== "hostFunctionTypeInvokeContract") return null;
  const { contractAddress, functionName, args } = operation.func.invokeContract;
  return {
    contract: contractAddress.toString(),
    contractXdr: base64(contractAddress),
    method: new TextDecoder().decode(functionName.bytes),
    args: args.map(base64),
    // The user's own signature must be the only authority the call relies on.
    selfSigned: operation.auth.every(
      (entry) => entry.credentials.type === "sorobanCredentialsSourceAccount",
    ),
  };
}

/** True when the transaction is this exact call, from this account, and nothing more. */
export function isExactCall(tx, { source, contractId, method, args }) {
  const call = readCall(tx);
  if (!call || tx.source !== source || !call.selfSigned || call.method !== method) return false;
  const wanted = readCall({ source, operations: [decoded(contractId, method, args)] });
  return (
    call.contractXdr === wanted.contractXdr &&
    call.args.length === wanted.args.length &&
    call.args.every((arg, i) => arg === wanted.args[i])
  );
}

const decoded = (contractId, method, args) => ({
  type: "invokeHostFunction",
  auth: [],
  func: callOperation(contractId, method, args).body.value.hostFunction,
});
