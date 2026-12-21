import type { Metadata, Viewport } from "next";
import { Baloo_2, Mukta } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const display = Baloo_2({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-display" });
const body = Mukta({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--font-body" });

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food by asking for it, in Twiggy's chat or from any MCP assistant.",
};
export const viewport: Viewport = { themeColor: "#0e4d33" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
