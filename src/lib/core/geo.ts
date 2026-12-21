export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export type City = (typeof CITIES)[number];
export type Point = { lat: number; lng: number };

/** Delivery areas a user can pick. The first one in each city is the default for eval users. */
export const AREAS: Record<City, { name: string; lat: number; lng: number }[]> = {
  Bengaluru: [
    { name: "MG Road", lat: 12.9756, lng: 77.6066 },
    { name: "Indiranagar", lat: 12.9784, lng: 77.6408 },
    { name: "Koramangala", lat: 12.9352, lng: 77.6245 },
    { name: "Malleshwaram", lat: 13.0031, lng: 77.5643 },
  ],
  Mumbai: [
    { name: "Bandra Kurla Complex", lat: 19.0687, lng: 72.8702 },
    { name: "Bandra West", lat: 19.0596, lng: 72.8295 },
    { name: "Andheri East", lat: 19.1155, lng: 72.8727 },
    { name: "Powai", lat: 19.1176, lng: 72.906 },
  ],
  Delhi: [
    { name: "Connaught Place", lat: 28.6315, lng: 77.2167 },
    { name: "Karol Bagh", lat: 28.6519, lng: 77.1909 },
    { name: "Lajpat Nagar", lat: 28.5677, lng: 77.2433 },
    { name: "Civil Lines", lat: 28.6814, lng: 77.2226 },
  ],
  Hyderabad: [
    { name: "Banjara Hills", lat: 17.4126, lng: 78.4392 },
    { name: "Ameerpet", lat: 17.4375, lng: 78.4483 },
    { name: "Charminar", lat: 17.3616, lng: 78.4747 },
    { name: "Secunderabad", lat: 17.4399, lng: 78.4983 },
  ],
  Chennai: [
    { name: "Nungambakkam", lat: 13.0569, lng: 80.2425 },
    { name: "T. Nagar", lat: 13.0418, lng: 80.2341 },
    { name: "Mylapore", lat: 13.0339, lng: 80.2676 },
    { name: "Perambur", lat: 13.1143, lng: 80.2329 },
  ],
  Pune: [
    { name: "Shivajinagar", lat: 18.5308, lng: 73.8475 },
    { name: "Koregaon Park", lat: 18.5362, lng: 73.894 },
    { name: "Kothrud", lat: 18.5074, lng: 73.8077 },
    { name: "Swargate", lat: 18.5018, lng: 73.8636 },
  ],
};

const CITY_ALIASES: Record<string, City> = {
  bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai", poona: "Pune",
};

export function parseCity(input: string): City | undefined {
  const key = input.trim().toLowerCase();
  return CITIES.find((c) => c.toLowerCase() === key) ?? CITY_ALIASES[key];
}

const EARTH_KM = 6371;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function distanceKm(a: Point, b: Point): number {
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
}

/** Roads are longer than a straight line, and a scooter in city traffic averages about 25 km/h. */
const ROAD_FACTOR = 1.3;
const SPEED_KMH = 25;

export const travelMinutes = (from: Point, to: Point): number =>
  Math.ceil((distanceKm(from, to) * ROAD_FACTOR * 60) / SPEED_KMH);
