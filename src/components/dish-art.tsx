/**
 * Dishes as photos on a steel plate, seen from above. Sources and licences are on /credits.
 * Rogan josh has no free photo, so it is drawn. Any other dish without a photo gets an empty plate:
 * a wrong picture could mislead someone about meat or an allergen.
 */
const PHOTOS = new Set([
  "aloo paratha",
  "bhel puri",
  "butter chicken",
  "chettinad chicken",
  "chicken kathi roll",
  "chilli paneer",
  "chocolate brownie",
  "chole bhature",
  "crab masala",
  "dabeli",
  "dal makhani",
  "egg biryani",
  "egg fried rice",
  "fish fry",
  "fruit custard",
  "grilled chicken bowl",
  "gulab jamun",
  "hyderabadi chicken biryani",
  "idli sambar",
  "jeera rice",
  "kadai paneer",
  "kung pao chicken",
  "lemon rice",
  "masala dosa",
  "medu vada",
  "millet khichdi",
  "mutton biryani",
  "mysore masala dosa",
  "paneer biryani",
  "paneer butter masala",
  "paneer tikka salad",
  "pani puri",
  "pav bhaji",
  "peanut chikki",
  "prawn curry",
  "quinoa salad",
  "rasmalai",
  "rava upma",
  "schezwan fried rice",
  "sprouts chaat",
  "vada pav",
  "veg dum biryani",
  "veg hakka noodles",
  "veg manchurian",
  "veg thali (coastal)",
]);

/** "Masala Dosa (Large)" and "Masala Dosa" are the same picture. */
const baseName = (name: string) => name.toLowerCase().replace(/ \((combo|large|regular|special)\)$/, "");

/** Has pieces of meat, so only rogan josh may use it. */
const Curry = () => (
  <>
    <circle r="41" fill="#8e2413" />
    {[[-13, -12, 20], [14, -8, 70], [-9, 14, 130], [16, 16, 10], [1, 1, 95]].map(([x, y, turn]) => (
      <ellipse key={turn} cx={x} cy={y} rx="10" ry="7" fill="#5c1c0e" transform={`rotate(${turn} ${x} ${y})`} />
    ))}
    {[[-24, 6], [3, -24], [25, 3], [4, 27], [-3, -7]].map(([x, y]) => <ellipse key={x} cx={x} cy={y} rx="3" ry="1.7" fill="#3f9b45" />)}
  </>
);

function Dish({ name }: { name: string }) {
  const base = baseName(name);
  const slug = base.replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
  return (
    <>
      <circle r="48" fill="#9aa7b0" /><circle r="46.5" fill="#dfe5e9" /><circle r="42.5" fill="#aeb9c1" />
      {PHOTOS.has(base) ? <image href={`/dishes/${slug}.webp`} x="-41.5" y="-41.5" width="83" height="83" /> : base === "rogan josh" && <Curry />}
      <path d="M-41-19A45 45 0 0 1-19-41" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
    </>
  );
}

/** Decorative: the dish name is always written next to it. */
export function DishArt({ name, className }: { name: string; className?: string }) {
  return <svg className={className ?? "dish-art"} viewBox="-50 -50 100 100" aria-hidden focusable="false"><Dish name={name} /></svg>;
}

/** Where dishes sit on the plate, by how many there are: [x, y, size] on a 320-wide canvas. */
const SEATS: [number, number, number][][] = [
  [],
  [[0, 0, 208]],
  [[-60, -14, 134], [60, 14, 134]],
  [[-56, -44, 118], [60, -30, 112], [-2, 66, 118]],
  [[-58, -52, 106], [56, -52, 106], [-56, 56, 106], [58, 56, 106]],
  [[0, -82, 92], [78, -24, 92], [48, 68, 92], [-48, 68, 92], [-78, -24, 92]],
  [[0, 0, 86], [0, -90, 84], [86, -28, 84], [53, 74, 84], [-53, 74, 84], [-86, -28, 84]],
];

/** The cart as a steel thali. Dishes land on it as they're added. */
export function Thali({ dishes, label }: { dishes: { id: string; name: string; quantity?: number }[]; label: string }) {
  const shown = dishes.slice(0, 6);
  return (
    <svg className="thali" viewBox="-160 -160 320 320" role="img" aria-label={label}>
      <circle r="158" fill="#9aa7b0" /><circle r="154" fill="#d5dce1" /><circle r="143" fill="#eef2f4" />
      <circle r="143" fill="none" stroke="#b9c4cb" strokeWidth="2" /><circle r="134" fill="#e3e9ec" />
      <path d="M-118-62A134 134 0 0 1-30-130" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" />
      {shown.map((d, i) => {
        const [x, y, size] = SEATS[shown.length]![i]!;
        return (
          <g key={d.id} className="seat" style={{ transform: `translate(${x}px, ${y}px) scale(${size / 100})` }}>
            <g className="land" style={{ animationDelay: `${i * 90}ms` }}>
              <Dish name={d.name} />
              {(d.quantity ?? 1) > 1 && <g transform="translate(34 -34)"><circle r="15" fill="#ffb31a" stroke="#fff" strokeWidth="3" /><text className="count" textAnchor="middle" dy="6">{d.quantity}</text></g>}
            </g>
          </g>
        );
      })}
    </svg>
  );
}
