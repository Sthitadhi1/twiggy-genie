"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Recognition = {
  lang: string; interimResults: boolean; start(): void; stop(): void; abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

/** Speech in and out with the browser's own engines, so no audio passes through our server. */
export function useVoice(onHeard: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const recognition = useRef<Recognition | null>(null);

  useEffect(() => {
    const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
    setSupported(!!(w.SpeechRecognition ?? w.webkitSpeechRecognition));
    return () => {
      recognition.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  const listen = useCallback(() => {
    if (recognition.current) return recognition.current.stop();
    const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
    const Engine = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Engine) return;
    window.speechSynthesis.cancel();
    const r = new Engine();
    let heard = "";
    r.lang = "en-IN"; // copes with Indian names and most Hinglish
    r.interimResults = true;
    r.onresult = (e) => {
      heard = Array.from(e.results, (x) => x[0]!.transcript).join(" ");
      setDraft(heard);
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed") setError("Allow the microphone in your browser to speak your order.");
      else if (e.error !== "no-speech" && e.error !== "aborted") setError("Voice input stopped working. Type your order instead.");
    };
    r.onend = () => {
      recognition.current = null;
      setListening(false);
      setDraft("");
      if (heard.trim()) onHeard(heard.trim());
    };
    recognition.current = r;
    setError("");
    setListening(true);
    r.start();
  }, [onHeard]);

  const speak = useCallback((text: string) => {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/₹\s?/g, "rupees "));
    u.lang = "en-IN";
    window.speechSynthesis.speak(u);
  }, []);

  return { supported, listening, draft, error, listen, speak };
}
