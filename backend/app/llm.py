"""Groq via its OpenAI-compatible API: chat + Whisper, with the dementia-care prompt logic."""
import re
from datetime import datetime
import httpx
from . import config as C

BASE = "https://api.groq.com/openai/v1"
_http = httpx.Client(base_url=BASE, timeout=20)

DISTRESS = ("scared", "afraid", "frightened", "lost", "help me", "where am i", "want to go home",
            "panic", "i'm hurt", "i am hurt", "pain", "don't know where", "who are you")

FALLBACK = "I'm right here with you. Everything is okay. Let's take a slow breath together."

def _now() -> datetime:
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo(C.TIMEZONE))
    except Exception:
        return datetime.now()

def is_distressed(text: str) -> bool:
    t = text.lower()
    return any(k in t for k in DISTRESS)

def normalize(text: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", text.lower()).strip()

def system_prompt(person, objects, repeat_n, distressed) -> str:
    now = _now().strftime("%A, %d %B %Y, %I:%M %p")
    s = (f"You are Memora, a warm, patient companion for {C.PATIENT_NAME}, who has memory loss.\n"
         f"Reliable facts: it is {now}. {C.PATIENT_NAME} lives in {C.PATIENT_HOME}.\n"
         "Rules: reply in 1-2 short, gentle sentences. Never rush, correct, or argue. "
         "Never say 'as I told you' or 'you already asked'. "
         "Use ONLY the facts given here. If you don't know, say so kindly and suggest asking their caregiver. "
         "Never invent people, dates or memories. Never mention databases or records.")
    if person:
        mem_str = "; ".join(person.get("memories") or []) or "none recorded"
        s += (f"\n\n=== CURRENTLY VISIBLE PERSON (AUTHORITATIVE) ===\n"
              f"Name: {person['name']}\n"
              f"Relationship to {C.PATIENT_NAME}: {person['relation']}\n"
              f"Verified shared memories for {person['name']}: {mem_str}.\n"
              f"STRICT RULE: You are describing {person['name']} ONLY. Use ONLY {person['name']}'s "
              f"relationship and memories above. Completely ignore any other person's name, "
              f"relationship, or memories mentioned earlier in the conversation.")
    else:
        s += ("\n\nCURRENTLY VISIBLE PERSON: None recognized right now. "
              "Do NOT guess anyone's identity or reuse any person's name or memories from earlier turns.")
    if objects:
        s += "\nKnown items: " + "; ".join(
            f"{o['label']} -> {o['location']}" + (f" ({o['note']})" if o.get("note") else "")
            for o in objects)
    if repeat_n > 1:
        s += (f"\nThis same question has been asked {repeat_n} times. Answer exactly as warmly and "
              "clearly as the first time, with the same facts.")
    if distressed:
        s += ("\nThe patient seems frightened or confused. Speak very softly, reassure them they are "
              "safe, state where they are and who is with them if known, and offer one simple comfort.")
    return s

def _auth():
    return {"Authorization": f"Bearer {C.GROQ_API_KEY}"}

def chat(system: str, history: list, text: str) -> str:
    if not C.GROQ_API_KEY:
        print("LLM: GROQ_API_KEY is empty, using fallback line")
        return FALLBACK
    messages = [{"role": "system", "content": system}, *history[-10:], {"role": "user", "content": text}]
    for model in [C.LLM_MODEL, *C.LLM_FALLBACKS]:
        body = {"model": model, "messages": messages, "temperature": 0.3, "max_tokens": 400}
        if "gpt-oss" in model:
            body["reasoning_effort"] = "low"
        try:
            r = _http.post("/chat/completions", json=body, headers=_auth())
            if r.status_code in (400, 404):
                print(f"LLM: model '{model}' rejected: {r.text[:160]}")
                continue
            r.raise_for_status()
            out = (r.json()["choices"][0]["message"].get("content") or "").strip()
            if out:
                return out
            print(f"LLM: model '{model}' returned empty content")
        except Exception as e:
            print("LLM error:", repr(e))
            break
    return FALLBACK

def transcribe(audio: bytes, filename: str) -> str:
    r = _http.post("/audio/transcriptions", headers=_auth(),
                   data={"model": C.STT_MODEL, "response_format": "json"},
                   files={"file": (filename, audio)})
    r.raise_for_status()
    return r.json().get("text", "").strip()
