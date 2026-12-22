export type PositionState = "locked" | "disputed" | "paid" | "refunded" | "resolved";

export interface Member {
  buyer: string;
  shares: number;
  /** Token units, as a string so nothing is lost to rounding. */
  amount: string;
  codeHash: string;
  state: PositionState;
}

export interface Pool {
  id: number;
  title: string;
  creator: string;
  seller: string;
  arbiter: string;
  price: string;
  shares: number;
  sold: number;
  fundBy: number;
  readySecs: number;
  pickupSecs: number;
  rulingSecs: number;
  filledAt: number | null;
  readyAt: number | null;
  cancelled: boolean;
  members: Member[];
  demo: boolean;
}

export interface Config {
  contractId: string;
  explorer: string;
  dollarIssuer: string;
  demoSeller: string;
  demoArbiter: string;
  names: Record<string, string>;
}
