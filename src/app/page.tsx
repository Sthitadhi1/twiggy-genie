import { Genie } from "@/components/genie";
import { Welcome } from "@/components/welcome";
import { suggestDishes, viewCart } from "@/lib/commerce";
import { getDb } from "@/lib/db";
import { latestChat } from "@/lib/genie/agent";
import { daypart } from "@/lib/genie/prompt";
import { currentUser } from "@/lib/http";
import { newId } from "@/lib/ids";
import { showcase } from "@/lib/showcase";

export const dynamic = "force-dynamic";

export default async function Page() {
  const db = await getDb();
  const user = await currentUser(db);
  if (!user) return <Welcome menu={showcase} />;
  const chat = await latestChat(db, user);
  const now = daypart();
  const { name, city, area, address, diet, allergens, budget } = user;
  return (
    <Genie
      profile={{ name, city, area, address, diet, allergens, budget }}
      chatId={chat?.id ?? newId("chat")}
      messages={chat?.messages ?? []}
      cart={await viewCart(db, user)}
      menu={showcase}
      daypart={now}
      suggestions={await suggestDishes(db, user, now)}
    />
  );
}
