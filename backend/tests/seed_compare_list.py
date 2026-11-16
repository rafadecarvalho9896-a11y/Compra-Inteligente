# Helper: ensure test user's list has several items so multiple markets appear on Compare tab
import os
import json
import requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
s = requests.Session()
tok = s.post(f"{BASE}/api/auth/login", json={"email": "teste@compra.com", "password": "teste123"}).json()["access_token"]
s.headers["Authorization"] = f"Bearer {tok}"
lst = s.get(f"{BASE}/api/list").json()
print("existing list items:", len(lst), [i["name"] for i in lst])
added = []
if len(lst) < 5:
    prods = s.get(f"{BASE}/api/products").json()
    have = {i.get("product_id") for i in lst}
    for p in prods[:8]:
        if p["id"] in have:
            continue
        r = s.post(f"{BASE}/api/list/items", json={"product_id": p["id"], "quantity": 1})
        if r.status_code == 201:
            added.append(r.json()["id"])
        if len(lst) + len(added) >= 6:
            break
print("added ids:", added)
json.dump(added, open("/tmp/added_items.json", "w"))
c = s.get(f"{BASE}/api/compare").json()
print("items_count", c["items_count"], "comparable", c["comparable_count"])
for r in c["results"]:
    print(r["supermarket"], "|", r["region"], r["found"], round(r["total"], 2))
