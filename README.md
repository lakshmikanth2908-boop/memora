# MEMORA

A cognitive-prosthesis assistant for people with memory loss. Memora recognises the people and
things in the patient's world, recalls the memories a caregiver has saved ("This is Jill, your
sister"), and holds calm, consistent conversations, including when the same question is asked again and again.

```
MEMORA/
├── backend/    FastAPI · MTCNN + FaceNet · Qdrant (local) · Groq (Llama + Whisper)
└── frontend/   React + Vite · /patient (orb avatar, camera, voice) · /caregiver (dashboard)
```

## Run it (two terminals)

**1. Backend**
```bash
cd backend
python3 -m venv venv && source venv/bin/activate      # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env     # set GROQ_API_KEY, CAREGIVER_PASSCODE, and JWT_SECRET (32+ characters)
uvicorn app.main:app --reload --port 8000             # API docs: http://localhost:8000/docs
```

**2. Frontend**
```bash
cd frontend
npm install
npm run dev                                           # http://localhost:5173
```

Use **Chrome** (camera, microphone and speech synthesis all work on `localhost`).

## First-time demo setup
1. Open `/caregiver`, sign in with your passcode.
2. **People → Add a person.** Enroll a teammate with 3 photos and 1–2 memories.
3. **Items → Add an item** (for example, keys → hook by the door).
4. Open `/patient`. Tap **Who is this?** and look at the camera, then tap **Talk** and ask "Where are my keys?".
5. Ask the same question three times, then say "I'm scared", then check **Alerts** on the caregiver side.

## Tuning and safety notes
- `SIM_THRESHOLD` (backend `.env`, default 0.6): raise it if strangers are matched, lower it if known people come back unknown. Test with your own team's faces.
- Below the threshold Memora says it doesn't recognise the person. It never guesses an identity.
- Only face embeddings are stored, not photos. The caregiver can delete any person or item.
- Alerts and chat history live in memory and reset when the server restarts.
- Pick the exact Groq model in `LLM_MODEL` (check the Groq console for current model IDs).

## Test
```bash
cd backend && pytest tests -q     # no torch or API key needed
```

## Ideas if you have time left
YOLO object detection from the camera, a caregiver push notification for alerts, persistent chat history, a daily-routine reminder.
