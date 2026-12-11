"""MTCNN detection + FaceNet (VGGFace2) embedding. Everything loads lazily, so the server
still starts (chat, caregiver pages) even if the face libraries are missing or blocked."""
import io

_mtcnn = _resnet = None

def _load():
    global _mtcnn, _resnet
    if _mtcnn is None:
        from facenet_pytorch import MTCNN, InceptionResnetV1
        _mtcnn = MTCNN(select_largest=True, device="cpu")
        _resnet = InceptionResnetV1(pretrained="vggface2").eval()

def embed(image_bytes: bytes):
    """Return a unit-length 512-d list for the largest face, or None if no face."""
    import numpy as np
    import torch
    from PIL import Image, ImageOps
    _load()
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGB")  # turn phone photos upright
    face = _mtcnn(img)
    if face is None:
        return None
    with torch.no_grad():
        v = _resnet(face.unsqueeze(0))[0].numpy()
    return (v / np.linalg.norm(v)).tolist()
