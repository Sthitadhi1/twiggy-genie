import Link from "next/link";
import type { Metadata } from "next";
import photos from "../../../data/dish-photos.json";

export const metadata: Metadata = { title: "Photo credits, Twiggy Genie" };

/** "CC BY-SA 4.0" to the licence text. Public domain files have none to link. */
function licenceUrl(name: string): string | null {
  const cc = name.match(/^CC (BY(?:-SA)?) (\d\.\d)/);
  if (cc) return `https://creativecommons.org/licenses/${cc[1]!.toLowerCase()}/${cc[2]}/`;
  return name.startsWith("CC0") ? "https://creativecommons.org/publicdomain/zero/1.0/" : null;
}

export default function Credits() {
  return (
    <main style={{ maxWidth: "46rem", margin: "0 auto", padding: "2.5rem 1.2rem", display: "grid", gap: "1rem" }}>
      <h1 style={{ fontSize: "3rem", color: "var(--rani)" }}>Photo credits</h1>
      <p>
        The food photos come from Wikimedia Commons. We cropped each one to a circle and adjusted its colour slightly.
        Our versions of share-alike (BY-SA) photos carry the same licence as the original. Photos show the kind of dish, not a restaurant&apos;s own plate.
      </p>
      <ul style={{ display: "grid", gap: ".6rem" }}>
        {photos.map((p) => {
          const licence = licenceUrl(p.licence);
          return (
            <li key={p.dish}>
              <b>{p.dish}</b>: <a href={p.source}>{p.title}</a> by {p.author}, {licence ? <a href={licence}>{p.licence}</a> : p.licence}
            </li>
          );
        })}
      </ul>
      <p><Link href="/">Back to Twiggy Genie</Link></p>
    </main>
  );
}
