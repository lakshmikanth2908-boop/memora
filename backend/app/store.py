"""Memory store. Uses Qdrant when it can load; otherwise a plain-Python JSON file store."""
from collections import defaultdict
import copy, json, math, os, threading, uuid
from . import config as C

_USE_QDRANT = False
if os.getenv("STORE_BACKEND", "auto").lower() != "file":
    try:
        from qdrant_client import QdrantClient
        from qdrant_client.models import (VectorParams, Distance, PointStruct,
                                          Filter, FieldCondition, MatchValue)
        _USE_QDRANT = True
    except Exception as e:
        print(f"[memora] Qdrant unavailable ({str(e)[:90]}). Using the local file store instead.")

BACKEND = "qdrant" if _USE_QDRANT else "file"

_VOICE_DIR = os.path.join(C.QDRANT_PATH, "voice_notes")
_VOICE_EXTENSIONS = {
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
    ".mp3": "audio/mpeg",
    ".mpeg": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
}
_VOICE_CONTENT_EXTENSIONS = {
    "audio/webm": ".webm",
    "audio/ogg": ".ogg",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
}


def _voice_format(data):
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return ".wav"
    if len(data) >= 4 and data[:4] == b"\x1a\x45\xdf\xa3":
        return ".webm"
    if len(data) >= 4 and data[:4] == b"OggS":
        return ".ogg"
    if len(data) >= 3 and data[:3] == b"ID3":
        return ".mp3"
    if len(data) >= 12 and data[4:8] == b"ftyp":
        return ".m4a"
    return None

def _best_consensus(scored_payloads):
    """Aggregate similarity scores per person_id so multi-photo enrollments reinforce accuracy."""
    scores_by_pid = defaultdict(list)
    payload_by_pid = {}
    for score, payload in scored_payloads:
        if not payload or "person_id" not in payload:
            continue
        pid = payload["person_id"]
        scores_by_pid[pid].append(float(score))
        payload_by_pid[pid] = copy.deepcopy(payload)
    if not scores_by_pid:
        return (0.0, None)
    best_pid = max(scores_by_pid.keys(), key=lambda pid: max(scores_by_pid[pid]))
    return (max(scores_by_pid[best_pid]), payload_by_pid[best_pid])

# ------------------------------------------------------------------ Qdrant backend
if _USE_QDRANT:
    client = (QdrantClient(path=C.QDRANT_PATH) if C.QDRANT_MODE == "local"
              else QdrantClient(url=C.QDRANT_URL, api_key=C.QDRANT_API_KEY or None))
    for _n, _s in (("faces", 512), ("objects", 1)):
        if not client.collection_exists(_n):
            client.create_collection(_n, vectors_config=VectorParams(size=_s, distance=Distance.COSINE))

    def _by(field, value):
        return Filter(must=[FieldCondition(key=field, match=MatchValue(value=value))])

    def _add_faces(payload, vectors):
        client.upsert("faces", points=[
            PointStruct(id=str(uuid.uuid4()), vector=v, payload=copy.deepcopy(payload))
            for v in vectors
        ], wait=True)

    def search_face(vec):
        hits = client.query_points("faces", query=vec, limit=5, with_payload=True).points
        return _best_consensus((h.score, h.payload) for h in hits)

    def _all_faces():
        pts, _ = client.scroll("faces", limit=1000, with_payload=True, with_vectors=False)
        return [copy.deepcopy(p.payload) for p in pts]

    def _set_details(pid, payload):
        client.set_payload("faces", payload=copy.deepcopy(payload), points=_by("person_id", pid), wait=True)

    def delete_person(pid):
        client.delete("faces", points_selector=_by("person_id", pid), wait=True)

    def add_object(label, location, note):
        client.upsert("objects", points=[PointStruct(
            id=str(uuid.uuid4()), vector=[1.0],
            payload={"label": label.lower().strip(), "location": location, "note": note})], wait=True)

    def list_objects():
        pts, _ = client.scroll("objects", limit=1000, with_payload=True, with_vectors=False)
        return [dict(p.payload, id=p.id) for p in pts]

    def delete_object(point_id):
        client.delete("objects", points_selector=[point_id], wait=True)

# ------------------------------------------------------------------ File backend (pure Python)
else:
    os.makedirs(C.QDRANT_PATH, exist_ok=True)
    _FILE = os.path.join(C.QDRANT_PATH, "memora_store.json")
    _lock = threading.Lock()
    _db = {"faces": [], "objects": []}
    if os.path.exists(_FILE):
        with open(_FILE, encoding="utf-8") as f:
            _db.update(json.load(f))

    def _save():
        tmp = _FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(_db, f)
        os.replace(tmp, _FILE)

    def _cos(a, b):
        d = sum(x * y for x, y in zip(a, b))
        na, nb = math.sqrt(sum(x * x for x in a)), math.sqrt(sum(y * y for y in b))
        return d / (na * nb) if na and nb else 0.0

    def _add_faces(payload, vectors):
        with _lock:
            _db["faces"] += [{"vector": v, "payload": copy.deepcopy(payload)} for v in vectors]
            _save()

    def search_face(vec):
        with _lock:
            scored = [(_cos(vec, r["vector"]), r["payload"]) for r in _db["faces"]]
        scored.sort(key=lambda t: t[0], reverse=True)
        return _best_consensus(scored[:5])

    def _all_faces():
        with _lock:
            return [copy.deepcopy(r["payload"]) for r in _db["faces"]]

    def _set_details(pid, payload):
        with _lock:
            for r in _db["faces"]:
                if r["payload"]["person_id"] == pid:
                    r["payload"] = copy.deepcopy(payload)
            _save()

    def delete_person(pid):
        with _lock:
            _db["faces"] = [r for r in _db["faces"] if r["payload"]["person_id"] != pid]
            _save()

    def add_object(label, location, note):
        with _lock:
            _db["objects"].append({"id": str(uuid.uuid4()), "label": label.lower().strip(),
                                   "location": location, "note": note})
            _save()

    def list_objects():
        with _lock:
            return list(_db["objects"])

    def delete_object(point_id):
        with _lock:
            _db["objects"] = [o for o in _db["objects"] if o["id"] != point_id]
            _save()

# ------------------------------------------------------------------ Shared
def validate_voice_note(filename, content_type):
    """Return a safe extension for a supported browser audio upload."""
    ext = os.path.splitext(filename or "")[1].lower()
    media_type = (content_type or "").split(";", 1)[0].strip().lower()
    if ext in _VOICE_EXTENSIONS:
        return ext
    if media_type in _VOICE_CONTENT_EXTENSIONS:
        return _VOICE_CONTENT_EXTENSIONS[media_type]
    raise ValueError("Choose a supported audio file (WebM, OGG, MP3, WAV or M4A).")


def save_voice_note(pid, data, filename, content_type):
    """Replace one person's voice note with an atomic local file write."""
    uuid.UUID(pid)
    ext = _voice_format(data)
    if not ext:
        raise ValueError("The audio file is damaged or uses an unsupported format.")
    os.makedirs(_VOICE_DIR, exist_ok=True)
    target = os.path.join(_VOICE_DIR, f"{pid}{ext}")
    tmp = target + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, target)
    for name in os.listdir(_VOICE_DIR):
        if name.startswith(f"{pid}.") and name != os.path.basename(target):
            os.remove(os.path.join(_VOICE_DIR, name))
    return target


def voice_note_path(pid):
    try:
        uuid.UUID(pid)
    except (ValueError, AttributeError, TypeError):
        return None
    if not os.path.isdir(_VOICE_DIR):
        return None
    for name in os.listdir(_VOICE_DIR):
        stem, ext = os.path.splitext(name)
        if stem == pid and ext in _VOICE_EXTENSIONS:
            path = os.path.join(_VOICE_DIR, name)
            try:
                with open(path, "rb") as f:
                    header = f.read(12)
            except OSError:
                continue
            if _voice_format(header) == ext:
                return path
            os.remove(path)
    return None


def delete_voice_note(pid):
    try:
        uuid.UUID(pid)
    except (ValueError, AttributeError, TypeError):
        return
    if not os.path.isdir(_VOICE_DIR):
        return
    for name in os.listdir(_VOICE_DIR):
        if name.startswith(f"{pid}."):
            os.remove(os.path.join(_VOICE_DIR, name))


def add_person(name, relation, memories, vectors):
    pid = str(uuid.uuid4())
    _add_faces({"person_id": pid, "name": name, "relation": relation, "memories": list(memories)}, vectors)
    return pid

def update_person(pid, name, relation, memories, vectors):
    """Change an existing person's details; new photos are added to the old ones."""
    payload = {"person_id": pid, "name": name, "relation": relation, "memories": list(memories)}
    _set_details(pid, payload)
    if vectors:
        _add_faces(payload, vectors)

def list_people():
    people = {}
    for p in _all_faces():
        d = people.setdefault(p["person_id"], {**copy.deepcopy(p), "photos": 0})
        d["photos"] += 1
    for d in people.values():
        d["voice_note"] = voice_note_path(d["person_id"]) is not None
    return list(people.values())
