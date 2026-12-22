// Reading pools. Mirrors the contract's `phase` so a countdown can move without
// asking the network. The contract always has the final word when money moves.

export const PHASE = {
  open: "open",
  failed: "failed",
  filled: "filled",
  defaulted: "defaulted",
  ready: "ready",
  closing: "closing",
  cancelled: "cancelled",
};
export const POSITION_STATES = ["locked", "disputed", "paid", "refunded", "resolved"];

/** Deadlines are inclusive, as in the contract. All times are Unix seconds. */
export function phaseOf(pool, now) {
  if (pool.cancelled) return PHASE.cancelled;
  if (pool.filledAt === null) return now <= pool.fundBy ? PHASE.open : PHASE.failed;
  if (pool.readyAt === null) {
    return now <= pool.filledAt + pool.readySecs ? PHASE.filled : PHASE.defaulted;
  }
  return now <= pool.readyAt + pool.pickupSecs ? PHASE.ready : PHASE.closing;
}

/** When the current phase runs out, or null if nothing is ticking. */
export function deadlineOf(pool, now) {
  switch (phaseOf(pool, now)) {
    case PHASE.open:
      return pool.fundBy;
    case PHASE.filled:
      return pool.filledAt + pool.readySecs;
    case PHASE.ready:
      return pool.readyAt + pool.pickupSecs;
    default:
      return null;
  }
}

export const rulingExpired = (pool, now) =>
  pool.readyAt !== null && now > pool.readyAt + pool.pickupSecs + pool.rulingSecs;

const REFUNDING = new Set([PHASE.failed, PHASE.cancelled, PHASE.defaulted]);

/** Whether a buyer can take this position's money back right now. */
export function canRefund(pool, position, now) {
  if (position.state !== "locked" && position.state !== "disputed") return false;
  if (REFUNDING.has(phaseOf(pool, now))) return true;
  return position.state === "disputed" && rulingExpired(pool, now);
}

const seconds = (value) => (value === undefined || value === null ? null : Number(value));

/** Turns decoded contract data into the JSON the app uses. Amounts stay strings. */
export function toPool(id, raw, members) {
  const { terms } = raw;
  return {
    id,
    title: String(terms.title),
    creator: raw.creator,
    seller: terms.seller,
    arbiter: terms.arbiter,
    price: String(terms.price),
    shares: Number(terms.shares),
    sold: Number(raw.sold),
    fundBy: Number(terms.fund_by),
    readySecs: Number(terms.ready_secs),
    pickupSecs: Number(terms.pickup_secs),
    rulingSecs: Number(terms.ruling_secs),
    filledAt: seconds(raw.filled_at),
    readyAt: seconds(raw.ready_at),
    cancelled: raw.cancelled,
    members,
  };
}

export const toMember = (buyer, raw) => ({
  buyer,
  shares: Number(raw.shares),
  amount: String(raw.amount),
  codeHash: Array.from(raw.code_hash, (byte) => byte.toString(16).padStart(2, "0")).join(""),
  state: POSITION_STATES[Number(raw.state)],
});
