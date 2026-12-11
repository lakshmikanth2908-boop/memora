# Memora backend

```bash
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # add GROQ_API_KEY, set CAREGIVER_PASSCODE + JWT_SECRET (32+ chars)
uvicorn app.main:app --reload --port 8000     # docs at /docs
pytest tests -q             # smoke test (no torch / Groq key needed)
```

If `facenet-pytorch` conflicts with your torch/numpy versions, install it in a fresh venv with
`pip install facenet-pytorch --no-deps` after installing a recent `torch torchvision` and `numpy<2`.

Tune `SIM_THRESHOLD` (default 0.6) using your own team's faces: raise it if strangers get matched,
lower it if known people come back "unknown".
