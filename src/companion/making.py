"""Turns what a model wrote into a real file: PDF, Word, Excel, PowerPoint and plain ones.

The model writes simple Markdown, or CSV for sheets, because every model can. The files are built
here, on this computer, so no service sees them and nothing has a limit.
"""

from __future__ import annotations

import csv
import html
import io
import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path, PurePath
from typing import Literal

FONTS = Path(__file__).parent / "fonts"
GREEN = (0x17, 0x8A, 0x4C)
MOST_NAME = 80


class CannotMake(Exception):
    """No file could be made of it. The message is shown to the person."""


@dataclass
class Block:
    kind: Literal["heading", "text", "bullet", "number", "code", "table", "line"]
    text: str = ""
    level: int = 1
    rows: list[list[str]] = field(default_factory=list)


# ---- Reading what the model wrote ----


def unfence(source: str) -> str:
    """Without the ``` around it, and without what a model says before and after."""
    match = re.search(r"^```[^\n]*\n(.*?)\n?^```\s*$", source.strip(), re.S | re.M)
    whole = match and len(match[1]) > len(source) / 2
    return (match[1] if whole else source).strip("\n")


def _cells(line: str) -> list[str]:
    line = line.strip().removeprefix("|")
    line = line[:-1] if line.endswith("|") and not line.endswith("\\|") else line
    return [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", line)]


def blocks(source: str) -> list[Block]:
    found: list[Block] = []
    lines = source.splitlines()
    i = 0
    joined = False  # whether the next line belongs to the paragraph before it
    while i < len(lines):
        line = lines[i]
        bare = line.strip()
        i += 1
        was, joined = joined, False
        if bare.startswith("```"):
            code = []
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code.append(lines[i])
                i += 1
            i += 1
            found.append(Block("code", "\n".join(code)))
        elif match := re.match(r"(#{1,6})\s+(.+?)\s*#*$", bare):
            found.append(Block("heading", match[2], min(3, len(match[1]))))
        elif re.fullmatch(r"([-*_])(\s*\1){2,}", bare):
            found.append(Block("line"))
        elif (
            "|" in bare
            and i < len(lines)
            and re.fullmatch(r"\s*\|?[\s:|-]*-[\s:|-]*\|?\s*", lines[i])
        ):
            rows = [_cells(bare)]
            i += 1
            while i < len(lines) and "|" in lines[i]:
                rows.append(_cells(lines[i]))
                i += 1
            width = max(len(row) for row in rows)
            found.append(Block("table", rows=[row + [""] * (width - len(row)) for row in rows]))
        elif match := re.match(r"(\s*)(?:[-*+•]|(\d+)[.)])\s+(.+)", line):
            level = min(3, 1 + len(match[1].expandtabs(2)) // 2)
            found.append(Block("number" if match[2] else "bullet", match[3].strip(), level))
        elif bare:
            text = bare.removeprefix(">").strip()
            if was and found:
                found[-1].text += f" {text}"
            else:
                found.append(Block("text", text))
            joined = not line.endswith("  ")
    return found


MARKS = re.compile(r"\*\*(.+?)\*\*|(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])|`([^`]+)`")


def runs(text: str) -> list[tuple[str, str]]:
    """The text in pieces, each "", "bold", "italic" or "code". Links become their words."""
    text = re.sub(r"!?\[([^\]]+)\]\((https?://[^)\s]+)\)", r"\1 (\2)", text)
    pieces, at = [], 0
    for match in MARKS.finditer(text):
        pieces.append((text[at : match.start()], ""))
        style = "bold" if match[1] else "italic" if match[2] else "code"
        pieces.append((match[1] or match[2] or match[3], style))
        at = match.end()
    pieces.append((text[at:], ""))
    return [(words, style) for words, style in pieces if words]


def flat(text: str) -> str:
    return "".join(words for words, _ in runs(text))


# ---- Files with a layout ----


def _pdf(title: str, source: str) -> bytes:
    from fpdf import FPDF
    from fpdf.fonts import FontFace

    class Paper(FPDF):
        def footer(self) -> None:
            self.set_y(-14)
            self.set_font("Noto", size=8)
            self.set_text_color(120)
            self.cell(0, 6, f"{self.page_no()}", align="C")

    pdf = Paper()
    pdf.set_margin(20)
    pdf.set_auto_page_break(True, 20)
    pdf.set_title(title)
    for family, stem in (("Noto", "NotoSans"), ("Deva", "NotoSansDevanagari")):
        pdf.add_font(family, "", FONTS / f"{stem}-Regular.ttf")
        pdf.add_font(family, "B", FONTS / f"{stem}-Bold.ttf")
    pdf.set_fallback_fonts(["Deva"], exact_match=False)
    pdf.set_text_shaping(True)
    pdf.add_page()

    known = set(pdf.fonts["noto"].cmap) | set(pdf.fonts["deva"].cmap)

    def clean(text: str) -> str:
        # Joiners shape Hindi letters. Emoji and other letters the fonts lack would be empty boxes.
        return "".join(c for c in text if ord(c) in known or c in "\n\u200c\u200d")

    def write(text: str, size: float, bold: bool = False) -> None:
        for words, style in runs(text):
            pdf.set_font("Noto", "B" if bold or style == "bold" else "", size)
            pdf.write(size * 0.56, clean(words))
        pdf.ln(size * 0.56)

    number = 0
    for block in blocks(source):
        number = number + 1 if block.kind == "number" else 0 if block.kind != "bullet" else number
        pdf.set_text_color(25)
        if block.kind == "heading":
            size = {1: 20, 2: 15, 3: 12.5}[block.level]
            if pdf.will_page_break(size * 1.6):  # never a heading alone at the bottom
                pdf.add_page()
            elif pdf.get_y() > 25:
                pdf.ln(4)
            pdf.set_text_color(*(GREEN if block.level < 3 else (25, 25, 25)))
            write(block.text, size, bold=True)
            pdf.ln(1.5)
        elif block.kind in ("bullet", "number"):
            left = 20 + 6 * (block.level - 1)
            pdf.set_x(left)
            pdf.set_font("Noto", size=11)
            pdf.cell(6, 6.16, f"{number}." if block.kind == "number" else "•")
            pdf.set_left_margin(left + (8 if block.kind == "number" else 6))
            write(block.text, 11)
            pdf.set_left_margin(20)
            pdf.ln(0.8)
        elif block.kind == "code":
            pdf.set_font("Noto", size=9)
            pdf.set_fill_color(243)
            pdf.multi_cell(0, 5, clean(block.text) or " ", fill=True, new_x="LMARGIN", new_y="NEXT")
            pdf.ln(2)
        elif block.kind == "table":
            pdf.set_font("Noto", size=9.5)
            pdf.set_draw_color(205)
            head = FontFace(emphasis="BOLD", color=255, fill_color=GREEN)
            widths = [
                max(6, min(40, max(len(flat(row[c])) for row in block.rows)))
                for c in range(len(block.rows[0]))
            ]
            with pdf.table(
                headings_style=head, col_widths=widths, line_height=6, text_align="LEFT", padding=1
            ) as table:
                for row in block.rows:
                    table.row([clean(flat(cell)) for cell in row])
            pdf.ln(4)
        elif block.kind == "line":
            pdf.set_draw_color(205)
            pdf.line(20, pdf.get_y() + 2, pdf.w - 20, pdf.get_y() + 2)
            pdf.ln(5)
        else:
            write(block.text, 11)
            pdf.ln(2.5)
    return bytes(pdf.output())


def _docx(title: str, source: str) -> bytes:
    from docx import Document
    from docx.shared import Pt, RGBColor

    paper = Document()
    paper.core_properties.title = title
    paper.core_properties.author = "TalkVerse"
    paper.styles["Normal"].font.name = "Calibri"
    paper.styles["Normal"].font.size = Pt(11)
    for level in (1, 2, 3):
        paper.styles[f"Heading {level}"].font.color.rgb = RGBColor(*GREEN)

    def fill(paragraph, text: str) -> None:
        for words, style in runs(_xml(text)):
            run = paragraph.add_run(words)
            run.bold = style == "bold" or None
            run.italic = style == "italic" or None
            if style == "code":
                run.font.name = "Consolas"

    numbers = 0
    for block in blocks(source):
        numbers = (
            numbers + 1 if block.kind == "number" else 0 if block.kind != "bullet" else numbers
        )
        if block.kind == "heading":
            paper.add_heading(_xml(flat(block.text)), block.level)
        elif block.kind == "bullet":
            fill(
                paper.add_paragraph(
                    style=f"List Bullet{f' {block.level}' if block.level > 1 else ''}"
                ),
                block.text,
            )
        elif block.kind == "number":
            # Word's own numbering would run on from one list to the next.
            paragraph = paper.add_paragraph()
            paragraph.paragraph_format.left_indent = Pt(18 * block.level)
            paragraph.paragraph_format.first_line_indent = Pt(-18)
            paragraph.paragraph_format.tab_stops.add_tab_stop(Pt(18 * block.level))
            fill(paragraph, f"{numbers}.\t{block.text}")
        elif block.kind == "code":
            run = paper.add_paragraph().add_run(_xml(block.text))
            run.font.name, run.font.size = "Consolas", Pt(9.5)
        elif block.kind == "table":
            table = paper.add_table(0, len(block.rows[0]), "Light Grid Accent 3")
            for row in block.rows:
                for cell, text in zip(table.add_row().cells, row, strict=True):
                    fill(cell.paragraphs[0], text)
            paper.add_paragraph()
        elif block.kind == "text":
            fill(paper.add_paragraph(), block.text)
    return _saved(paper)


def _xml(text: str) -> str:
    """Without the signs that Office files cannot hold."""
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", text)


def _saved(document) -> bytes:
    out = io.BytesIO()
    document.save(out)
    return out.getvalue()


def slides(source: str) -> list[tuple[str, list[Block]]]:
    """Each heading starts a slide. Long ones go on on the next."""
    found: list[tuple[str, list[Block]]] = []
    for block in blocks(source):
        if block.kind == "line":
            continue
        if block.kind == "heading" and block.level < 3:
            found.append((flat(block.text), []))
            continue
        if not found:
            found.append(("", []))
        title, body = found[-1]
        used = sum(1 + len(b.text) // 75 for b in body)
        full = body and (used >= 8 or block.kind == "table" or body[-1].kind == "table")
        if full:
            found.append((title, []))
        found[-1][1].append(block)
    return found


def _pptx(title: str, source: str) -> bytes:
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.util import Inches, Pt

    show = Presentation()
    show.core_properties.title = title
    show.slide_width, show.slide_height = Inches(13.333), Inches(7.5)
    green, ink = RGBColor(*GREEN), RGBColor(0x1D, 0x1F, 0x1F)
    for i, (heading, body) in enumerate(slides(source)):
        # "Title Only" keeps a real title, which outlines and screen readers use.
        slide = show.slides.add_slide(show.slide_layouts[5])
        first = (
            i == 0 and sum(len(b.text) for b in body) < 200 and all(b.kind == "text" for b in body)
        )
        bar = slide.shapes.add_shape(1, 0, 0, Inches(0.35), show.slide_height)
        bar.fill.solid()
        bar.fill.fore_color.rgb = green
        bar.line.fill.background()
        head = slide.shapes.title
        head.left, head.width = Inches(0.95), Inches(11.4)
        head.top, head.height = (Inches(2.3), Inches(1.6)) if first else (Inches(0.45), Inches(1.1))
        head.text_frame.word_wrap = True
        head.text_frame.text = _xml(heading or title)
        line = head.text_frame.paragraphs[0]
        line.alignment = 1  # left
        line.font.size, line.font.bold = Pt(44 if first else 32), True
        line.font.color.rgb = green
        if body and body[0].kind == "table":
            rows = body[0].rows[:14]
            frame = slide.shapes.add_table(
                len(rows),
                len(rows[0]),
                Inches(0.95),
                Inches(1.8),
                Inches(11.4),
                Inches(0.42 * len(rows)),
            )
            for r, row in enumerate(rows):
                for c, text in enumerate(row):
                    cell = frame.table.cell(r, c)
                    cell.text = _xml(flat(text))
                    cell.text_frame.paragraphs[0].font.size = Pt(15)
                    if r == 0:
                        cell.fill.solid()
                        cell.fill.fore_color.rgb = green
            continue
        if not body:
            continue
        box = slide.shapes.add_textbox(
            Inches(0.95), Inches(4 if first else 1.75), Inches(11.4), Inches(1.6 if first else 5.2)
        )
        box.text_frame.word_wrap = True
        number = 0
        for n, block in enumerate(body):
            number = number + 1 if block.kind == "number" else 0
            line = box.text_frame.paragraphs[0] if n == 0 else box.text_frame.add_paragraph()
            sign = {"bullet": "•  ", "number": f"{number}.  "}.get(block.kind, "")
            line.space_after = Pt(9)
            line.level = block.level - 1 if sign else 0
            for words, style in [(sign, ""), *runs(_xml(block.text))]:
                run = line.add_run()
                run.text = words
                run.font.size = Pt(20 if block.level == 1 else 17)
                run.font.bold = style == "bold" or block.kind == "heading"
                run.font.italic = style == "italic"
                run.font.color.rgb = ink
    return _saved(show)


# ---- Sheets ----

# A formula may only reckon with cells. Others can fetch from the internet or start programs.
RECKONS = {
    "SUM",
    "AVERAGE",
    "MIN",
    "MAX",
    "COUNT",
    "COUNTA",
    "ROUND",
    "IF",
    "SUMIF",
    "COUNTIF",
    "ABS",
}


def safe_formula(text: str) -> bool:
    bare = re.sub(r'"[^"]*"', "", text)
    if not re.fullmatch(r"=[A-Za-z0-9:+\-*/^().,%\s$<>=&]+", bare):
        return False
    return {name.upper() for name in re.findall(r"([A-Za-z][A-Za-z0-9.]*)\s*\(", bare)} <= RECKONS


def sheets(source: str) -> list[tuple[str, list[list[str]]]]:
    """CSV, with a line "## Sheet: name" before each sheet when there are several."""
    found: list[tuple[str, list[str]]] = [("Sheet1", [])]
    for line in source.splitlines():
        if match := re.match(r"#+\s*(?:Sheet:\s*)?(.+)", line):
            found.append((match[1].strip(), []))
        elif line.strip() and not line.startswith("```"):
            found[-1][1].append(line)
    out = []
    for name, lines in found:
        if not lines:
            continue
        if all("|" in line for line in lines):  # some models write a table instead
            rows = [_cells(line) for line in lines if not re.fullmatch(r"[\s|:-]+", line)]
        else:
            rows = list(csv.reader(lines, skipinitialspace=True))
        out.append((name, rows))
    if not out:
        raise CannotMake("The sheet came out empty")
    return out


def _value(text: str) -> str | int | float:
    text = text.strip()
    if re.fullmatch(r"-?(0|[1-9]\d{0,14})", text):
        return int(text)
    if re.fullmatch(r"-?(0|[1-9]\d{0,14})\.\d{1,10}", text):
        return float(text)
    return _xml(text)


def _xlsx(title: str, source: str) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    book = Workbook()
    book.remove(book.active)
    book.properties.title = title
    for name, rows in sheets(source):
        sheet = book.create_sheet(
            re.sub(r"[\[\]:*?/\\]", " ", _xml(name)).strip(" '")[:31] or "Sheet"
        )
        for r, row in enumerate(rows, 1):
            for c, text in enumerate(row, 1):
                cell = sheet.cell(r, c)
                cell.value = _value(text)
                if (
                    isinstance(cell.value, str)
                    and cell.value.startswith("=")
                    and not safe_formula(cell.value)
                ):
                    cell.data_type = "s"
                if r == 1:
                    cell.font = Font(bold=True, color="FFFFFF")
                    cell.fill = PatternFill("solid", fgColor="{:02X}{:02X}{:02X}".format(*GREEN))
                cell.alignment = Alignment(vertical="top", wrap_text=len(text) > 40)
        for c in range(1, max(map(len, rows)) + 1):
            longest = max(len(row[c - 1]) if c <= len(row) else 0 for row in rows)
            sheet.column_dimensions[get_column_letter(c)].width = max(9, min(45, longest + 3))
        sheet.freeze_panes = "A2"
    return _saved(book)


def _csv(_: str, source: str) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out)
    for _name, rows in sheets(source):
        for row in rows:
            # Excel would run these when it opens the file.
            writer.writerow(
                f"'{c}"
                if c[:1] in "=+-@" and c and isinstance(_value(c), str) and not safe_formula(c)
                else c
                for c in row
            )
    return out.getvalue().encode("utf-8-sig")  # so that Excel reads every letter


# ---- Plain ones ----


def _html(title: str, source: str) -> bytes:
    def inline(text: str) -> str:
        tags = {"bold": "strong", "italic": "em", "code": "code"}
        return "".join(
            f"<{tags[s]}>{html.escape(w)}</{tags[s]}>" if s else html.escape(w)
            for w, s in runs(text)
        )

    parts, number, open_list = [], 0, False
    for block in blocks(source):
        number = number + 1 if block.kind == "number" else 0
        inside = block.kind in ("bullet", "number")
        if inside != open_list:
            parts.append("<ul>" if inside else "</ul>")
            open_list = inside
        if block.kind == "heading":
            parts.append(f"<h{block.level}>{inline(block.text)}</h{block.level}>")
        elif inside:
            sign = f' style="list-style:none">{number}. ' if number else ">"
            parts.append(f"<li{sign}{inline(block.text)}</li>")
        elif block.kind == "code":
            parts.append(f"<pre>{html.escape(block.text)}</pre>")
        elif block.kind == "table":
            head, *rest = [
                "".join(
                    f"<{{0}}>{inline(c).replace('{', '{{').replace('}', '}}')}</{{0}}>" for c in row
                )
                for row in block.rows
            ]
            parts.append(
                "<table><tr>"
                + head.format("th")
                + "</tr>"
                + "".join(f"<tr>{r.format('td')}</tr>" for r in rest)
                + "</table>"
            )
        elif block.kind == "line":
            parts.append("<hr>")
        else:
            parts.append(f"<p>{inline(block.text)}</p>")
    if open_list:
        parts.append("</ul>")
    style = (
        "body{font:17px/1.6 system-ui,sans-serif;max-width:44rem;margin:3rem auto;"
        "padding:0 1.2rem;color:#1d1f1f}"
        "h1,h2{color:#178a4c}table{border-collapse:collapse}td,th{border:1px solid #ccc;"
        "padding:.4rem .7rem;text-align:left}pre{background:#f3f3f3;padding:1rem;overflow-x:auto}"
    )
    page = (
        f'<!doctype html><html><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width">'
        f"<title>{html.escape(title)}</title><style>{style}</style></head>"
        f"<body>{''.join(parts)}</body></html>"
    )
    return page.encode()


def _json(_: str, source: str) -> bytes:
    try:
        return json.dumps(json.loads(source), ensure_ascii=False, indent=2).encode()
    except ValueError:
        raise CannotMake("The JSON came out broken") from None


def _plain(_: str, source: str) -> bytes:
    return source.encode() + b"\n"


# Each kind: what makes it, and what the model has to write for it.
MARKDOWN = (
    "Markdown: # for the title, ## for sections, - for bullets, 1. for steps, **bold**, and "
    "| tables | where they help."
)
CSV = (
    "CSV only: the first row has the column names, a comma between cells, quotes around a cell "
    "that has a comma in it. Plain numbers without units or thousands separators. Totals as "
    'formulas such as =SUM(B2:B9). For several sheets put a line "## Sheet: name" before each.'
)
SLIDES = (
    "Markdown for slides: # for the title slide with one line under it, then ## for each slide "
    "with three to five short bullets. Six to ten slides."
)
RAW = "Only what belongs in the file, complete and working, with nothing before or after it."
KINDS: dict[str, tuple[Callable[[str, str], bytes], str]] = {
    "pdf": (_pdf, MARKDOWN),
    "docx": (_docx, MARKDOWN),
    "pptx": (_pptx, SLIDES),
    "xlsx": (_xlsx, CSV),
    "csv": (_csv, CSV.partition(" For several")[0]),
    "html": (_html, MARKDOWN),
    "md": (_plain, MARKDOWN),
    "txt": (_plain, "Plain text without any markup."),
    "json": (_json, RAW),
    **dict.fromkeys(
        ("py", "js", "css", "java", "c", "cpp", "sql", "sh", "xml", "yaml", "ics", "srt"),
        (_plain, RAW),
    ),
}
OTHER_NAMES = {
    "doc": "docx",
    "word": "docx",
    "xls": "xlsx",
    "excel": "xlsx",
    "ppt": "pptx",
    "powerpoint": "pptx",
    "htm": "html",
    "text": "txt",
    "markdown": "md",
    "yml": "yaml",
}


def tidy_name(name: str) -> tuple[str, str]:
    """A safe file name and its kind. Something without a known ending becomes a PDF."""
    path = PurePath(re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", name).strip(" ."))
    kind = path.suffix[1:].lower()
    kind = OTHER_NAMES.get(kind, kind)
    stem = path.stem if kind in KINDS else str(path)
    kind = kind if kind in KINDS else "pdf"
    stem = " ".join(stem.split())[:MOST_NAME].strip(" .") or "document"
    return f"{stem}.{kind}", kind


def make(name: str, source: str) -> bytes:
    """Builds the file. `name` must come from tidy_name."""
    path = PurePath(name)
    source = unfence(source)
    if not source.strip():
        raise CannotMake("The document came out empty")
    title = re.sub(r"[-_]+", " ", path.stem)
    try:
        return KINDS[path.suffix[1:]][0](title, source)
    except CannotMake:
        raise
    except Exception as exc:  # something in the text that a library could not lay out
        raise CannotMake("The document could not be put together") from exc
