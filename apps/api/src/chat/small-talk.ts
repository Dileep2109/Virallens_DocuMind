const greetingReply = "Hello! How can I help you with your documents today?";
const gratitudeReply = "You're welcome! Let me know if you'd like to explore anything else.";
const appreciationReply = "Happy to help!";
const farewellReply = "Goodbye! Feel free to come back whenever you need help with your documents.";

const greetings = new Set([
  "hi",
  "hello",
  "hey",
  "hi there",
  "hello there",
  "hey there",
  "hi documind",
  "hello documind",
  "hey documind",
]);

const mornings = new Set(["good morning", "good morning documind"]);
const afternoons = new Set(["good afternoon", "good afternoon documind"]);
const evenings = new Set(["good evening", "good evening documind"]);

const gratitude = new Set([
  "thanks",
  "thank you",
  "thanks a lot",
  "thank you very much",
  "thanks so much",
  "that's helpful, thank you",
  "thats helpful, thank you",
]);

const appreciation = new Set(["appreciate it"]);

const farewells = new Set(["bye", "goodbye", "good bye", "see you", "see you later"]);

function normalize(content: string): string {
  return content
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?,]+$/g, "")
    .trim()
    .toLowerCase();
}

export function conversationalReply(content: string): string | null {
  const normalized = normalize(content);
  if (!normalized || normalized.length > 80) {
    return null;
  }
  if (mornings.has(normalized)) {
    return "Good morning! What would you like to explore in your documents?";
  }
  if (afternoons.has(normalized)) {
    return "Good afternoon! What would you like to explore in your documents?";
  }
  if (evenings.has(normalized)) {
    return "Good evening! What would you like to explore in your documents?";
  }
  if (greetings.has(normalized)) {
    return greetingReply;
  }
  if (gratitude.has(normalized)) {
    return gratitudeReply;
  }
  if (appreciation.has(normalized)) {
    return appreciationReply;
  }
  if (farewells.has(normalized)) {
    return farewellReply;
  }
  return null;
}
