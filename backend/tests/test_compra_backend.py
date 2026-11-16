import os, time, pytest, requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
EMAIL = "teste@compra.com"
PASS = "teste123"

@pytest.fixture(scope="module")
def session():
    s = requests.Session(); s.headers.update({"Content-Type":"application/json"}); return s

@pytest.fixture(scope="module")
def token(session):
    r = session.post(f"{BASE}/api/auth/login", json={"email": EMAIL, "password": PASS})
    if r.status_code != 200:
        # try register
        r = session.post(f"{BASE}/api/auth/register", json={"name":"Teste","email":EMAIL,"password":PASS})
    assert r.status_code in (200,201), r.text
    return r.json()["access_token"]

@pytest.fixture(scope="module")
def auth(token):
    return {"Authorization": f"Bearer {token}", "Content-Type":"application/json"}

def test_auth_me(session, auth):
    r = session.get(f"{BASE}/api/auth/me", headers=auth)
    assert r.status_code == 200
    assert r.json()["email"] == EMAIL

def test_auth_me_unauth(session):
    r = session.get(f"{BASE}/api/auth/me")
    assert r.status_code == 401

def test_regions(session):
    r = session.get(f"{BASE}/api/regions"); assert r.status_code == 200
    data = r.json(); assert data["city"] and len(data["regions"]) >= 1

def test_supermarkets(session):
    r = session.get(f"{BASE}/api/supermarkets"); assert r.status_code == 200
    assert len(r.json()) >= 1

def test_categories(session):
    r = session.get(f"{BASE}/api/categories"); assert r.status_code == 200
    assert len(r.json()) >= 1

def test_products(session, auth):
    r = session.get(f"{BASE}/api/products?q=arroz", headers=auth)
    assert r.status_code == 200
    prods = r.json(); assert len(prods) >= 1
    pytest.product_id = prods[0]["id"]

def test_product_detail(session, auth):
    r = session.get(f"{BASE}/api/products/{pytest.product_id}", headers=auth)
    assert r.status_code == 200
    d = r.json(); assert "current" in d and "history" in d

def test_list_crud(session, auth):
    # add product
    r = session.post(f"{BASE}/api/list/items", headers=auth, json={"product_id": pytest.product_id, "quantity":2})
    assert r.status_code == 201, r.text
    item_id = r.json()["id"]
    # manual add
    r = session.post(f"{BASE}/api/list/items", headers=auth, json={"name":"TEST_Item Manual","brand":"X","size":"1kg","quantity":1})
    assert r.status_code == 201
    manual_id = r.json()["id"]
    # get
    r = session.get(f"{BASE}/api/list", headers=auth); assert r.status_code == 200
    assert any(i["id"]==item_id for i in r.json())
    # patch
    r = session.patch(f"{BASE}/api/list/items/{item_id}", headers=auth, json={"quantity":3,"checked":True})
    assert r.status_code == 200 and r.json()["quantity"] == 3 and r.json()["checked"] is True
    # delete manual
    r = session.delete(f"{BASE}/api/list/items/{manual_id}", headers=auth); assert r.status_code == 200
    # keep item for compare
    pytest.list_item_id = item_id

def test_compare(session, auth):
    r = session.get(f"{BASE}/api/compare", headers=auth)
    assert r.status_code == 200
    d = r.json(); assert "results" in d and "best_market" in d

def test_compare_save(session, auth):
    r = session.post(f"{BASE}/api/compare/save", headers=auth)
    assert r.status_code in (201, 400), r.text

def test_comparisons(session, auth):
    r = session.get(f"{BASE}/api/comparisons", headers=auth); assert r.status_code == 200

def test_flyers(session, auth):
    r = session.get(f"{BASE}/api/flyers", headers=auth); assert r.status_code == 200
    flyers = r.json(); assert len(flyers) >= 1
    pytest.flyer_id = flyers[0]["id"]

def test_flyer_detail(session, auth):
    r = session.get(f"{BASE}/api/flyers/{pytest.flyer_id}", headers=auth)
    assert r.status_code == 200 and "items" in r.json()

def test_deals(session, auth):
    r = session.get(f"{BASE}/api/deals", headers=auth); assert r.status_code == 200

def test_alerts_crud(session, auth):
    r = session.post(f"{BASE}/api/alerts", headers=auth, json={"product_id": pytest.product_id, "target_price": 10.0})
    assert r.status_code == 201
    aid = r.json()["id"]
    r = session.get(f"{BASE}/api/alerts", headers=auth); assert r.status_code == 200
    r = session.delete(f"{BASE}/api/alerts/{aid}", headers=auth); assert r.status_code == 200

def test_dashboard(session, auth):
    r = session.get(f"{BASE}/api/dashboard", headers=auth)
    assert r.status_code == 200
    d = r.json(); assert "total_savings" in d and "top_deals" in d

def test_cleanup(session, auth):
    if hasattr(pytest, "list_item_id"):
        session.delete(f"{BASE}/api/list/items/{pytest.list_item_id}", headers=auth)
