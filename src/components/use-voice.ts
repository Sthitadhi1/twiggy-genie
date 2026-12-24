"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { messageOf } from "./api";

const QUIET_MS = 1400; // this long without speech means the person has finished
const NOTHING_SAID_MS = 6000;
const LONGEST_MS = 20_000;
const SPEECH_LEVEL = 0.035;

const canRecord = () => typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
const never = () => () => {};
const recordingType = () => ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));

async function toText(audio: Blob): Promise<string> {
  const res = await fetch("/api/transcribe", { method: "POST", headers: { "Content-Type": audio.type }, body: audio });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error?.message ?? "Voice didn't work. Type your order instead.");
  return data.text as string;
}

export type VoiceState = "idle" | "listening" | "writing";

/**
 * Records until the person stops talking, then has the server write it down. The browser's own speech engine is
 * simpler, but it guesses at dish names and can't follow Hinglish.
 */
export function useVoice(onHeard: (text: string) => void) {
  // The server can't know, so it says no and the browser corrects it.
  const supported = useSyncExternalStore(never, canRecord, () => false);
  const [state, setState] = useState<VoiceState>("idle");
  const [level, setLevel] = useState(0);
  const [error, setError] = useState("");
  const finish = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    finish.current?.();
    window.speechSynthesis?.cancel();
  }, []);

  const listen = useCallback(async () => {
    if (finish.current) return finish.current();
    window.speechSynthesis?.cancel();
    setError("");
    let mic: MediaStream;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      return setError("Allow the microphone in your browser to speak your order.");
    }
    const type = recordingType();
    const recorder = new MediaRecorder(mic, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    const audio = new AudioContext();
    const meter = audio.createAnalyser();
    audio.createMediaStreamSource(mic).connect(meter);
    const samples = new Float32Array(meter.fftSize);
    const started = Date.now();
    let spokeAt = 0;

    const timer = setInterval(() => {
      meter.getFloatTimeDomainData(samples);
      const loud = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
      setLevel(Math.min(1, loud * 6));
      const now = Date.now();
      if (loud > SPEECH_LEVEL) spokeAt = now;
      if (spokeAt ? now - spokeAt > QUIET_MS : now - started > NOTHING_SAID_MS) finish.current?.();
      if (now - started > LONGEST_MS) finish.current?.();
    }, 80);

    finish.current = () => {
      finish.current = null;
      clearInterval(timer);
      if (recorder.state !== "inactive") recorder.stop();
      mic.getTracks().forEach((t) => t.stop());
      void audio.close();
      setLevel(0);
    };
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = async () => {
      if (!spokeAt) {
        setState("idle");
        return setError("I didn't hear anything. Tap the microphone and try again.");
      }
      setState("writing");
      try {
        const text = await toText(new Blob(chunks, { type: recorder.mimeType.split(";")[0] }));
        if (text) onHeard(text);
        else setError("I couldn't make that out. Try again, a little closer to the microphone.");
      } catch (e) {
        setError(messageOf(e));
      } finally {
        setState("idle");
      }
    };
    recorder.start();
    setState("listening");
  }, [onHeard]);

  const speak = useCallback((text: string) => {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/₹\s?/g, "rupees "));
    u.lang = "en-IN";
    const voices = window.speechSynthesis.getVoices();
    u.voice = voices.find((v) => v.lang === "en-IN") ?? voices.find((v) => v.lang === "hi-IN") ?? null;
    window.speechSynthesis.speak(u);
  }, []);

  return { supported, state, level, error, listen, speak };
}
