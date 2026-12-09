import os, time, uuid, pytest, requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
EMAIL = "teste@compra.com"
PASS = "teste123"
STAMP = str(int(time.time()))
RUN = uuid.uuid4().hex[:8]  # único por execução: evita o match fuzzy entre execuções


@pytest.fixture(scope="module")
def session():
    s = requests.Session(); s.headers.update({"Content-Type": "application/json"}); return s


@pytest.fixture(scope="module")
def auth(session):
    r = session.post(f"{BASE}/api/auth/login", json={"email": EMAIL, "password": PASS})
    if r.status_code != 200:
        r = session.post(f"{BASE}/api/auth/register", json={"name": "Teste", "email": EMAIL, "password": PASS})
    assert r.status_code in (200, 201), r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}", "Content-Type": "application/json"}


@pytest.fixture(scope="module")
def markets(session):
    r = session.get(f"{BASE}/api/supermarkets"); assert r.status_code == 200
    return r.json()


def test_catalog_base_has_nescau(session, auth):
    r = session.get(f"{BASE}/api/products", params={"q": "nescau"}, headers=auth)
    assert r.status_code == 200
    hits = [p for p in r.json() if p["brand"].lower() == "nescau"]
    assert hits, "catálogo-base deveria conter Nescau"


def test_create_product_dedupes(session, auth):
    body = {"name": f"Produto Teste {RUN}", "brand": "Marca Teste", "size": "300g", "category": "Mercearia"}
    r1 = session.post(f"{BASE}/api/products", json=body, headers=auth)
    assert r1.status_code == 201, r1.text
    r2 = session.post(f"{BASE}/api/products", json=body, headers=auth)
    assert r2.status_code == 201, r2.text
    assert r1.json()["id"] == r2.json()["id"]


def test_user_price_flow(session, auth, markets):
    body = {"name": f"Produto Preço {RUN}", "brand": "Marca Teste", "size": "1un", "category": "Outros"}
    pid = session.post(f"{BASE}/api/products", json=body, headers=auth).json()["id"]
    mid = markets[0]["id"]
    r = session.post(f"{BASE}/api/products/{pid}/prices", json={"supermarket_id": mid, "price": 9.90}, headers=auth)
    assert r.status_code == 201, r.text
    detail = session.get(f"{BASE}/api/products/{pid}", headers=auth).json()
    mine = [c for c in detail["current"] if c["supermarket_id"] == mid]
    assert len(mine) == 1 and mine[0]["price"] == 9.90 and mine[0]["source"] == "usuario"
    # informar de novo atualiza em vez de duplicar
    r = session.post(f"{BASE}/api/products/{pid}/prices", json={"supermarket_id": mid, "price": 8.50}, headers=auth)
    assert r.status_code == 201, r.text
    detail = session.get(f"{BASE}/api/products/{pid}", headers=auth).json()
    mine = [c for c in detail["current"] if c["supermarket_id"] == mid]
    assert len(mine) == 1 and mine[0]["price"] == 8.50
    # e o preço aparece como melhor preço na busca
    found = [p for p in session.get(f"{BASE}/api/products", params={"q": f"Produto Preço {RUN}"}, headers=auth).json()
             if p["id"] == pid]
    assert found and found[0]["best_price"] == 8.50


def test_report_price_validation(session, auth, markets):
    pid = session.get(f"{BASE}/api/products", params={"q": "nescau"}, headers=auth).json()[0]["id"]
    r = session.post(f"{BASE}/api/products/{pid}/prices", json={"supermarket_id": markets[0]["id"], "price": 0}, headers=auth)
    assert r.status_code == 400
    r = session.post(f"{BASE}/api/products/{pid}/prices", json={"supermarket_id": "a" * 24, "price": 5}, headers=auth)
    assert r.status_code == 404


def test_user_price_counts_in_compare(session, auth, markets):
    body = {"name": f"Produto Compare {RUN}", "brand": "Marca Teste", "size": "1un", "category": "Outros"}
    pid = session.post(f"{BASE}/api/products", json=body, headers=auth).json()["id"]
    lst = session.post(f"{BASE}/api/lists", json={"name": f"Lista Teste {STAMP}"}, headers=auth)
    assert lst.status_code == 201, lst.text
    lid = lst.json()["id"]
    try:
        r = session.post(f"{BASE}/api/list/items", params={"list_id": lid}, json={"product_id": pid, "quantity": 2}, headers=auth)
        assert r.status_code == 201, r.text
        m1, m2 = markets[0]["id"], markets[1]["id"]
        session.post(f"{BASE}/api/products/{pid}/prices", json={"supermarket_id": m1, "price": 10.0}, headers=auth)
        session.post(f"{BASE}/api/products/{pid}/prices", json={"supermarket_id": m2, "price": 6.0}, headers=auth)
        comp = session.get(f"{BASE}/api/compare", params={"list_id": lid}, headers=auth)
        assert comp.status_code == 200, comp.text
        data = comp.json()
        assert data["comparable_count"] == 1
        assert data["best_total"] == 12.0 and data["worst_total"] == 20.0 and data["savings"] == 8.0
    finally:
        session.delete(f"{BASE}/api/lists/{lid}", headers=auth)


def test_external_search_returns_list(session, auth):
    r = session.get(f"{BASE}/api/products/external", params={"q": "nescau"}, headers=auth)
    assert r.status_code == 200
    assert isinstance(r.json(), list)


def test_product_visual_is_generic_only(session, auth):
    # decisão do Rafael: nada de fotos reais — o app usa só o selo por categoria
    r = session.post(f"{BASE}/api/products", headers=auth, json={
        "name": f"Produto Selo {RUN}", "brand": "MarcaSelo", "size": "500g"})
    assert r.status_code == 201
    p = r.json()
    assert "image_url" not in p
    d = session.get(f"{BASE}/api/products/{p['id']}", headers=auth).json()
    assert "image_url" not in d and d["category"]
    lst = session.get(f"{BASE}/api/lists", headers=auth).json()[0]
    session.post(f"{BASE}/api/list/items?list_id={lst['id']}", headers=auth,
                 json={"product_id": p["id"], "quantity": 1})
    items = session.get(f"{BASE}/api/list?list_id={lst['id']}", headers=auth).json()
    mine = [i for i in items if i.get("product_id") == p["id"]]
    assert mine and "category" in mine[0] and "image_url" not in mine[0]


def test_compare_save_chosen_market(session, auth):
    # produto com preço de usuário em 2 mercados: cesta completa nos dois
    r = session.post(f"{BASE}/api/products", headers=auth,
                     json={"name": f"Produto Escolha {RUN}", "brand": "MarcaEscolha", "size": "1un"})
    assert r.status_code == 201
    pid = r.json()["id"]
    markets = session.get(f"{BASE}/api/supermarkets", headers=auth).json()
    m1, m2 = markets[0]["id"], markets[1]["id"]
    assert session.post(f"{BASE}/api/products/{pid}/prices", headers=auth,
                        json={"supermarket_id": m1, "price": 10.0}).status_code == 201
    assert session.post(f"{BASE}/api/products/{pid}/prices", headers=auth,
                        json={"supermarket_id": m2, "price": 14.0}).status_code == 201
    lst = session.post(f"{BASE}/api/lists", headers=auth, json={"name": f"Escolha {RUN}"}).json()
    session.post(f"{BASE}/api/list/items?list_id={lst['id']}", headers=auth,
                 json={"product_id": pid, "quantity": 1})
    comp = session.get(f"{BASE}/api/compare?list_id={lst['id']}", headers=auth).json()
    by_id = {x["supermarket_id"]: x for x in comp["results"]}
    assert by_id[m1]["total"] == 10.0 and by_id[m2]["total"] == 14.0
    before = session.get(f"{BASE}/api/dashboard", headers=auth).json()["total_savings"]
    # comprou no mais caro: economia 0, mas registra o mercado escolhido
    r = session.post(f"{BASE}/api/compare/save?list_id={lst['id']}", headers=auth,
                     json={"supermarket_id": m2})
    assert r.status_code == 201, r.text
    assert r.json()["savings"] == 0 and r.json()["chosen_market"] == by_id[m2]["supermarket"]
    # comprou no mais barato: economia = 14 - 10 = 4 vai pro saldo
    r = session.post(f"{BASE}/api/compare/save?list_id={lst['id']}", headers=auth,
                     json={"supermarket_id": m1})
    assert r.status_code == 201 and r.json()["savings"] == 4.0
    after = session.get(f"{BASE}/api/dashboard", headers=auth).json()["total_savings"]
    assert round(after - before, 2) == 4.0


def test_compare_save_free_choice_incomplete_market(session, auth):
    # escolha livre: até mercado com cesta INCOMPLETA pode ser confirmado
    markets = session.get(f"{BASE}/api/supermarkets", headers=auth).json()
    a, b, c = markets[0]["id"], markets[1]["id"], markets[2]["id"]

    def mk_product(name, prices):
        r = session.post(f"{BASE}/api/products", headers=auth,
                         json={"name": name, "brand": "MarcaLivre", "size": "1un"})
        assert r.status_code == 201
        pid = r.json()["id"]
        for mid, price in prices.items():
            assert session.post(f"{BASE}/api/products/{pid}/prices", headers=auth,
                                json={"supermarket_id": mid, "price": price}).status_code == 201
        return pid

    p1 = mk_product(f"Arroz Solto Livre {RUN}", {a: 10.0, b: 8.0, c: 12.0})
    p2 = mk_product(f"Feijão Preto Livre {RUN}", {a: 20.0, c: 25.0})  # B não tem o P2
    lst = session.post(f"{BASE}/api/lists", headers=auth, json={"name": f"Livre {RUN}"}).json()
    for pid in (p1, p2):
        session.post(f"{BASE}/api/list/items?list_id={lst['id']}", headers=auth,
                     json={"product_id": pid, "quantity": 1})
    comp = session.get(f"{BASE}/api/compare?list_id={lst['id']}", headers=auth).json()
    by_id = {x["supermarket_id"]: x for x in comp["results"]}
    assert by_id[b]["found"] == 1  # incompleto
    assert by_id[b]["savings_if_chosen"] == 4.0   # maior preço do P1 (12) - preço do B (8)
    assert by_id[a]["savings_if_chosen"] == 7.0   # completo mais caro (37) - A (30)
    r = session.post(f"{BASE}/api/compare/save?list_id={lst['id']}", headers=auth,
                     json={"supermarket_id": b})
    assert r.status_code == 201, r.text
    assert r.json()["savings"] == 4.0 and r.json()["chosen_market"] == by_id[b]["supermarket"]


def test_barcode_lookup(session, auth):
    r = session.get(f"{BASE}/api/products/by-barcode/3017620422003", headers=auth)  # Nutella 350g
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["name"] and d["barcode"] == "3017620422003"
    r = session.get(f"{BASE}/api/products/by-barcode/0000000000000", headers=auth)
    assert r.status_code == 404
    r = session.get(f"{BASE}/api/products/by-barcode/123", headers=auth)
    assert r.status_code == 400


def test_repeat_purchase_and_savings_by_month(session, auth):
    r = session.post(f"{BASE}/api/products", headers=auth,
                     json={"name": f"Arroz Repetir {RUN}", "brand": "MarcaRepete", "size": "5kg"})
    assert r.status_code == 201
    pid = r.json()["id"]
    markets = session.get(f"{BASE}/api/supermarkets", headers=auth).json()
    m1, m2 = markets[0]["id"], markets[1]["id"]
    session.post(f"{BASE}/api/products/{pid}/prices", headers=auth, json={"supermarket_id": m1, "price": 20.0})
    session.post(f"{BASE}/api/products/{pid}/prices", headers=auth, json={"supermarket_id": m2, "price": 26.0})
    lst = session.post(f"{BASE}/api/lists", headers=auth, json={"name": f"Repete {RUN}"}).json()
    session.post(f"{BASE}/api/list/items?list_id={lst['id']}", headers=auth,
                 json={"product_id": pid, "quantity": 2})
    comp = session.post(f"{BASE}/api/compare/save?list_id={lst['id']}", headers=auth,
                        json={"supermarket_id": m1})
    assert comp.status_code == 201 and comp.json()["savings"] == 12.0
    cid = comp.json()["id"]
    # refazer: nasce uma lista nova com os mesmos itens
    rep = session.post(f"{BASE}/api/comparisons/{cid}/repeat", headers=auth)
    assert rep.status_code == 201, rep.text
    new_list = rep.json()
    assert new_list["items_count"] == 1
    items = session.get(f"{BASE}/api/list?list_id={new_list['list_id']}", headers=auth).json()
    assert len(items) == 1 and items[0]["quantity"] == 2 and items[0]["checked"] is False
    # dashboard: série mensal com 6 meses e o mês atual somando a economia
    dash = session.get(f"{BASE}/api/dashboard", headers=auth).json()
    series = dash["savings_by_month"]
    assert len(series) == 6 and all("month" in x and "total" in x for x in series)
    assert series[-1]["total"] >= 12.0


def test_generic_items_match_cheapest_brand(session, auth):
    markets = session.get(f"{BASE}/api/supermarkets", headers=auth).json()
    m1, m2 = markets[0]["id"], markets[1]["id"]

    def prod(name, brand, size, prices):
        r = session.post(f"{BASE}/api/products", headers=auth,
                         json={"name": name, "brand": brand, "size": size})
        assert r.status_code == 201, r.text
        pid = r.json()["id"]
        for mid, price in prices:
            session.post(f"{BASE}/api/products/{pid}/prices", headers=auth,
                         json={"supermarket_id": mid, "price": price})
        return pid

    # mesmo produto, marcas e tamanhos diferentes + uma armadilha integral
    prod("Arroz Arbóreo", "MarcaCara", "5kg", [(m1, 30.0)])
    prod("Arroz Arbóreo", "MarcaBarata", "5kg", [(m1, 25.0), (m2, 27.0)])
    prod("Arroz Arbóreo Integral", "MarcaIntegral", "5kg", [(m2, 10.0)])
    prod("Feijão Arbóreo", "MarcaFeijaoTeste", "500g", [(m1, 4.0)])

    lst = session.post(f"{BASE}/api/lists", headers=auth, json={"name": f"Genérica {RUN}"}).json()
    r = session.post(f"{BASE}/api/list/items?list_id={lst['id']}", headers=auth,
                     json={"generic": True, "name": "Arroz arbóreo", "size": "5kg", "quantity": 1})
    assert r.status_code == 201 and r.json()["generic"] is True and r.json()["product_id"] is None
    session.post(f"{BASE}/api/list/items?list_id={lst['id']}", headers=auth,
                 json={"generic": True, "name": "Feijão arbóreo", "size": "1kg", "quantity": 1})

    items = session.get(f"{BASE}/api/list?list_id={lst['id']}", headers=auth).json()
    arroz = next(i for i in items if i["name"] == "Arroz arbóreo")
    assert arroz["best_price"] == 25.0 and "marcabarata" in arroz["best_product"].lower()

    comp = session.get(f"{BASE}/api/compare?list_id={lst['id']}", headers=auth).json()
    assert comp["comparable_count"] == 2 and comp["unmatched"] == []
    r1 = next(x for x in comp["results"] if x["supermarket_id"] == m1)
    r2 = next(x for x in comp["results"] if x["supermarket_id"] == m2)
    assert r1["found"] == 2 and r1["total"] == 33.0  # 25 (arroz) + 8 (feijão 500g -> 1kg)
    feijao_line = next(l for l in r1["lines"] if "Feijão" in l["name"])
    assert feijao_line["unit_price"] == 8.0 and feijao_line.get("equivalent") is True
    assert r2["found"] == 1 and r2["total"] == 27.0  # integral NÃO entra no arroz comum
    assert comp["best_mix"]["total"] == 33.0
