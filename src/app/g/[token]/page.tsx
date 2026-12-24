import type { Metadata } from "next";
import { Group } from "@/components/group";

export const metadata: Metadata = { title: "Add your dish | Twiggy Genie", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <Group token={(await params).token} />;
}
