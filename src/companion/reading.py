"""Gets the words out of a document, on this computer and without any service."""

from __future__ import annotations

import csv
import io
import re
import zipfile
from collections.abc import Callable, Iterator
from html.parser import HTMLParser
from pathlib import PurePath

from defusedxml.ElementTree import fromstring

MOST = 200_000  # letters kept of one document
MOST_PAGES = 300
MOST_PART = 30_000_000  # bytes one part of a zipped document may unpack to
MOST_ROWS = 5_000  # of one sheet

# Read as they are. Anything else that turns out to be plain text is read too.
TEXT = {
    ".txt", ".md", ".csv", ".tsv", ".json", ".xml", ".yaml", ".yml", ".toml", ".ini", ".log",
    ".py", ".js", ".ts", ".java", ".c", ".cpp", ".h", ".cs", ".go", ".rs", ".sql", ".sh", ".css",
    ".ics", ".vcf", ".srt",
}  # fmt: skip


class Unreadable(Exception):
    """The words could not be read. The message is shown to the person."""


def read_words(name: str, data: bytes) -> str:
    """The words of a document. Empty when it has none, as with a scan."""
    kind = PurePath(name.lower()).suffix
    act = READERS.get(kind)
    if act is None:
        if (
            kind not in TEXT
            and b"\0" in data[:4000]
            and not data.startswith((b"\xff\xfe", b"\xfe\xff"))
        ):
            raise Unreadable(f"{kind[1:].upper() or 'This kind of'} files can be sent but not read")
        act = _text
    try:
        words = act(data)
    except Unreadable:
        raise
    except Exception as exc:  # each library fails in its own ways on a damaged file
        raise Unreadable("The file is damaged or not what its name says") from exc
    return re.sub(r"\n{3,}", "\n\n", words.replace("\0", "")).strip()[:MOST]


def _text(data: bytes) -> str:
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16", "replace")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", "replace")


def _pdf(data: bytes) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted and not reader.decrypt(""):
        raise Unreadable("The PDF is locked with a password")
    pages = []
    size = 0
    for page in reader.pages[:MOST_PAGES]:
        text = (page.extract_text() or "").strip()
        size += len(text)
        pages.append(text)
        if size > MOST:
            break
    if not any(pages):
        return ""
    return "\n\n".join(f"[Page {i}]\n{text}" for i, text in enumerate(pages, 1) if text)


def scanned_pages(data: bytes, most: int = 3) -> list[bytes]:
    """The first pages of a scanned PDF as JPEG pictures."""
    from pypdf import PdfReader

    found = []
    try:
        for page in PdfReader(io.BytesIO(data)).pages[:most]:
            pictures = [image.image for image in page.images if image.image]
            if not pictures:
                continue
            picture = max(pictures, key=lambda p: p.width * p.height).convert("RGB")
            picture.thumbnail((1600, 1600))
            out = io.BytesIO()
            picture.save(out, "JPEG", quality=85)
            found.append(out.getvalue())
    except Exception:  # a picture in a form nobody here can open
        return found
    return found


def _part(package: zipfile.ZipFile, name: str) -> bytes:
    if package.getinfo(name).file_size > MOST_PART:
        raise Unreadable("The document is too large to read")
    return package.read(name)


def _check(data: bytes) -> None:
    """Stops a small file that unpacks to something enormous before a library opens it."""
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        if sum(info.file_size for info in package.infolist()) > 10 * MOST_PART:
            raise Unreadable("The document is too large to read")


def _docx(data: bytes) -> str:
    from docx import Document
    from docx.table import Table

    _check(data)
    lines = []
    for block in Document(io.BytesIO(data)).iter_inner_content():
        if isinstance(block, Table):
            for row in block.rows:
                lines.append(" | ".join(" ".join(cell.text.split()) for cell in row.cells))
            lines.append("")
        else:
            heading = block.style is not None and (block.style.name or "").startswith("Heading")
            lines.append(f"\n## {block.text}" if heading and block.text else block.text)
    return "\n".join(lines)


def _xlsx(data: bytes) -> str:
    from openpyxl import load_workbook

    _check(data)
    shown = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    # A sheet no spreadsheet program has opened yet has formulas without results.
    typed = load_workbook(io.BytesIO(data), read_only=True)
    lines = []
    for sheet, formulas in zip(shown.worksheets, typed.worksheets, strict=True):
        lines.append(f"\n## Sheet: {sheet.title}")
        rows = zip(
            sheet.iter_rows(values_only=True), formulas.iter_rows(values_only=True), strict=False
        )
        for i, (row, written) in enumerate(rows):
            if i == MOST_ROWS:
                lines.append("(more rows follow)")
                break
            cells = [a if a is not None else b for a, b in zip(row, written, strict=False)]
            lines.append(_row(cells))
    return "\n".join(lines)


def _xls(data: bytes) -> str:
    import xlrd

    book = xlrd.open_workbook(file_contents=data)
    lines = []
    for sheet in book.sheets():
        lines.append(f"\n## Sheet: {sheet.name}")
        lines += [_row(sheet.row_values(i)) for i in range(min(sheet.nrows, MOST_ROWS))]
    return "\n".join(lines)


def _row(cells: list) -> str:
    texts = ["" if cell is None else " ".join(str(cell).split()) for cell in cells]
    while texts and not texts[-1]:
        texts.pop()
    out = io.StringIO()
    csv.writer(out, lineterminator="").writerow(texts)
    return out.getvalue() if texts else ""


def _pptx(data: bytes) -> str:
    from pptx import Presentation

    def words(shapes) -> Iterator[str]:
        for shape in shapes:
            if shape.shape_type == 6:  # a group of shapes
                yield from words(shape.shapes)
            elif shape.has_text_frame:
                yield shape.text_frame.text
            elif getattr(shape, "has_table", False) and shape.has_table:
                yield from (" | ".join(cell.text for cell in row.cells) for row in shape.table.rows)

    _check(data)
    slides = []
    for i, slide in enumerate(Presentation(io.BytesIO(data)).slides, 1):
        lines = [line for line in words(slide.shapes) if line.strip()]
        if slide.has_notes_slide and (notes := slide.notes_slide.notes_text_frame):
            if notes.text.strip():
                lines.append(f"(Notes: {notes.text})")
        slides.append(f"[Slide {i}]\n" + "\n".join(lines))
    return "\n\n".join(slides)


def _open_document(data: bytes) -> str:
    """LibreOffice's own kinds: text, sheets and slides."""
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        root = fromstring(_part(package, "content.xml"))
    lines = []
    for node in root.iter():
        tag = str(node.tag).rpartition("}")[2]
        if tag == "table-row":
            cells = [" ".join("".join(c.itertext()).split()) for c in node]
            if any(cells):
                lines.append(" | ".join(cells).rstrip(" |"))
        elif tag in ("h", "p"):
            lines.append("".join(node.itertext()))
    # What is inside a table came once with its row and again by itself.
    rows = {cell for line in lines if " | " in line for cell in line.split(" | ")}
    return "\n".join(line for line in lines if " | " in line or line not in rows)


class _Page(HTMLParser):
    BREAKS = {"p", "br", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "table"}

    def __init__(self) -> None:
        super().__init__()
        self.words: list[str] = []
        self._hidden = 0

    def handle_starttag(self, tag: str, attrs: object) -> None:
        if tag in ("script", "style"):
            self._hidden += 1
        elif tag in self.BREAKS:
            self.words.append("\n")
        elif tag in ("td", "th"):
            self.words.append(" ")

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style"):
            self._hidden = max(0, self._hidden - 1)

    def handle_data(self, data: str) -> None:
        if not self._hidden:
            self.words.append(re.sub(r"\s+", " ", data))


def _html(data: bytes) -> str:
    page = _Page()
    page.feed(_text(data))
    return "\n".join(line.strip() for line in "".join(page.words).splitlines())


def _epub(data: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        names = [n for n in package.namelist() if n.lower().endswith((".xhtml", ".html", ".htm"))]
        size, parts = 0, []
        for name in names:
            parts.append(_html(_part(package, name)))
            size += len(parts[-1])
            if size > MOST:
                break
    return "\n\n".join(parts)


def _rtf(data: bytes) -> str:
    text = data.decode("latin-1")
    text = re.sub(
        r"\{\\(?:\*|fonttbl|colortbl|stylesheet|info|pict)(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}",
        "",
        text,
    )
    text = re.sub(r"\\u(-?\d+) ?(?:\\'[0-9a-f]{2}|\?)?", lambda m: chr(int(m[1]) % 65536), text)
    text = re.sub(
        r"\\'([0-9a-f]{2})", lambda m: bytes.fromhex(m[1]).decode("cp1252", "replace"), text
    )
    text = re.sub(r"\\(?:par|line|row)\b ?", "\n", text)
    text = re.sub(r"\\(?:tab|cell)\b ?", " ", text)
    return re.sub(r"\\[a-z]+-?\d* ?|[{}]|\\\n", "", text)


def _zip(data: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        names = [i.filename for i in package.infolist() if not i.is_dir()]
    return "This archive holds:\n" + "\n".join(names[:500])


READERS: dict[str, Callable[[bytes], str]] = {
    ".pdf": _pdf,
    ".docx": _docx,
    ".docm": _docx,
    ".xlsx": _xlsx,
    ".xlsm": _xlsx,
    ".xls": _xls,
    ".pptx": _pptx,
    ".odt": _open_document,
    ".ods": _open_document,
    ".odp": _open_document,
    ".html": _html,
    ".htm": _html,
    ".epub": _epub,
    ".rtf": _rtf,
    ".zip": _zip,
}
