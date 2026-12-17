import io
import logging
import fitz
from PIL import Image
import pytesseract
from config import get_settings

logger = logging.getLogger(__name__)


def extract_text_with_ocr(page: fitz.Page) -> str:
    """Render a PyMuPDF page to an image and run Tesseract OCR as fallback."""
    settings = get_settings()
    if settings.tesseract_cmd:
        pytesseract.pytesseract.tesseract_cmd = settings.tesseract_cmd

    pix = page.get_pixmap(matrix=fitz.Matrix(2.0, 2.0), alpha=False)
    image_bytes = pix.tobytes("png")
    with Image.open(io.BytesIO(image_bytes)) as img:
        try:
            text = pytesseract.image_to_string(img)
            return text or ""
        except pytesseract.TesseractNotFoundError:
            logger.warning("Tesseract binary not found; skipping OCR for scanned page.")
            return ""
        except Exception as exc:
            logger.warning("OCR failed for page %s: %s", page.number + 1, exc)
            return ""
