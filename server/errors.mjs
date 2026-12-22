/** An error whose message is safe and useful to show to the person using the app. */
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Numbers match the contract's `Error` enum.
const CONTRACT_ERRORS = {
  1: "That pool doesn't exist.",
  2: "You're not in this pool.",
  3: "This pool has moved on, so that's no longer possible. Refresh to see where it is.",
  4: "Give it a name of up to 80 characters.",
  5: "There aren't that many shares left.",
  6: "That price won't work.",
  7: "Each deadline must be between a minute and 30 days.",
  8: "That split won't work.",
  9: "The seller, the arbiter and the buyers must all be different people.",
  10: "You're already in this pool.",
  11: "This share has already been settled.",
  12: "That code isn't right for this buyer.",
  13: "This share is frozen until the arbiter decides.",
  14: "There's no dispute to settle here.",
  15: "Only the seller, or the person who opened the pool, can do that.",
  16: "That number is too big.",
};

/** Explains a failed simulation in plain words. */
export function explainSimulation(error) {
  const text = String(error);
  // The token contract numbers its errors too: 10 is a low balance, 13 no trustline.
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(text)?.[1]);
  if (code === 10 && /balance|spend|transfer/i.test(text)) {
    return new UserError("You don't have enough test dollars for that.");
  }
  if (code === 13 && /trustline/i.test(text)) {
    return new UserError("The person being paid isn't set up for test dollars yet.");
  }
  return new UserError(CONTRACT_ERRORS[code] ?? "The network turned that down. Please try again.");
}
