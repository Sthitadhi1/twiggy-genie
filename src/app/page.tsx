import { Genie } from "@/components/genie";
import { Welcome } from "@/components/welcome";
import { viewCart } from "@/lib/commerce";
import { getDb } from "@/lib/db";
import { latestChat } from "@/lib/genie/agent";
import { daypart } from "@/lib/genie/prompt";
import { currentUser } from "@/lib/http";
import { newId } from "@/lib/ids";

export const dynamic = "force-dynamic";

export default async function Page() {
  const db = await getDb();
  const user = await currentUser(db);
  if (!user) return <Welcome />;
  const chat = await latestChat(db, user);
  const { name, city, area, address, diet, allergens, budget } = user;
  return (
    <Genie
      profile={{ name, city, area, address, diet, allergens, budget }}
      chatId={chat?.id ?? newId("chat")}
      messages={chat?.messages ?? []}
      cart={await viewCart(db, user)}
      daypart={daypart()}
    />
  );
}
