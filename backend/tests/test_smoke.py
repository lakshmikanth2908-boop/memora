"""Runs without torch or a Groq key: face.embed is stubbed, LLM falls back."""
import os, tempfile
os.environ.update(QDRANT_PATH=tempfile.mkdtemp(), CAREGIVER_PASSCODE="pw", GROQ_API_KEY="")
from fastapi.testclient import TestClient
from app import face, main

def fake_embed(b):
    import numpy as np
    v = np.random.RandomState(len(b)).randn(512); return (v / np.linalg.norm(v)).tolist()
face.embed = fake_embed
c = TestClient(main.app)

def test_flow():
    assert c.post("/api/people", data={"name": "Jill", "relation": "sister"},
                  files=[("photos", ("a.jpg", b"x" * 10, "image/jpeg"))]).status_code == 401
    tok = c.post("/api/auth/login", json={"passcode": "pw"}).json()["token"]
    h = {"Authorization": f"Bearer {tok}"}
    r = c.post("/api/people", headers=h, data={"name": "Jill", "relation": "sister", "memories": "Lake trip"},
               files=[("photos", ("a.jpg", b"x" * 10, "image/jpeg"))])
    assert r.status_code == 200
    ok = c.post("/api/recognize", data={"session_id": "s"}, files={"photo": ("a.jpg", b"x" * 10, "image/jpeg")}).json()
    assert ok["status"] == "known" and ok["name"] == "Jill"
    bad = c.post("/api/recognize", data={"session_id": "s"}, files={"photo": ("b.jpg", b"y" * 11, "image/jpeg")}).json()
    assert bad["status"] == "unknown"
    c.post("/api/objects", headers=h, json={"label": "keys", "location": "hook by the door"})
    for _ in range(3):
        j = c.post("/api/chat", json={"text": "Where are my keys?", "session_id": "s"}).json()
    assert j["repeat_count"] == 3
    assert c.post("/api/chat", json={"text": "I am scared", "session_id": "s"}).json()["distressed"]
    assert len(c.get("/api/alerts", headers=h).json()) == 1
    assert c.delete(f"/api/people/{r.json()['person_id']}", headers=h).status_code == 200


def test_voice_note():
    tok = c.post("/api/auth/login", json={"passcode": "pw"}).json()["token"]
    h = {"Authorization": f"Bearer {tok}"}
    r = c.post("/api/people", headers=h, data={"name": "Sam", "relation": "friend"},
               files=[
                   ("photos", ("sam.jpg", b"sam-photo", "image/jpeg")),
                   ("voice_note", ("sam.webm", b"sam-voice", "audio/webm")),
               ])
    assert r.status_code == 200
    pid = r.json()["person_id"]
    person = next(p for p in c.get("/api/people").json() if p["person_id"] == pid)
    assert person["voice_note"] is True
    recognized = c.post("/api/recognize", data={"session_id": "voice"},
                        files={"photo": ("sam.jpg", b"sam-photo", "image/jpeg")}).json()
    assert recognized["voice_note_url"] == f"/api/voice-notes/{pid}"
    note = c.get(recognized["voice_note_url"])
    assert note.status_code == 200 and note.content == b"sam-voice"
    assert c.delete(f"/api/people/{pid}", headers=h).status_code == 200
    assert c.get(recognized["voice_note_url"]).status_code == 404
