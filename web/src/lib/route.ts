import { useSyncExternalStore } from "react";

export type Route =
  | { screen: "market" }
  | { screen: "open" }
  | { screen: "pool"; id: number }
  | { screen: "ticket"; id: number }
  | { screen: "redeem"; id: number; buyer: string; code: string };

/** Everything after # stays in the browser, so a pickup code never reaches a server log. */
export function parseRoute(hash: string): Route {
  const [screen, id, buyer, code] = hash.replace(/^#\/?/, "").split("/");
  const pool = /^\d+$/.test(id ?? "") ? Number(id) : null;
  if (screen === "open") return { screen };
  if (pool !== null) {
    if (screen === "pool" || screen === "ticket") return { screen, id: pool };
    if (screen === "redeem" && buyer && /^[0-9a-f]{64}$/.test(code ?? "")) {
      return { screen, id: pool, buyer, code };
    }
  }
  return { screen: "market" };
}

export const redeemLink = (id: number, buyer: string, code: string) =>
  `${location.origin}/#/redeem/${id}/${buyer}/${code}`;

const subscribe = (changed: () => void) => {
  addEventListener("hashchange", changed);
  return () => removeEventListener("hashchange", changed);
};
export const useRoute = () => parseRoute(useSyncExternalStore(subscribe, () => location.hash));
export const go = (path: string) => {
  location.hash = path;
};
