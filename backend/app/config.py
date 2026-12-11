import os
from dotenv import load_dotenv
load_dotenv()

def _f(k, d): return os.getenv(k, d)

GROQ_API_KEY = _f("GROQ_API_KEY", "")
LLM_MODEL = _f("LLM_MODEL", "openai/gpt-oss-120b")
LLM_FALLBACKS = [m.strip() for m in _f("LLM_FALLBACKS", "openai/gpt-oss-20b").split(",") if m.strip()]
STT_MODEL = _f("STT_MODEL", "whisper-large-v3-turbo")
QDRANT_MODE = _f("QDRANT_MODE", "local")
QDRANT_PATH = _f("QDRANT_PATH", "qdrant_storage")
QDRANT_URL = _f("QDRANT_URL", "")
QDRANT_API_KEY = _f("QDRANT_API_KEY", "")
PATIENT_NAME = _f("PATIENT_NAME", "Dolu")
PATIENT_HOME = _f("PATIENT_HOME", "Ballari")
TIMEZONE = _f("TIMEZONE", "Asia/Kolkata")
CAREGIVER_PASSCODE = _f("CAREGIVER_PASSCODE", "change-me")
JWT_SECRET = _f("JWT_SECRET", "change-me-too")
SIM_THRESHOLD = float(_f("SIM_THRESHOLD", "0.6"))
