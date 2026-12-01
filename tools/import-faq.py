# 把一线知识库 Excel 转成 faq.json。用法：
#   python tools/import-faq.py <xlsx路径>
# 默认输出 data/faq.json
import sys, json, os, re
sys.stdout.reconfigure(encoding='utf-8')
import openpyxl

src = sys.argv[1] if len(sys.argv) > 1 else "D:/下载/faq-czr_xianshang1-1795784887787.xlsx"
out = sys.argv[2] if len(sys.argv) > 2 else "data/faq.json"

wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
ws = wb["FAQ"]
rows = list(ws.iter_rows(min_row=2, values_only=True))

def cell(v):
    return str(v or "").strip()

items = []
skipped = 0
for r in rows:
    if not r or not cell(r[1]):
        continue
    enabled = cell(r[5])
    answer = cell(r[3])
    if enabled == "否" or not answer:
        skipped += 1
        continue
    similar = [s.strip() for s in re.split(r"[\n\r]+", cell(r[2])) if s.strip()]
    items.append({
        "id": cell(r[0]),
        "title": cell(r[1]),
        "similar": similar,
        "answer": answer,
        "strict": cell(r[6]) == "是",
    })

os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
with open(out, "w", encoding="utf-8") as f:
    json.dump({"source": os.path.basename(src), "count": len(items), "items": items}, f, ensure_ascii=False, indent=1)
print(f"导入 {len(items)} 条，跳过 {skipped} 条（未启用或答案为空）")
print(f"相似问法总数 {sum(len(i['similar']) for i in items)}")
print(f"输出 {out}")