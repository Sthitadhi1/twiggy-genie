import { CommerceError } from "../core/errors";
import { showcase } from "../showcase";
import restaurantRows from "../../../data/restaurants.json";

const MODEL = "gemini-transcribe-1";
const TIMEOUT_MS = 15_000;

/** What people say to Genie that a general speech model gets wrong: dishes, places, and everyday Hinglish. */
const HINGLISH = "teekha meetha mungfali anda jhinga murgh chahiye khana kuch andar sau haan nahi kar do mangwao jaldi thali Jain Genie Twiggy".split(" ");
const vocabularyFor = (city: string) => [
  ...showcase.map((d) => d.name),
  ...restaurantRows.filter((r) => r.city === city).map((r) => r.name),
  ...HINGLISH,
];

/** Turns a short recording into text. Set to Indian English, the model writes Hinglish in Latin script, like people do. */
export async function transcribe(audio: ArrayBuffer, mimeType: string, city: string): Promise<string> {
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!key) throw new CommerceError("ASSISTANT_OFFLINE", "Voice isn't set up yet. Type your order instead.");
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      contents: [{ parts: [{ inlineData: { mimeType, data: Buffer.from(audio).toString("base64") } }] }],
      generationConfig: { audioTranscriptionConfig: { languageCodes: ["en-IN"], customVocabulary: vocabularyFor(city) } },
    }),
  }).catch((e: unknown) => {
    console.error("Transcription failed", e);
    return null;
  });
  if (!res?.ok) {
    if (res) console.error("Transcription failed", res.status, (await res.text()).slice(0, 300));
    throw new CommerceError("ASSISTANT_OFFLINE", "Voice is busy right now. Type your order instead.");
  }
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  return (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join(" ").replace(/\s+/g, " ").trim();
}
