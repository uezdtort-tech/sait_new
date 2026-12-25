import re, sys, zipfile, shutil, os
path = "/home/z/my-project/download/Conditera-инвентаризация-и-восстановление.docx"
tmp = path + ".tmp"
with zipfile.ZipFile(path) as zin:
    names = zin.namelist()
    items = {n: zin.read(n) for n in names}
# 1) убрать пустой pgNumType (обложка)
doc = items["word/document.xml"].decode("utf-8")
doc = doc.replace("<w:pgNumType/>", "")
# 1b) удалить дубли первой записи внутри поля TOC (hyperlink-вариант, за ним повтор текста в TOC1)
def dedup_toc(m):
    block = m.group(0)
    text = re.search(r'<w:t xml:space="preserve">([^<]+)</w:t>', block)
    if not text:
        return block
    tail = doc[m.end():m.end() + 4000]
    # если сразу после блока есть запись TOC с тем же текстом — первый блок дубликат
    if re.search(r'<w:t>' + re.escape(text.group(1)) + r'</w:t>', tail):
        return ""
    return block
before = doc
doc = re.sub(r'<w:hyperlink w:history="1" w:anchor="_Toc\d+">.*?</w:hyperlink>', dedup_toc, doc, count=1)
print("toc dedup:", "changed" if doc != before else "unchanged")
items["word/document.xml"] = doc.encode("utf-8")
# 2) патч футеров: determine section footer mapping by scanning document.xml order
# footers referenced via r:id in each sectPr; simpler: patch footer XMLs that contain PAGE
footer_files = [n for n in names if re.match(r"word/footer\d+\.xml", n)]
# Отношения: найдём rId → файл
rels = items["word/_rels/document.xml.rels"].decode("utf-8")
rid_to_file = dict(re.findall(r'Id="(rId\d+)"[^>]*Target="(footer\d+\.xml)"', rels))
# порядок sectPr в document.xml: 1=обложка(нет footer), 2=TOC(roman), 3=body(arabic)
sect_footers = re.findall(r'<w:footerReference[^>]*r:id="(rId\d+)"', doc)
order = [rid_to_file.get(r) for r in sect_footers if rid_to_file.get(r)]
print("footer order:", order)
fmts = ["ROMAN", "arabic"]  # TOC-секция → roman; тело → arabic
for i, fname in enumerate(order[:2]):
    key = "word/" + fname
    xml = items[key].decode("utf-8")
    xml2 = re.sub(r'(<w:instrText[^>]*>)\s*PAGE\s*(</w:instrText>)', r'\1 PAGE \\* ' + fmts[i] + r' \\* MERGEFORMAT \2', xml)
    items[key] = xml2.encode("utf-8")
    print(f"patched {fname} -> {fmts[i]}", "changed" if xml != xml2 else "NO CHANGE")
with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
    for n, data in items.items():
        zout.writestr(n, data)
shutil.move(tmp, path)
print("done")
