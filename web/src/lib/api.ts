import type { Config, Pool } from "./types";

async function request<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("You seem to be offline. Check your connection and try again.");
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error ?? "Something went wrong. Try again.");
  return answer as T;
}

export interface PoolsAnswer {
  now: number;
  stocking: boolean;
  pools: Pool[];
}

export const api = {
  config: () => request<Config>("/api/config"),
  pools: (fresh: boolean) => request<PoolsAnswer>(`/api/pools${fresh ? "?fresh" : ""}`),
  balance: (address: string) =>
    request<{ balance: string | null }>(`/api/balance?address=${address}`),
  welcome: (address: string) => request<{ xdr: string | null }>("/api/welcome", { address }),
  prepare: (address: string, method: string, args: unknown) =>
    request<{ xdr: string }>("/api/prepare", { address, method, args }),
  sponsor: (xdr: string) => request<{ hash: string }>("/api/sponsor", { xdr }),
  redeem: (poolId: number, buyer: string, code: string) =>
    request<{ hash: string }>("/api/redeem", { poolId, buyer, code }),
  demo: (poolId: number, action: "fill" | "ready" | "rule") =>
    request<{ ok: true }>("/api/demo", { poolId, action }),
};
