"""Build an editable DOCX draft of the explanatory note from its Markdown source.

Usage: python -I scripts/make-note-docx.py docs/EXPLANATORY-NOTE.md docs/EXPLANATORY-NOTE.docx
Technical draft only: no invented GOST/title-page formatting. Requires python-docx.
"""
import re
import sys
from docx import Document
from docx.shared import Pt, Cm
from docx.enum.text import WD_ALIGN_PARAGRAPH

src, dst = sys.argv[1], sys.argv[2]
doc = Document()

# Neutral draft geometry (NOT a claimed GOST): A4, 2 cm margins, 12 pt body.
for section in doc.sections:
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(2.0)
    section.bottom_margin = Cm(2.0)
    section.left_margin = Cm(2.0)
    section.right_margin = Cm(2.0)
style = doc.styles["Normal"]
style.font.name = "Times New Roman"
style.font.size = Pt(12)

INLINE = re.compile(r"(\*\*[^*]+\*\*|`[^`]+`)")


def add_runs(paragraph, text):
    for part in INLINE.split(text):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**"):
            run = paragraph.add_run(part[2:-2])
            run.bold = True
        elif part.startswith("`") and part.endswith("`"):
            run = paragraph.add_run(part[1:-1])
            run.font.name = "Consolas"
            run.font.size = Pt(10)
        else:
            paragraph.add_run(part)


lines = open(src, encoding="utf-8").read().split("\n")
i = 0
in_code = False
code_buf = []
table_buf = []


def flush_table():
    global table_buf
    if not table_buf:
        return
    rows = [[c.strip() for c in r.strip().strip("|").split("|")] for r in table_buf]
    rows = [r for r in rows if not all(re.fullmatch(r":?-{2,}:?", c or "---") for c in r)]
    if rows:
        t = doc.add_table(rows=len(rows), cols=len(rows[0]))
        t.style = "Table Grid"
        for ri, row in enumerate(rows):
            for ci, cell in enumerate(row):
                if ci < len(t.rows[ri].cells):
                    add_runs(t.rows[ri].cells[ci].paragraphs[0], cell)
    table_buf = []


while i < len(lines):
    line = lines[i]
    if line.startswith("```"):
        if in_code:
            p = doc.add_paragraph()
            run = p.add_run("\n".join(code_buf))
            run.font.name = "Consolas"
            run.font.size = Pt(9)
            code_buf = []
            in_code = False
        else:
            flush_table()
            in_code = True
        i += 1
        continue
    if in_code:
        code_buf.append(line)
        i += 1
        continue
    if line.strip().startswith("|"):
        table_buf.append(line)
        i += 1
        continue
    flush_table()
    if not line.strip():
        i += 1
        continue
    m = re.match(r"^(#{1,4})\s+(.*)$", line)
    if m:
        level = len(m.group(1))
        text = m.group(2)
        if level == 1:
            p = doc.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            run = p.add_run(text)
            run.bold = True
            run.font.size = Pt(14)
        else:
            doc.add_heading(text, level=min(level - 1, 3))
        i += 1
        continue
    if line.startswith("> "):
        p = doc.add_paragraph()
        run = p.add_run(line[2:])
        run.italic = True
        i += 1
        continue
    if re.match(r"^[-*]\s+", line):
        p = doc.add_paragraph(style="List Bullet")
        add_runs(p, re.sub(r"^[-*]\s+", "", line))
        i += 1
        continue
    if re.match(r"^\d+\.\s+", line):
        p = doc.add_paragraph(style="List Number")
        add_runs(p, re.sub(r"^\d+\.\s+", "", line))
        i += 1
        continue
    p = doc.add_paragraph()
    add_runs(p, line)
    i += 1
flush_table()

doc.save(dst)
print(f"DOCX draft written: {dst}")
