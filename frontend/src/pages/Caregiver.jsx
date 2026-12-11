import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { fixWebmDuration } from "@fix-webm-duration/fix";
import { api, auth } from "../api.js";
import Robot from "../Robot.jsx";

const TONES = ["#1f6b68", "#8f6410", "#4a4fa3", "#9c3a5c", "#3f5f7d"];
const toneOf = (s) => TONES[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % TONES.length];
const initials = (s) => s.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

const Icon = ({ d }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">{d.map((p, i) => <path key={i} d={p} />)}</svg>
);
const ICONS = {
  people: ["M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5", "M9 11.2a3.2 3.2 0 100-6.4 3.2 3.2 0 000 6.4z", "M16 14.6c2.8.1 5 1.9 5 4.4", "M16.5 11a2.4 2.4 0 100-4.8"],
  items: ["M3 8l9-5 9 5v8l-9 5-9-5z", "M3 8l9 5 9-5M12 13v8"],
  alerts: ["M6 16v-5a6 6 0 0112 0v5l1.5 2h-15z", "M10 21h4"],
};

// Two soft rising notes, made in the browser so no sound file is needed.
function chime(ctx) {
  [660, 880].forEach((freq, i) => {
    const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * 0.25;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    o.connect(g).connect(ctx.destination);
    o.start(t); o.stop(t + 0.6);
  });
}

function Login({ onDone }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  async function submit(e) {
    e.preventDefault();
    try {
      const r = await api.post("/api/auth/login", { passcode: pw });
      auth.set(r.token);
      onDone();
    } catch (e2) {
      setErr(e2.status === 401
        ? "That passcode is not correct."
        : "Can't reach the server. It may be waking up; please try again in a moment.");
    }
  }
  return (
    <main className="login-wrap">
      <Robot mode="idle" />
      <form className="login panel" onSubmit={submit}>
        <h1>Caregiver sign in</h1>
        <label>Passcode
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
        </label>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn primary" type="submit">Sign in</button>
        <p className="muted"><Link to="/patient">Back to the patient screen</Link></p>
      </form>
    </main>
  );
}

function ConfirmDelete({ onConfirm }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button className="link danger" onClick={() => setAsk(true)}>Delete</button>;
  return (
    <span className="confirm">
      <button className="link danger" onClick={onConfirm}>Yes, delete</button>
      <button className="link" onClick={() => setAsk(false)}>Cancel</button>
    </span>
  );
}

function People({ list, reload }) {
  const [msg, setMsg] = useState({ ok: true, text: "" });
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [recording, setRecording] = useState(false);
  const [voiceFile, setVoiceFile] = useState(null);
  const [voicePreview, setVoicePreview] = useState("");
  const voiceRecorder = useRef(null);
  const voiceStream = useRef(null);
  const voiceChunks = useRef([]);
  const voiceStartedAt = useRef(0);

  useEffect(() => {
    if (!voiceFile) { setVoicePreview(""); return; }
    const url = URL.createObjectURL(voiceFile);
    setVoicePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [voiceFile]);

  useEffect(() => {
    setVoiceFile(null);
    setRecording(false);
  }, [editing?.person_id]);

  useEffect(() => () => {
    voiceStream.current?.getTracks().forEach((t) => t.stop());
  }, []);

  const edit = (p) => { setEditing(p); setMsg({ ok: true, text: "" }); };

  async function toggleVoice() {
    if (recording) {
      voiceRecorder.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStream.current = stream;
      const preferred = ["audio/webm", "audio/ogg", "audio/mp4"]
        .find((type) => typeof MediaRecorder.isTypeSupported === "function"
          && MediaRecorder.isTypeSupported(type));
      const rec = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
      voiceChunks.current = [];
      rec.ondataavailable = (e) => { if (e.data.size) voiceChunks.current.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const type = rec.mimeType || "audio/webm";
        const ext = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "webm";
        const blob = new Blob(voiceChunks.current, { type });
        let fixedBlob = blob;
        if (type.includes("webm") && voiceChunks.current.length) {
          try {
            fixedBlob = await fixWebmDuration(blob, Date.now() - voiceStartedAt.current);
          } catch {
            setMsg({ ok: false, text: "The recording was saved, but its preview duration could not be calculated." });
          }
        }
        setVoiceFile(new File([fixedBlob], `voice-note.${ext}`, { type }));
        setRecording(false);
      };
      voiceRecorder.current = rec;
      voiceStartedAt.current = Date.now();
      rec.start(250);
      setRecording(true);
      setMsg({ ok: true, text: "" });
    } catch {
      setMsg({ ok: false, text: "Microphone access is unavailable. You can upload an audio file instead." });
    }
  }

  async function enroll(e) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true); setMsg({ ok: true, text: "" });
    try {
      const fd = new FormData(form);
      if (voiceFile) fd.set("voice_note", voiceFile, voiceFile.name || "voice-note.webm");
      const r = await api.form(editing ? `/api/people/${editing.person_id}` : "/api/people", fd);
      setMsg({ ok: true, text: editing ? `Updated. ${r.faces_used} new photo(s) added.` : `Saved. Memora learned the face from ${r.faces_used} photo${r.faces_used > 1 ? "s" : ""}.` });
      form.reset(); setVoiceFile(null); setEditing(null); reload();
    } catch (e2) { setMsg({ ok: false, text: e2.message }); }
    finally { setBusy(false); }
  }
  return (
    <div className="split">
      <section>
        <h2>People Memora knows</h2>
        {list.length === 0 && <p className="empty">No one yet. Add the first person so Memora can say who they are.</p>}
        <ul className="rows">
          {list.map((p) => (
            <li key={p.person_id}>
              <span className="av" style={{ background: toneOf(p.name) }} aria-hidden="true">{initials(p.name)}</span>
              <div className="grow">
                <strong>{p.name}</strong> <span className="chip-s">{p.relation}</span>
                <p className="muted">{p.photos} photo{p.photos > 1 ? "s" : ""}{p.voice_note ? " · voice note" : ""}{p.memories?.length ? ` · ${p.memories.join("; ")}` : ""}</p>
              </div>
              <button className="link" onClick={() => edit(p)}>Edit</button>
              <ConfirmDelete onConfirm={() => api.del(`/api/people/${p.person_id}`).then(() => { if (editing?.person_id === p.person_id) setEditing(null); reload(); })} />
            </li>
          ))}
        </ul>
      </section>
      <form className="panel" onSubmit={enroll} key={editing?.person_id || "new"}>
        <h2>{editing ? `Edit ${editing.name}` : "Add a person"}</h2>
        <label>Name<input name="name" defaultValue={editing?.name} required /></label>
        <label>Relationship<input name="relation" defaultValue={editing?.relation} placeholder="sister, doctor, neighbour" required /></label>
        <label>Shared memories, one per line
          <textarea name="memories" defaultValue={editing?.memories?.join("\n")} rows={4} placeholder={"Went to the lake together last summer\nBrings jasmine tea on Sundays"} />
        </label>
        <label>Photos
          <input type="file" name="photos" accept="image/*" multiple required={!editing} />
          <small>{editing ? "Optional. New photos are added to the saved ones." : "Use 5 or more clear photos in different light."}</small>
        </label>
        <label htmlFor="voice-note">Voice note (optional)
          <input
            id="voice-note"
            type="file"
            name="voice_note"
            accept="audio/*"
            onChange={(e) => setVoiceFile(e.target.files?.[0] || null)}
          />
          <small>Record a short message or upload an audio file. It will play when this person is recognised.</small>
        </label>
        <button className="btn" type="button" onClick={toggleVoice}>
          {recording ? "Stop recording" : voiceFile ? "Record again" : "Record voice note"}
        </button>
        {voicePreview && <audio controls src={voicePreview} aria-label="Voice note preview" />}
        <button className="btn primary" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Save person"}</button>
        {editing && <button type="button" className="link" onClick={() => edit(null)}>Cancel</button>}
        {msg.text && <p className={msg.ok ? "note" : "error"} role="status">{msg.text}</p>}
      </form>
    </div>
  );
}

function Items({ list, reload }) {
  const [msg, setMsg] = useState("");
  async function add(e) {
    e.preventDefault();
    const f = e.currentTarget, d = new FormData(f);
    try {
      await api.post("/api/objects", { label: d.get("label"), location: d.get("location"), note: d.get("note") || "" });
      f.reset(); setMsg(""); reload();
    } catch (e2) { setMsg(e2.message); }
  }
  return (
    <div className="split">
      <section>
        <h2>Items Memora can find</h2>
        {list.length === 0 && <p className="empty">No items yet. Add things the patient often asks about, like keys, glasses or medicine.</p>}
        <ul className="rows">
          {list.map((o) => (
            <li key={o.id}>
              <span className="av square" style={{ background: toneOf(o.label) }} aria-hidden="true">{initials(o.label)}</span>
              <div className="grow">
                <strong>{o.label}</strong>
                <p className="muted">{o.location}{o.note ? ` · ${o.note}` : ""}</p>
              </div>
              <ConfirmDelete onConfirm={() => api.del(`/api/objects/${o.id}`).then(reload)} />
            </li>
          ))}
        </ul>
      </section>
      <form className="panel" onSubmit={add}>
        <h2>Add an item</h2>
        <label>Item<input name="label" placeholder="keys" required /></label>
        <label>Where it is kept<input name="location" placeholder="On the hook by the front door" required /></label>
        <label>Note (optional)<input name="note" placeholder="The blue keyring is the house key" /></label>
        <button className="btn primary">Save item</button>
        {msg && <p className="error" role="alert">{msg}</p>}
      </form>
    </div>
  );
}

function Alerts({ list }) {
  return (
    <section>
      <h2>Moments of distress</h2>
      <p className="muted">Logged when the patient sounds scared or confused. Checks every 3 seconds and clears when the server restarts.</p>
      {list.length === 0 && <p className="empty">Nothing to review. A note appears here if the patient sounds distressed.</p>}
      <ul className="rows">
        {list.map((a, i) => (
          <li key={i} className="alert-row">
            <span className="dot" aria-hidden="true" />
            <div className="grow">
              <strong>“{a.said}”</strong>
              <p className="muted">{a.time}{a.with ? ` · with ${a.with}` : " · no one recognised"}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Caregiver() {
  const [authed, setAuthed] = useState(auth.has());
  const [tab, setTab] = useState("people");
  const [profile, setProfile] = useState({ name: "", home: "" });
  const [people, setPeople] = useState([]);
  const [items, setItems] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [seen, setSeen] = useState(0);

  const audio = useRef(null);
  const known = useRef(null); // alerts already announced; null until the first load
  const [soundOn, setSoundOn] = useState(false);

  async function enableAlerts() {
    audio.current ||= new AudioContext();
    await audio.current.resume();
    chime(audio.current);
    setSoundOn(true);
    if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();
  }

  const announce = useCallback((list) => {
    const key = (a) => `${a.time}|${a.said}`;
    const fresh = known.current ? list.filter((a) => !known.current.has(key(a))) : [];
    known.current = new Set(list.map(key));
    if (!fresh.length) return;
    if (audio.current) chime(audio.current);
    if ("Notification" in window && Notification.permission === "granted") {
      const a = fresh[fresh.length - 1];
      try { new Notification("Memora: the patient may be distressed", { body: `“${a.said}”`, requireInteraction: true }); } catch { /* phone browsers do not allow this; the chime still plays */ }
    }
  }, []);

  const lost = useCallback(() => { auth.clear(); setAuthed(false); }, []);
  const guard = useCallback((e) => { if (e.status === 401) lost(); }, [lost]);
  const loadPeople = useCallback(() => api.get("/api/people").then(setPeople).catch(guard), [guard]);
  const loadItems = useCallback(() => api.get("/api/objects").then(setItems).catch(guard), [guard]);
  const loadAlerts = useCallback(() => api.get("/api/alerts").then((a) => { announce(a); setAlerts([...a].reverse()); }).catch(guard), [guard, announce]);

  useEffect(() => {
    if (!authed) return;
    api.get("/api/profile").then(setProfile).catch(() => { });
    loadPeople(); loadItems(); loadAlerts();
    const t = setInterval(loadAlerts, 3000);
    return () => clearInterval(t);
  }, [authed, loadPeople, loadItems, loadAlerts]);

  useEffect(() => { if (tab === "alerts") setSeen(alerts.length); }, [tab, alerts]);
  const unseen = Math.max(0, alerts.length - seen);

  if (!authed) return <Login onDone={() => setAuthed(true)} />;

  const nav = [["people", "People", people.length], ["items", "Items", items.length], ["alerts", "Alerts", unseen]];
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><span className="wordmark">Memora</span><span className="muted">Caregiver</span></div>
        {profile.name && <p className="for">Caring for <strong>{profile.name}</strong>{profile.home ? ` · ${profile.home}` : ""}</p>}
        <nav className="nav" role="tablist">
          {nav.map(([k, label, n]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
              <Icon d={ICONS[k]} />{label}
              {k === "alerts" && n > 0 && <span className="badge" aria-label={`${n} new`}>{n}</span>}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <button className="btn" onClick={enableAlerts}>{soundOn ? "Test alert sound" : "Turn on alert sound"}</button>
          <Link to="/patient">Open patient screen</Link>
          <button className="link" onClick={lost}>Sign out</button>
        </div>
      </aside>

      <main className="content">
        <div className="stats">
          <button className="stat" onClick={() => setTab("people")}><b>{people.length}</b><span>People known</span></button>
          <button className="stat" onClick={() => setTab("items")}><b>{items.length}</b><span>Items tracked</span></button>
          <button className={`stat ${alerts.length ? "alert" : ""}`} onClick={() => setTab("alerts")}><b>{alerts.length}</b><span>Distress moments</span></button>
        </div>
        {tab === "people" && <People list={people} reload={loadPeople} />}
        {tab === "items" && <Items list={items} reload={loadItems} />}
        {tab === "alerts" && <Alerts list={alerts} />}
      </main>
    </div>
  );
}
