/** India's mandatory food marks: a green dot for veg, a brown triangle for non-veg. Egg gets an amber dot. */
export function FoodMark({ type }: { type: string }) {
  const label = type === "veg" ? "Vegetarian" : type === "egg" ? "Contains egg" : "Non-vegetarian";
  return (
    <svg className={`mark mark-${type}`} viewBox="0 0 16 16" role="img" aria-label={label}>
      <rect x="1" y="1" width="14" height="14" rx="1.5" />
      {type === "nonveg" ? <path d="M8 4.2 12 11.6H4z" /> : <circle cx="8" cy="8" r="3.6" />}
    </svg>
  );
}

export function Spice({ level }: { level: number }) {
  if (!level) return null;
  return (
    <span className="spice" role="img" aria-label={`Spice ${level} of 5`}>
      {Array.from({ length: level }, (_, i) => (
        <svg key={i} viewBox="0 0 8 14" aria-hidden><path d="M4 3.2C6.6 3.4 7 6 5.9 8.6 5 10.8 3.4 12.6 1 13.4 2.2 11.4 1.4 9.6 1.3 7.4 1.2 5 2.2 3.2 4 3.2Z" /><path className="stem" d="M3.9 3.4C3.8 2.2 4.3 1.2 5.4 .7" /></svg>
      ))}
    </span>
  );
}
