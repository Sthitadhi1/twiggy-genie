/**
 * The parts of a message the code must not leave to the model: a yes to an order, and hard limits.
 * Both are deliberately narrow. The model still handles everything looser.
 */

// ---------------------------------------------------------------- yes

const YES = new Set([
  "yes", "yess", "yesss", "absolutely", "definitely", "yep", "yeah", "yup", "y", "ok", "okay", "sure", "confirm", "confirmed", "proceed", "ahead", "place", "order",
  "haan", "han", "haa", "ha", "haanji", "bilkul", "theek", "thik", "kardo", "karo", "mangwao", "mangao", "mangwado", "chalega", "chalo",
]);
const YES_PADDING = new Set([
  "please", "pls", "plz", "go", "do", "it", "the", "this", "that", "my", "now", "again", "ji", "hai", "kar", "de", "dijiye",
  "looks", "good", "great", "perfect", "fine", "thanks", "i", "am", "im", "thats", "for", "me", "genie", "right", "correct", "bro", "bhai", "yaar", "boss", "thank", "you", "a", "lot",
]);

const YES_PHRASES = /\b(?:sounds|looks|all) (?:good|great|perfect|fine)\b|\b(?:do|go for) it\b|[👍👌✅]/gu;

/** True only when the whole message is agreement. "Yes but make it two" is an edit, so it isn't one. */
export function isPlainYes(text: string): boolean {
  if (text.includes("?")) return false;
  const words = text.toLowerCase().replace(/['’]/g, "").replace(YES_PHRASES, " yes ").match(/[a-z0-9]+/g) ?? [];
  if (words.length > 1 && words.every((w) => w === "ha")) return false; // laughing
  // In "my order" the word is a noun, probably asking about one. In "order it" it's the go-ahead.
  const agrees = (w: string, i: number) => YES.has(w) && !(w === "order" && ["my", "the", "this", "that"].includes(words[i - 1] ?? ""));
  return words.length > 0 && words.length <= 8 && words.some(agrees) && words.every((w) => YES.has(w) || YES_PADDING.has(w));
}

/**
 * Agreement that names the order itself: "place the order", "order it". Once anything else has been said since the
 * bill, a bare "ok" may only mean "I see", so nothing less than this will do. The bill's button sends one of these.
 */
export const isOrderPhrase = (text: string) =>
  isPlainYes(text) && /\b(?:place (?:it|(?:the |my )?order)|order (?:it|now|kar\w*|please)|confirm (?:it|(?:the |my )?order)|mang\w+)\b/i.test(text);

/** Whether a reply offered to spend more. A yes to "shall I find something cheaper?" must not raise the limit. */
export function offersToSpendMore(reply: string): boolean {
  // Only the closing question counts: "five go over your limit. Shall I look for something else?" offers the opposite.
  const question = reply.replace(/’/g, "'").match(/[^.?!]*\?\s*$/)?.[0] ?? "";
  return /\b(?:go(?:ing)? (?:higher|over|up|above|beyond)|rais(?:e|ing)|increas(?:e|ing)|stretch|ok(?:ay)? with|fine with|still want|anyway)\b|₹\s?[\d,]+ (?:ok|okay|fine|alright)\b/i.test(question)
    && !/\b(?:cheaper|less|lower|sasta|can't|cannot|something else|another|instead|keep|fewer|reduce|stay|within|just)\b/i.test(question);
}

/** "I've updated your profile": never true, because no tool can do it. */
export const claimsProfileChange = (reply: string) =>
  /\b(?:i've|i have|i|we've)\s+(?:just\s+|now\s+)?(?:updated|changed|set|switched|edited|saved)\s+(?:your|the)\s+(?:(?:delivery|dietary|usual|food)\s+)?(?:profile|diet|address|allerg\w+|preferences?)\b|\byour\s+(?:delivery\s+)?(?:profile|diet|address)\s+(?:has been|is now|have been)\b/i.test(reply.replace(/’/g, "'"));

const HINGLISH = /\b(?:hai|hain|haan|nahi|nahin|kya|kuch|mujhe|chahiye|khana|khane|kar|karo|kardo|ka|ke|ki|ko|aur|bhai|yaar|teekha|meetha|mangwa\w*|manga\w*|wala|jaldi|accha|theek|bina|andar|batao|dikhao|ruko|chalega)\b/i;
export const isHinglish = (text: string) => /[\u0900-\u097F]/.test(text) || HINGLISH.test(text);

/** "No", "wait", "nahi": enough doubt that an earlier bill shouldn't stay open for a yes. */
export const isHesitant = (text: string) => /\b(no|nope|not|don'?t|wait|hold|stop|cancel|later|nahi|nahin|mat|ruko|ruk)\b/i.test(text.replace(/’/g, "'"));

/** Whether a "yes" to this reply could mean something other than the bill: a question, or an offer without one. */
export const invitesAnswer = (reply: string) => /\?|\b(let me know|would you like|do you want|want me to|if you'?d like|i can also|chahiye|bata)/i.test(reply.replace(/’/g, "'"));

/** The largest rupee amount in a reply, for when the user says yes to going that high. */
export function largestAmount(text: string): number {
  return Math.max(0, ...[...text.matchAll(/₹\s?([\d,]+)/g)].map((m) => Number(m[1]!.replace(/,/g, ""))));
}
