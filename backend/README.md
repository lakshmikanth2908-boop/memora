# Memora backend

```bash
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # add GROQ_API_KEY, set CAREGIVER_PASSCODE + JWT_SECRET (32+ chars)
uvicorn app.main:app --reload --port 8000     # docs at /docs
pytest tests -q             # smoke test (no Groq key needed)
```

Face recognition uses OpenCV's lightweight Haar detector and a 512-value face descriptor, so it
does not require a large PyTorch model download.

Tune `SIM_THRESHOLD` (default 0.6) using your own team's faces: raise it if strangers get matched,
lower it if known people come back "unknown".
