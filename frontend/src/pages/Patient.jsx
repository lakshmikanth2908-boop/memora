import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { fixWebmDuration } from "@fix-webm-duration/fix";
import { api } from "../api.js";
import Robot from "../Robot.jsx";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sid = (() => {
  let s = sessionStorage.getItem("memora_sid");
  if (!s) { s = crypto.randomUUID(); sessionStorage.setItem("memora_sid", s); }
  return s;
})();

function speak(text, onStart, onEnd) {
  if (!("speechSynthesis" in window)) { onEnd?.(); return; }
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 0.9; u.onstart = onStart; u.onend = onEnd; u.onerror = onEnd;
  window.speechSynthesis.speak(u);
}

const STATE_LABEL = { idle: "", looking: "Looking", listening: "Listening", thinking: "Thinking", speaking: "Speaking" };
const GREET = { morning: "Good morning", afternoon: "Good afternoon", evening: "Good evening", night: "Hello" };
const CHIPS = ["What day is it?", "Where am I?", "What is my name?"];
const todOf = (h) => (h < 5 ? "night" : h < 11 ? "morning" : h < 17 ? "afternoon" : h < 20 ? "evening" : "night");

function useClock(tz) {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 20000); return () => clearInterval(i); }, []);
  const f = (locale, o) => {
    try { return new Intl.DateTimeFormat(locale, { timeZone: tz || undefined, ...o }).format(now); }
    catch { return new Intl.DateTimeFormat(locale, o).format(now); }
  };
  return {
    day: f("en-IN", { weekday: "long" }),
    date: f("en-IN", { day: "numeric", month: "long" }),
    time: f("en-US", { hour: "numeric", minute: "2-digit" }),
    tod: todOf(Number(f("en-US", { hour: "numeric", hourCycle: "h23" }))),
  };
}

export default function Patient() {
  const [profile, setProfile] = useState({ name: "", home: "", timezone: "" });
  const [mode, setMode] = useState("idle");
  const [caption, setCaption] = useState(null);
  const [heard, setHeard] = useState("");
  const [person, setPerson] = useState(null);
  const [count, setCount] = useState(0);
  const [typed, setTyped] = useState("");
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const recRef = useRef(null);
  const chunks = useRef([]);
  const recordingStartedAt = useRef(0);
  const voiceContext = useRef(null);
  const clock = useClock(profile.timezone);

  useEffect(() => { api.get("/api/profile").then(setProfile).catch(() => { }); }, []);

  const welcome = `${GREET[clock.tod]}${profile.name ? `, ${profile.name}` : ""}. I'm Memora. Tap Talk to ask me anything, or Who is this? to look at someone.`;

  function say(text, onEnd) {
    setCaption(text);
    speak(text, () => setMode("speaking"), () => {
      setMode("idle");
      onEnd?.();
    });
  }

  function unlockVoicePlayback() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    voiceContext.current ||= new AudioContextClass();
    voiceContext.current.resume().catch(() => { });
  }

  async function playVoiceNote(url) {
    if (!url || !voiceContext.current) return;
    try {
      const r = await fetch(url);
      if (!r.ok) return;
      const buffer = await voiceContext.current.decodeAudioData(await r.arrayBuffer());
      await new Promise((resolve) => {
        const source = voiceContext.current.createBufferSource();
        source.buffer = buffer;
        source.connect(voiceContext.current.destination);
        source.onended = resolve;
        source.start();
      });
    } catch {
      // The recognition reply still plays if the browser cannot decode the note.
    }
  }

  async function ask(text, onEnd) {
    setHeard(text === "Who is this?" ? "" : text);
    setMode("thinking");
    try {
      const r = await api.post("/api/chat", { text, session_id: sid });
      say(r.reply, onEnd);
    } catch {
      say("I'm here with you. Let's try again in a moment.", onEnd);
    }
  }

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCount(0);
  }

  async function whoIsThis() {
    unlockVoicePlayback();
    window.speechSynthesis?.cancel();
    setPerson(null);
    try {
      setMode("looking");
      setCaption("Hold still and look at the camera.");
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" } });
      streamRef.current = stream;
      const v = videoRef.current;
      v.srcObject = stream;
      await v.play();
      for (let n = 3; n > 0; n--) { setCount(n); await sleep(1000); }
      const c = document.createElement("canvas");
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext("2d").drawImage(v, 0, 0);
      const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
      stopCamera();
      setMode("thinking");
      const fd = new FormData();
      fd.append("photo", blob, "face.jpg");
      fd.append("session_id", sid);
      const r = await api.form("/api/recognize", fd);
      if (r.status === "known") {
        setPerson({ name: r.name, relation: r.relation });
        await ask("Who is this?", async () => {
          if (!r.voice_note_url) return;
          setCaption(`Playing a voice note from ${r.name}.`);
          setMode("speaking");
          await playVoiceNote(api.url(r.voice_note_url));
          setMode("idle");
        });
      }
      else if (r.status === "no_face") say("I couldn't see a face. Let's try again.");
      else say("I don't recognise this person, and that's okay. Your caregiver can tell you more.");
    } catch {
      stopCamera();
      say("I couldn't use the camera. Please check that it is allowed.");
    }
  }

  async function toggleTalk() {
    if (mode === "listening") { recRef.current?.stop(); return; }
    window.speechSynthesis?.cancel();

    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        throw new Error("Audio recording is not supported");
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]
        .find((type) => typeof MediaRecorder.isTypeSupported === "function"
          && MediaRecorder.isTypeSupported(type)) || "";
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunks.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.current.push(e.data);
      };
      rec.onerror = () => {
        stream.getTracks().forEach((t) => t.stop());
        setMode("idle");
        say("I couldn't record your voice. Please check microphone access and try again.");
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setMode("thinking");
        const fd = new FormData();
        const actualType = rec.mimeType || "audio/webm";
        const ext = actualType.includes("ogg") ? "ogg" : "webm";
        if (!chunks.current.length) {
          say("I didn't hear anything. Please tap Talk and speak for a moment.");
          return;
        }
        let blob = new Blob(chunks.current, { type: actualType });
        if (actualType.includes("webm")) {
          try {
            blob = await fixWebmDuration(blob, Date.now() - recordingStartedAt.current);
          } catch {
            // Send the original WebM recording if duration repair fails.
          }
        }
        fd.append("audio", blob, `speech.${ext}`);
        try {
          const t = await api.form("/api/transcribe", fd);
          if (!t.text) { say("I didn't catch that. Could you say it again?"); return; }
          await ask(t.text);
        } catch {
          say("I couldn't hear that. You can tap a question or type below.");
        }
      };
      recRef.current = rec;
      recordingStartedAt.current = Date.now();
      rec.start(250);
      setMode("listening");
      setCaption("I'm listening. Tap again when you're done.");
    } catch {
      say("I can't use the microphone. You can tap a question or type below.");
    }
  }

  function submitTyped(e) {
    e.preventDefault();
    const t = typed.trim();
    if (!t) return;
    setTyped("");
    ask(t);
  }

  const busy = mode === "thinking" || mode === "looking";
  const initials = person ? person.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() : "";

  return (
    <main className="patient" data-tod={clock.tod}>
      <div className="sky-orb" aria-hidden="true" />
      <header className="p-head">
        <span className="wordmark">Memora</span>
        <span className="p-time" aria-label={`The time is ${clock.time}`}>{clock.time}</span>
      </header>
      <section className="when" aria-label="Today">
        <strong>{clock.day}</strong>
        <span>{clock.date}{profile.home ? ` · ${profile.home}` : ""}</span>
      </section>

      <section className="stage" aria-label="Memora">
        <Robot mode={mode} />
        <p className="state" aria-hidden="true">{STATE_LABEL[mode] || "\u00A0"}</p>
        <div className={`cam ${mode === "looking" ? "on" : ""}`}>
          <video ref={videoRef} playsInline muted />
          {count > 0 && <span className="count">{count}</span>}
        </div>
        {person && (
          <div className="person" key={person.name}>
            <span className="av" aria-hidden="true">{initials}</span>
            <span><strong>{person.name}</strong> · your {person.relation}</span>
          </div>
        )}
        <div className="bubble">
          {heard && <p className="heard">You asked: “{heard}”</p>}
          <p className="caption" aria-live="polite">{caption ?? welcome}</p>
        </div>
      </section>

      <section className="actions">
        <button className="btn primary" onClick={toggleTalk} disabled={busy}>{mode === "listening" ? "Done" : "Talk"}</button>
        <button className="btn" onClick={whoIsThis} disabled={busy || mode === "listening"}>Who is this?</button>
      </section>

      <div className="chips" role="group" aria-label="Quick questions">
        {CHIPS.map((c) => (
          <button key={c} className="chip" disabled={busy || mode === "listening"} onClick={() => ask(c)}>{c}</button>
        ))}
      </div>

      <form className="typebar" onSubmit={submitTyped}>
        <label htmlFor="typed" className="sr">Type a question</label>
        <input id="typed" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type here" autoComplete="off" />
        <button className="btn small" type="submit" disabled={busy}>Send</button>
      </form>

      <footer className="p-foot"><Link to="/caregiver">Caregiver sign in</Link></footer>
    </main>
  );
}
