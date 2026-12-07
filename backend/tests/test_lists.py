import os, pytest, requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
EMAIL = "listas@compra.com"
PASS = "listas123"

@pytest.fixture(scope="module")
def session():
    s = requests.Session(); s.headers.update({"Content-Type": "application/json"}); return s

@pytest.fixture(scope="module")
def token(session):
    r = session.post(f"{BASE}/api/auth/login", json={"email": EMAIL, "password": PASS})
    if r.status_code != 200:
        r = session.post(f"{BASE}/api/auth/register", json={"name": "Listas", "email": EMAIL, "password": PASS})
    assert r.status_code in (200, 201), r.text
    return r.json()["access_token"]

@pytest.fixture(scope="module")
def auth(token):
    return {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

def test_default_list_exists(session, auth):
    r = session.get(f"{BASE}/api/lists", headers=auth)
    assert r.status_code == 200
    lists = r.json()
    assert len(lists) >= 1
    default = lists[0]
    assert default["name"] == "Minha lista"
    for key in ("items_count", "checked_count", "estimated_total"):
        assert key in default
    pytest.default_list_id = default["id"]

def test_create_second_list(session, auth):
    r = session.post(f"{BASE}/api/lists", headers=auth, json={"name": "Churrasco"})
    assert r.status_code == 201, r.text
    assert r.json()["name"] == "Churrasco"
    assert r.json()["items_count"] == 0
    pytest.second_list_id = r.json()["id"]
    r = session.get(f"{BASE}/api/lists", headers=auth)
    assert len(r.json()) >= 2

def test_item_goes_only_to_second_list(session, auth):
    lid = pytest.second_list_id
    r = session.post(f"{BASE}/api/list/items?list_id={lid}", headers=auth,
                     json={"name": "TEST_Carvao", "brand": "", "size": "3kg", "quantity": 1})
    assert r.status_code == 201, r.text
    assert r.json()["list_id"] == lid
    pytest.second_item_id = r.json()["id"]
    r = session.get(f"{BASE}/api/list?list_id={lid}", headers=auth)
    assert any(i["id"] == pytest.second_item_id for i in r.json())
    r = session.get(f"{BASE}/api/list", headers=auth)
    assert not any(i["id"] == pytest.second_item_id for i in r.json())

def test_summary_progress(session, auth):
    lid = pytest.second_list_id
    r = session.patch(f"{BASE}/api/list/items/{pytest.second_item_id}", headers=auth, json={"checked": True})
    assert r.status_code == 200 and r.json()["checked"] is True
    r = session.get(f"{BASE}/api/lists", headers=auth)
    summary = next(l for l in r.json() if l["id"] == lid)
    assert summary["items_count"] >= 1
    assert summary["checked_count"] >= 1

def test_item_prices_by_market(session, auth):
    lid = pytest.second_list_id
    r = session.get(f"{BASE}/api/products?q=arroz", headers=auth)
    assert r.status_code == 200 and len(r.json()) >= 1
    pid = r.json()[0]["id"]
    r = session.post(f"{BASE}/api/list/items?list_id={lid}", headers=auth, json={"product_id": pid, "quantity": 1})
    assert r.status_code == 201, r.text
    r = session.get(f"{BASE}/api/list?list_id={lid}", headers=auth)
    item = next(i for i in r.json() if i["product_id"] == pid)
    assert "prices" in item
    prices = [p["price"] for p in item["prices"]]
    assert prices == sorted(prices)
    if prices:
        assert item["best_price"] == prices[0]

def test_rename_list(session, auth):
    lid = pytest.second_list_id
    r = session.patch(f"{BASE}/api/lists/{lid}", headers=auth, json={"name": "Churrasco de Domingo"})
    assert r.status_code == 200 and r.json()["name"] == "Churrasco de Domingo"

def test_compare_with_list_id(session, auth):
    lid = pytest.second_list_id
    r = session.get(f"{BASE}/api/compare?list_id={lid}", headers=auth)
    assert r.status_code == 200
    d = r.json()
    assert "results" in d and "best_market" in d
    r = session.get(f"{BASE}/api/list?list_id={lid}", headers=auth)
    assert d["items_count"] == len(r.json())

def test_compare_unknown_list_404(session, auth):
    r = session.get(f"{BASE}/api/compare?list_id=64b64c2f2f2f2f2f2f2f2f2f", headers=auth)
    assert r.status_code == 404

def test_delete_list_removes_items(session, auth):
    lid = pytest.second_list_id
    r = session.delete(f"{BASE}/api/lists/{lid}", headers=auth)
    assert r.status_code == 200
    r = session.get(f"{BASE}/api/list?list_id={lid}", headers=auth)
    assert r.status_code == 404
    r = session.get(f"{BASE}/api/lists", headers=auth)
    assert not any(l["id"] == lid for l in r.json())

def test_regression_default_list_still_works(session, auth):
    r = session.post(f"{BASE}/api/list/items", headers=auth,
                     json={"name": "TEST_Padrao", "brand": "", "size": "1un", "quantity": 1})
    assert r.status_code == 201, r.text
    item_id = r.json()["id"]
    assert r.json()["list_id"] == pytest.default_list_id
    r = session.get(f"{BASE}/api/list", headers=auth)
    assert any(i["id"] == item_id for i in r.json())
    r = session.delete(f"{BASE}/api/list/items/{item_id}", headers=auth)
    assert r.status_code == 200
