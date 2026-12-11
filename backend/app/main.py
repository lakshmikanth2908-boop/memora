import time
import mimetypes
from collections import defaultdict
from datetime import datetime
from typing import Dict, List, Optional

import jwt
import httpx
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from . import config as C
from . import face, llm, store

app = FastAPI(title="Memora")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Per-session state so active person & conversation never collide across sessions or people
SESSIONS: Dict[str, dict] = defaultdict(lambda: {
    "person": None,
    "history": [],
    "counts": defaultdict(int),
})
ALERTS: List[dict] = []


class LoginIn(BaseModel):
    passcode: str


class ChatIn(BaseModel):
    text: str
    session_id: str = "default"


class ObjectIn(BaseModel):
    label: str
    location: str
    note: str = ""


def require_caregiver(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Not signed in.")
    token = authorization.split(" ", 1)[1]
    try:
        jwt.decode(token, C.JWT_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Session expired.")


def _parse_memories(raw: str) -> List[str]:
    return [line.strip() for line in (raw or "").splitlines() if line.strip()]


def _set_session_person(sess: dict, person: Optional[dict], force_reset: bool = False):
    """Keep conversation state aligned with the currently visible person."""
    old_id = sess["person"].get("person_id") if sess["person"] else None
    new_id = person.get("person_id") if person else None
    if force_reset or old_id != new_id:
        sess["history"] = []
        sess["counts"] = defaultdict(int)
    sess["person"] = person


@app.get("/api/profile")
def get_profile():
    return {
        "name": C.PATIENT_NAME,
        "home": C.PATIENT_HOME,
        "timezone": C.TIMEZONE,
    }


@app.post("/api/auth/login")
def login(body: LoginIn):
    if body.passcode != C.CAREGIVER_PASSCODE:
        raise HTTPException(status_code=401, detail="Wrong passcode.")
    token = jwt.encode({"role": "caregiver", "iat": int(time.time())}, C.JWT_SECRET, algorithm="HS256")
    return {"token": token}


# ------------------------------------------------------------------ People
@app.get("/api/people")
def api_list_people():
    return store.list_people()


@app.post("/api/people", dependencies=[Depends(require_caregiver)])
async def api_add_person(
    name: str = Form(...),
    relation: str = Form(...),
    memories: str = Form(""),
    photos: List[UploadFile] = File(...),
    voice_note: UploadFile = File(default=None),
):
    vectors = []
    for p in photos:
        data = await p.read()
        if not data:
            continue
        vec = await run_in_threadpool(face.embed, data)
        if vec is not None:
            vectors.append(vec)
    if not vectors:
        raise HTTPException(status_code=400, detail="No clear face found in those photos. Try brighter, front-facing photos.")
    voice_data = None
    if voice_note:
        try:
            store.validate_voice_note(voice_note.filename, voice_note.content_type)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        voice_data = await voice_note.read()
        if not voice_data:
            raise HTTPException(status_code=400, detail="The voice note is empty.")
    pid = store.add_person(name.strip(), relation.strip(), _parse_memories(memories), vectors)
    if voice_data:
        try:
            store.save_voice_note(pid, voice_data, voice_note.filename, voice_note.content_type)
        except ValueError as e:
            store.delete_person(pid)
            store.delete_voice_note(pid)
            raise HTTPException(status_code=400, detail=str(e))
    return {"person_id": pid, "faces_used": len(vectors)}


@app.post("/api/people/{person_id}", dependencies=[Depends(require_caregiver)])
async def api_update_person(
    person_id: str,
    name: str = Form(...),
    relation: str = Form(...),
    memories: str = Form(""),
    photos: List[UploadFile] = File(default=[]),
    voice_note: UploadFile = File(default=None),
):
    vectors = []
    for p in photos:
        if not p.filename:
            continue
        data = await p.read()
        if not data:
            continue
        vec = await run_in_threadpool(face.embed, data)
        if vec is not None:
            vectors.append(vec)
    voice_data = None
    if voice_note:
        try:
            store.validate_voice_note(voice_note.filename, voice_note.content_type)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        voice_data = await voice_note.read()
        if not voice_data:
            raise HTTPException(status_code=400, detail="The voice note is empty.")
    store.update_person(person_id, name.strip(), relation.strip(), _parse_memories(memories), vectors)
    if voice_data:
        try:
            store.save_voice_note(person_id, voice_data, voice_note.filename, voice_note.content_type)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    # Refresh any active session currently tracking this person_id
    for sess in SESSIONS.values():
        if sess["person"] and sess["person"].get("person_id") == person_id:
            _set_session_person(sess, {
                "person_id": person_id,
                "name": name.strip(),
                "relation": relation.strip(),
                "memories": _parse_memories(memories),
            }, force_reset=True)
    return {"person_id": person_id, "faces_used": len(vectors)}


@app.delete("/api/people/{person_id}", dependencies=[Depends(require_caregiver)])
def api_delete_person(person_id: str):
    store.delete_person(person_id)
    store.delete_voice_note(person_id)
    for sess in SESSIONS.values():
        if sess["person"] and sess["person"].get("person_id") == person_id:
            _set_session_person(sess, None)
    return {"ok": True}


@app.get("/api/voice-notes/{person_id}")
def api_get_voice_note(person_id: str):
    path = store.voice_note_path(person_id)
    if not path:
        raise HTTPException(status_code=404, detail="No voice note saved for this person.")
    media_type = mimetypes.guess_type(path)[0] or "audio/webm"
    return FileResponse(path, media_type=media_type)


# ------------------------------------------------------------------ Objects (Items)
@app.get("/api/objects")
def api_list_objects():
    return store.list_objects()


@app.post("/api/objects", dependencies=[Depends(require_caregiver)])
def api_add_object(body: ObjectIn):
    store.add_object(body.label, body.location.strip(), body.note.strip())
    return {"ok": True}


@app.delete("/api/objects/{point_id}", dependencies=[Depends(require_caregiver)])
def api_delete_object(point_id: str):
    store.delete_object(point_id)
    return {"ok": True}


# ------------------------------------------------------------------ Alerts
@app.get("/api/alerts", dependencies=[Depends(require_caregiver)])
def api_list_alerts():
    return ALERTS


# ------------------------------------------------------------------ Patient: Recognize, Transcribe, Chat
@app.post("/api/recognize")
async def api_recognize(
    photo: UploadFile = File(...),
    session_id: str = Form("default"),
):
    sess = SESSIONS[session_id]
    data = await photo.read()
    vec = await run_in_threadpool(face.embed, data)
    if vec is None:
        _set_session_person(sess, None)
        return {"status": "no_face"}

    score, payload = store.search_face(vec)
    if not payload or score < C.SIM_THRESHOLD:
        _set_session_person(sess, None)
        return {"status": "unknown", "score": round(float(score), 4)}

    _set_session_person(sess, dict(payload))
    response = {
        "status": "known",
        "person_id": payload["person_id"],
        "name": payload["name"],
        "relation": payload["relation"],
        "memories": payload.get("memories", []),
        "score": round(float(score), 4),
    }
    if store.voice_note_path(payload["person_id"]):
        response["voice_note_url"] = f"/api/voice-notes/{payload['person_id']}"
    return response


@app.post("/api/transcribe")
async def api_transcribe(audio: UploadFile = File(...)):
    data = await audio.read()
    if not data:
        raise HTTPException(status_code=400, detail="No audio was recorded.")
    try:
        text = await run_in_threadpool(llm.transcribe, data, audio.filename or "speech.webm")
    except httpx.HTTPStatusError as e:
        detail = "The speech service rejected the recording."
        try:
            response_detail = e.response.json().get("error", {}).get("message")
            if response_detail:
                detail = response_detail
        except (ValueError, AttributeError):
            pass
        raise HTTPException(status_code=502, detail=detail) from e
    except httpx.RequestError as e:
        raise HTTPException(status_code=502, detail="The speech service is unavailable.") from e
    return {"text": text}


@app.post("/api/chat")
def api_chat(body: ChatIn):
    sess = SESSIONS[body.session_id]
    text = body.text.strip()
    norm = llm.normalize(text)
    if norm:
        sess["counts"][norm] += 1
    repeat_n = sess["counts"][norm] if norm else 1

    distressed = llm.is_distressed(text)
    if distressed or repeat_n >= 3:
        ALERTS.append({
            "said": text,
            "time": datetime.now().strftime("%I:%M %p"),
            "reason": "distress" if distressed else f"asked {repeat_n} times",
        })

    sys_prompt = llm.system_prompt(
        person=sess["person"],
        objects=store.list_objects(),
        repeat_n=repeat_n,
        distressed=distressed,
    )
    reply = llm.chat(sys_prompt, sess["history"], text)
    sess["history"].append({"role": "user", "content": text})
    sess["history"].append({"role": "assistant", "content": reply})
    return {"reply": reply}
