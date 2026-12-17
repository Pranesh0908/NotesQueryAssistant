from dataclasses import dataclass
from pathlib import Path
import fitz
from ocr import extract_text_with_ocr


@dataclass(frozen=True)
class PageContent:
    page: int
    text: str
    used_ocr: bool = False


def extract_pdf_pages(file_path: str) -> tuple[int, list[PageContent]]:
    """Extract text per page with PyMuPDF and fall back to Tesseract OCR when empty."""
    path = Path(file_path)
    if not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    pages: list[PageContent] = []
    with fitz.open(path) as doc:
        if doc.needs_pass:
            raise ValueError("Password-protected PDFs are not supported.")

        page_count = len(doc)
        for index in range(page_count):
            page = doc.load_page(index)
            text = page.get_text("text") or ""
            used_ocr = False

            if not text.strip():
                text = extract_text_with_ocr(page)
                used_ocr = bool(text.strip())

            pages.append(
                PageContent(
                    page=index + 1,
                    text=text,
                    used_ocr=used_ocr,
                )
            )

    return page_count, pages
