import type { Metadata, Viewport } from "next";
import { Baloo_2, Modak } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";
import "./group.css";

const display = Modak({ subsets: ["latin"], weight: "400", variable: "--font-display" });
const body = Baloo_2({ subsets: ["latin"], weight: ["500", "600", "700", "800"], variable: "--font-body" });

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food by asking for it, in Twiggy's chat or from any MCP assistant.",
};
export const viewport: Viewport = { themeColor: "#c90f62" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
