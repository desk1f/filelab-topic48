"""Build the final explanatory-note DOCX from its Markdown source.

Usage: python -I scripts/make-note-docx.py docs/EXPLANATORY-NOTE.md \
           docs/Пояснительная_записка_Самонин_Тема_48.docx

Formatting reproduces the accepted course-project sample of the same chair
(structure/composition only, not a claimed GOST): A4, margins 2/2/3/1.5 cm,
Times New Roman 14 pt body, 1.5 line spacing, justified, 1.25 cm first line;
level-1 headings bold 16 pt centered uppercase; level-2 bold numbered;
simple grid tables; TOC with dot leaders and real page numbers (updated in
Word afterwards); page number centered in the footer. Title page composition
follows the accepted sample. Requires python-docx.
"""
import re
import sys
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT, WD_TAB_LEADER
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

SRC_MD, DST = sys.argv[1], sys.argv[2]
FIG_DIR = sys.argv[3] if len(sys.argv) > 3 else "docs"

doc = Document()

# ---- page geometry and base styles -----------------------------------------
sec = doc.sections[0]
sec.page_width = Cm(21.0)
sec.page_height = Cm(29.7)
sec.top_margin = Cm(2.0)
sec.bottom_margin = Cm(2.0)
sec.left_margin = Cm(3.0)
sec.right_margin = Cm(1.5)
sec.footer_distance = Cm(1.25)

normal = doc.styles["Normal"]
normal.font.name = "Times New Roman"
normal.font.size = Pt(14)
normal.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
normal.paragraph_format.line_spacing = 1.5
normal.paragraph_format.space_before = Pt(0)
normal.paragraph_format.space_after = Pt(0)
normal.paragraph_format.first_line_indent = Cm(1.25)
normal.element.rPr.rFonts.set(qn("w:eastAsia"), "Times New Roman")

h1 = doc.styles["Heading 1"]
h1.font.name = "Times New Roman"
h1.font.size = Pt(16)
h1.font.bold = True
h1.font.color.rgb = RGBColor(0, 0, 0)
h1.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
h1.paragraph_format.line_spacing = 1.5
h1.paragraph_format.space_before = Pt(18)
h1.paragraph_format.space_after = Pt(6)
h1.paragraph_format.first_line_indent = Cm(0)
h1.paragraph_format.keep_with_next = True

h2 = doc.styles["Heading 2"]
h2.font.name = "Times New Roman"
h2.font.size = Pt(14)
h2.font.bold = True
h2.font.color.rgb = RGBColor(0, 0, 0)
h2.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.LEFT
h2.paragraph_format.line_spacing = 1.5
h2.paragraph_format.space_before = Pt(10)
h2.paragraph_format.space_after = Pt(3)
h2.paragraph_format.first_line_indent = Cm(1.25)
h2.paragraph_format.keep_with_next = True

for name, size in (("Heading 3", 14), ("Heading 4", 14)):
    st = doc.styles[name]
    st.font.name = "Times New Roman"
    st.font.size = Pt(size)
    st.font.bold = True
    st.font.color.rgb = RGBColor(0, 0, 0)

lb = doc.styles["List Bullet"]
lb.font.name = "Times New Roman"
lb.font.size = Pt(14)
lb.paragraph_format.line_spacing = 1.5
lb.paragraph_format.space_after = Pt(0)
lb.paragraph_format.left_indent = Cm(1.25)
lb.paragraph_format.first_line_indent = Cm(-0.5)
lb.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY

# TOC entry styles: dot leaders to the right margin, real page numbers.
TEXT_WIDTH = Cm(16.5)
for name, indent in (("TOC 1", 0.0), ("TOC 2", 0.75)):
    try:
        st = doc.styles[name]
    except KeyError:
        st = doc.styles.add_style(name, 1)  # WD_STYLE_TYPE.PARAGRAPH
    st.font.name = "Times New Roman"
    st.font.size = Pt(14)
    pf = st.paragraph_format
    pf.line_spacing = 1.5
    pf.space_after = Pt(0)
    pf.first_line_indent = Cm(0)
    pf.left_indent = Cm(indent)
    pf.tab_stops.add_tab_stop(TEXT_WIDTH, WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS)

# ---- footer: centered page number ------------------------------------------
footer_p = sec.footer.paragraphs[0]
footer_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
footer_p.paragraph_format.first_line_indent = Cm(0)
run = footer_p.add_run()
run.font.name = "Times New Roman"
run.font.size = Pt(12)
fld = OxmlElement("w:fldSimple")
fld.set(qn("w:instr"), "PAGE")
r = OxmlElement("w:r")
t = OxmlElement("w:t")
t.text = "1"
r.append(t)
fld.append(r)
footer_p._p.append(fld)

INLINE = re.compile(r"(\*\*[^*]+\*\*|`[^`]+`)")


def add_runs(paragraph, text, base_size=None):
    for part in INLINE.split(text):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**"):
            r = paragraph.add_run(part[2:-2])
            r.bold = True
        elif part.startswith("`") and part.endswith("`"):
            r = paragraph.add_run(part[1:-1])
            r.font.name = "Courier New"
            r.font.size = Pt(base_size or 12)
        else:
            paragraph.add_run(part)
        if base_size:
            for rr in paragraph.runs:
                if rr.font.size is None:
                    rr.font.size = Pt(base_size)


def centered(text, bold=False, size=14, first=0.0, after=0):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.first_line_indent = Cm(first)
    p.paragraph_format.space_after = Pt(after)
    r = p.add_run(text)
    r.bold = bold
    r.font.size = Pt(size)
    r.font.name = "Times New Roman"
    return p


def left_line(text, size=14):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p.paragraph_format.first_line_indent = Cm(0)
    r = p.add_run(text)
    r.font.size = Pt(size)
    r.font.name = "Times New Roman"
    return p


# ---- title page (composition of the accepted sample) -----------------------
centered("Министерство науки и высшего образования Российской Федерации")
centered("САНКТ-ПЕТЕРБУРГСКИЙ ГОСУДАРСТВЕННЫЙ МОРСКОЙ ТЕХНИЧЕСКИЙ УНИВЕРСИТЕТ", bold=True)
centered("Факультет цифровых промышленных технологий")
centered("Кафедра вычислительной техники и информационных технологий")
for _ in range(3):
    centered("")
centered("КУРСОВОЙ ПРОЕКТ", bold=True)
centered("по дисциплине «Операционные среды больших систем»")
centered("Тема № 48 — «Обезличивание связанных таблиц с сохранением ссылок»")
for _ in range(2):
    centered("")
left_line("Выполнил: студент Самонин Артём Максимович")
left_line("группы 20391")
left_line("")
left_line("Проверил: Мальцев Даниил Денисович")
for _ in range(9):
    centered("")
centered("2026")

# ---- contents page ----------------------------------------------------------
og = centered("Оглавление", bold=True, size=16, after=6)
og.paragraph_format.page_break_before = True
p = doc.add_paragraph()
p.paragraph_format.first_line_indent = Cm(0)
r = p.add_run()
fld = OxmlElement("w:fldChar")
fld.set(qn("w:fldCharType"), "begin")
fld.set(qn("w:dirty"), "true")
r._r.append(fld)
r = p.add_run()
instr = OxmlElement("w:instrText")
instr.set(qn("xml:space"), "preserve")
instr.text = ' TOC \\o "1-2" \\h \\z \\u '
r._r.append(instr)
r = p.add_run()
fld = OxmlElement("w:fldChar")
fld.set(qn("w:fldCharType"), "separate")
r._r.append(fld)
r = p.add_run("Оглавление будет обновлено при открытии в Word.")
r = p.add_run()
fld = OxmlElement("w:fldChar")
fld.set(qn("w:fldCharType"), "end")
r._r.append(fld)

# ---- body from Markdown -----------------------------------------------------
# Hard-wrapped Markdown lines are joined into blocks: a blank line or a new
# structural marker ends a paragraph/list item.
raw = open(SRC_MD, encoding="utf-8").read().split("\n")
blocks = []
cur = None
SPECIAL = re.compile(r"^(#{1,3}\s|!\[|\*\*Таблица\s|```|\||[-*]\s|>\s|\d+\.\s)")
for line in raw:
    if not line.strip():
        if cur:
            blocks.append(cur)
            cur = None
        continue
    if SPECIAL.match(line) or line.startswith("```"):
        if cur:
            blocks.append(cur)
        cur = [line]
        if line.startswith("```"):
            # code fence: consume until closing fence
            pass
        continue
    if cur is None:
        cur = [line]
    else:
        cur.append(line)
if cur:
    blocks.append(cur)

# merge code fences and consecutive table rows into single blocks
merged = []
in_fence = False
for b in blocks:
    if b[0].startswith("```"):
        if not in_fence:
            merged.append(b)
            in_fence = True
        else:
            merged[-1].extend(b)
            in_fence = False
        continue
    if in_fence:
        merged[-1].extend(b)
        continue
    if b[0].startswith("|") and merged and merged[-1][0].startswith("|"):
        merged[-1].extend(b)
        continue
    merged.append(b)
blocks = merged

table_no = 0
fig_no = 0
first_h1 = True


def flush_table():
    global table_buf, table_no
    if not table_buf:
        return
    rows = [[c.strip() for c in r.strip().strip("|").split("|")] for r in table_buf]
    rows = [r for r in rows if not all(re.fullmatch(r":?-{2,}:?", c or "---") for c in r)]
    table_buf = []
    if not rows:
        return
    table_no += 1
    t = doc.add_table(rows=len(rows), cols=len(rows[0]))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    for ri, row in enumerate(rows):
        tr = t.rows[ri]._tr
        trPr = tr.get_or_add_trPr()
        cant = OxmlElement("w:cantSplit")
        trPr.append(cant)
        for ci, cell in enumerate(row):
            if ci >= len(t.rows[ri].cells):
                continue
            cp = t.rows[ri].cells[ci].paragraphs[0]
            cp.paragraph_format.first_line_indent = Cm(0)
            cp.paragraph_format.line_spacing = 1.0
            cp.paragraph_format.space_after = Pt(0)
            cp.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.LEFT
            add_runs(cp, cell, base_size=10)
            if ri == 0:
                for rr in cp.runs:
                    rr.bold = True
            # keep the whole table on one page (no split tables)
            if ri < len(rows) - 1:
                cp.paragraph_format.keep_with_next = True
    after = doc.add_paragraph()
    after.paragraph_format.first_line_indent = Cm(0)
    after.paragraph_format.space_after = Pt(0)
    after.paragraph_format.line_spacing = 1.0
    after.add_run().font.size = Pt(4)


for block in blocks:
    first = block[0]
    joined = " ".join(l.strip() for l in block)
    if first.startswith("```"):
        p = doc.add_paragraph()
        p.paragraph_format.first_line_indent = Cm(0)
        p.paragraph_format.line_spacing = 1.0
        p.paragraph_format.space_after = Pt(6)
        p.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p.paragraph_format.keep_together = True
        r = p.add_run("\n".join(block[1:-1]))
        r.font.name = "Courier New"
        r.font.size = Pt(10)
        continue
    if first.startswith("|"):
        table_buf = block
        flush_table()
        continue
    if first.startswith("# "):
        continue  # document title lives on the title page
    m = re.match(r"^(#{2,3})\s+(.*)$", first)
    if m:
        level = len(m.group(1))
        p = doc.add_paragraph(m.group(2), style="Heading 1" if level == 2 else "Heading 2")
        if level == 2 and first_h1:
            p.paragraph_format.page_break_before = True
            first_h1 = False
        continue
    m = re.match(r"^!\[([^\]]*)\]\(([^)]+)\)\s*$", first)
    if m:
        alt, src = m.group(1), m.group(2)
        fig_no += 1
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.first_line_indent = Cm(0)
        p.paragraph_format.space_before = Pt(6)
        p.paragraph_format.keep_with_next = True
        p.add_run().add_picture(src if src.startswith("/") else f"{FIG_DIR}/{src}", width=Cm(16.0))
        cap = doc.add_paragraph()
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        cap.paragraph_format.first_line_indent = Cm(0)
        cap.paragraph_format.space_after = Pt(6)
        r = cap.add_run(alt)
        r.font.size = Pt(12)
        r.font.name = "Times New Roman"
        continue
    m = re.match(r"^\*\*(Таблица\s+\d+\s+—[^*]*)\*\*\s*$", first)
    if m:
        cap = doc.add_paragraph()
        cap.paragraph_format.first_line_indent = Cm(0)
        cap.paragraph_format.space_before = Pt(6)
        cap.paragraph_format.space_after = Pt(3)
        cap.paragraph_format.keep_with_next = True
        cap.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.LEFT
        r = cap.add_run(m.group(1))
        r.bold = True
        r.font.size = Pt(14)
        r.font.name = "Times New Roman"
        continue
    if first.startswith("> "):
        p = doc.add_paragraph()
        r = p.add_run(joined[2:])
        r.italic = True
        continue
    if re.match(r"^[-*]\s+", first):
        p = doc.add_paragraph(style="List Bullet")
        add_runs(p, re.sub(r"^[-*]\s+", "", joined))
        continue
    p = doc.add_paragraph()
    if re.match(r"^\d+\.\s", first):
        # bibliography entries: left-aligned, URLs must not stretch spaces
        p.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.LEFT
    add_runs(p, joined)

doc.save(DST)
print(f"DOCX written: {DST} (tables={table_no}, figures={fig_no})")
if table_no != 8 or fig_no != 2:
    print(f"WARNING: expected 8 tables / 2 figures, got {table_no}/{fig_no}")
