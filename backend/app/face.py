"""Lightweight face detection and embedding for small Render instances."""
import io

_detector = None

def _load():
    global _detector
    if _detector is None:
        import cv2
        cascade = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        _detector = cv2.CascadeClassifier(cascade)
        if _detector.empty():
            raise RuntimeError("OpenCV face detector could not be loaded.")

def embed(image_bytes: bytes):
    """Return a unit-length 512-d descriptor for the largest face."""
    import cv2
    import numpy as np
    from PIL import Image, ImageOps
    _load()
    image = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGB")
    pixels = np.asarray(image)
    gray = cv2.cvtColor(pixels, cv2.COLOR_RGB2GRAY)
    faces = _detector.detectMultiScale(
        gray, scaleFactor=1.1, minNeighbors=5, minSize=(60, 60))
    if len(faces) == 0:
        return None
    x, y, w, h = max(faces, key=lambda f: f[2] * f[3])
    crop = gray[y:y + h, x:x + w]
    crop = cv2.resize(crop, (32, 16), interpolation=cv2.INTER_AREA)
    crop = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(4, 4)).apply(crop)
    descriptor = cv2.dct(crop.astype(np.float32) / 255.0).reshape(-1)
    descriptor[0] = 0.0
    norm = np.linalg.norm(descriptor)
    if norm == 0:
        return None
    return (descriptor / norm).tolist()
