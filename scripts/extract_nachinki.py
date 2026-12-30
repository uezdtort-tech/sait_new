import openpyxl, json
wb = openpyxl.load_workbook('/home/z/my-project/upload/Начинки.xlsx', read_only=True, data_only=True)
out = {}
for ws in wb.worksheets:
    rows = []
    for row in ws.iter_rows(values_only=True):
        v = row[0] if row else None
        rows.append('' if v is None else str(v).strip())
    out[ws.title] = rows
with open('/tmp/nachinki_full.json','w',encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
for k,v in out.items():
    print(k, len(v))
