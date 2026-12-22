import { useEffect } from "react";
import { useApp } from "./lib/app-state";
import { useRoute } from "./lib/route";
import { Market } from "./screens/Market";
import { OpenPool } from "./screens/OpenPool";
import { PoolScreen } from "./screens/PoolScreen";
import { Plain, Redeem } from "./screens/Redeem";
import { Ticket } from "./screens/Ticket";
import { Notice, SignIn } from "./ui/parts";

export function App() {
  const route = useRoute();
  const key = "id" in route ? `${route.screen}/${route.id}` : route.screen;
  useEffect(() => {
    scrollTo(0, 0);
  }, [key]);
  return (
    <>
      <Screen key={key} />
      <Notice />
      <SignIn />
    </>
  );
}

function Screen() {
  const route = useRoute();
  const { pools, me } = useApp();
  if (route.screen === "market") return <Market />;
  if (route.screen === "open") return <OpenPool />;
  if (pools === null) return <Plain title="One moment" />;
  const pool = pools.find((each) => each.id === route.id);
  if (!pool) return <Plain title="We can't find that pool" text="It may have finished a while ago." />;
  if (route.screen === "redeem") return <Redeem pool={pool} buyer={route.buyer} code={route.code} />;
  if (route.screen === "ticket") {
    const member = pool.members.find((each) => each.buyer === me?.address);
    if (member) return <Ticket pool={pool} member={member} />;
  }
  return <PoolScreen pool={pool} />;
}
