import asyncio
import base64
import json
import logging
import os
import re
import unicodedata
import uuid
from contextlib import suppress
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from pathlib import Path
from typing import Annotated, Any, List, Optional

import bcrypt
import jwt
from bson import ObjectId
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, BeforeValidator, ConfigDict, EmailStr, Field
from pymongo import ASCENDING, DESCENDING, IndexModel
from starlette.middleware.cors import CORSMiddleware

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

client = AsyncIOMotorClient(os.environ["MONGO_URL"])
db = client[os.environ["DB_NAME"]]
JWT_SECRET = os.environ["JWT_SECRET"]
EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY", "")
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
CITY = "Juiz de Fora - MG"
logger = logging.getLogger(__name__)

INDEXES: dict[str, list[IndexModel]] = {
    "users": [IndexModel([("email", ASCENDING)], name="email", unique=True)],
    "supermarkets": [IndexModel([("region", ASCENDING)], name="region")],
    "flyers": [IndexModel([("created_at", DESCENDING)], name="created_desc")],
    "products": [
        IndexModel([("key", ASCENDING)], name="key", unique=True),
        IndexModel([("category", ASCENDING)], name="category"),
    ],
    "offers": [
        IndexModel([("product_id", ASCENDING), ("valid_until", DESCENDING)], name="product_valid"),
        IndexModel([("supermarket_id", ASCENDING)], name="market"),
    ],
    "list_items": [
        IndexModel([("user_id", ASCENDING)], name="user"),
        IndexModel([("user_id", ASCENDING), ("list_id", ASCENDING)], name="user_list"),
    ],
    "shopping_lists": [IndexModel([("user_id", ASCENDING)], name="user")],
    "comparisons": [IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="user_created")],
    "alerts": [IndexModel([("user_id", ASCENDING)], name="user")],
}


async def ensure_indexes() -> None:
    for collection, models in INDEXES.items():
        for model in models:
            try:
                await db[collection].create_indexes([model])
            except Exception as exc:
                logger.error("ensure_indexes(%s.%s): %s", collection, model.document["name"], exc)


# ---------------- Models ----------------
PyObjectId = Annotated[str, BeforeValidator(lambda v: str(v) if isinstance(v, ObjectId) else v)]


class BaseDocument(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    id: Optional[PyObjectId] = Field(default=None, alias="_id")

    @classmethod
    def from_mongo(cls, doc: dict):
        return cls.model_validate(doc)

    def to_mongo(self) -> dict:
        d = self.model_dump(by_alias=True, exclude_none=False)
        if d.get("_id") is None:
            d.pop("_id", None)
        else:
            d["_id"] = ObjectId(d["_id"])
        return d

    def out(self) -> dict:
        return self.model_dump()


def now() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.isoformat()


class User(BaseDocument):
    email: str
    name: str
    password_hash: str
    region: str = "Centro"
    phone: str = ""
    city: str = ""
    avatar: str = ""  # data URI (data:image/...;base64,...) ou vazio
    created_at: str = Field(default_factory=lambda: iso(now()))


class Supermarket(BaseDocument):
    name: str
    address: str
    region: str
    city: str = CITY
    color: str = "#1DA642"


class Flyer(BaseDocument):
    supermarket_id: str
    supermarket_name: str
    title: str
    source: str  # "upload_ia" | "exemplo"
    valid_from: str
    valid_until: str
    products_count: int = 0
    review_count: int = 0
    status: str = "processado"
    created_at: str = Field(default_factory=lambda: iso(now()))


class Product(BaseDocument):
    key: str
    name: str
    brand: str = ""
    size: str = ""
    category: str = "Outros"


class Offer(BaseDocument):
    product_id: str
    supermarket_id: str
    flyer_id: Optional[str] = None
    price: float
    regular_price: Optional[float] = None
    valid_from: str
    valid_until: str
    source: str
    confidence: float = 1.0
    needs_review: bool = False
    raw_name: str = ""
    updated_at: str = Field(default_factory=lambda: iso(now()))


class ShoppingList(BaseDocument):
    user_id: str
    name: str
    created_at: str = Field(default_factory=lambda: iso(now()))


class ListItem(BaseDocument):
    user_id: str
    list_id: Optional[str] = None
    product_id: Optional[str] = None
    generic: bool = False  # item padrão sem marca: casa com a marca mais barata de cada mercado
    name: str
    brand: str = ""
    size: str = ""
    quantity: int = 1
    checked: bool = False
    created_at: str = Field(default_factory=lambda: iso(now()))


class Comparison(BaseDocument):
    user_id: str
    list_id: Optional[str] = None
    created_at: str = Field(default_factory=lambda: iso(now()))
    items_count: int
    best_market: Optional[str] = None
    best_total: float = 0
    worst_total: float = 0
    savings: float = 0
    chosen_market: Optional[str] = None  # mercado onde ele comprou de fato (fluxo da aba Comparar)
    chosen_total: float = 0
    items_snapshot: List[dict] = []  # itens da compra, p/ "refazer compra" mesmo se a lista mudar/sumir
    results: List[dict] = []


class Alert(BaseDocument):
    user_id: str
    product_id: str
    product_name: str
    target_price: float
    created_at: str = Field(default_factory=lambda: iso(now()))


# ---------------- Normalization / equivalence rules ----------------
def strip_accents(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


def norm_text(s: str) -> str:
    s = strip_accents((s or "").lower())
    s = re.sub(r"[^a-z0-9 ]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


UNIT_MAP = {"kg": "kg", "quilo": "kg", "g": "g", "gr": "g", "grama": "g", "gramas": "g", "l": "l", "lt": "l",
            "litro": "l", "litros": "l", "ml": "ml", "un": "un", "und": "un", "unid": "un", "unidade": "un"}


def norm_size(size: str) -> str:
    s = strip_accents((size or "").lower()).replace(",", ".")
    m = re.search(r"(\d+(?:\.\d+)?)\s*([a-z]+)", s)
    if not m:
        return s.strip()
    val, unit = float(m.group(1)), UNIT_MAP.get(m.group(2), m.group(2))
    if unit == "g" and val >= 1000:
        val, unit = val / 1000, "kg"
    if unit == "ml" and val >= 1000:
        val, unit = val / 1000, "l"
    return f"{val:g}{unit}"


def product_key(name: str, brand: str, size: str) -> str:
    return f"{norm_text(name)}|{norm_text(brand)}|{norm_size(size)}"


async def match_product(name: str, brand: str, size: str, category: str) -> tuple[str, float]:
    """Rule based equivalence: exact key → 1.0; same brand+size and similar name → ratio; else new product."""
    key = product_key(name, brand, size)
    existing = await db.products.find_one({"key": key})
    if existing:
        return str(existing["_id"]), 1.0
    nsize, nbrand, nname = norm_size(size), norm_text(brand), norm_text(name)
    best, best_ratio = None, 0.0
    ntokens = set(nname.split())
    async for p in db.products.find({}, {"key": 1}):
        pname, pbrand, psize = p["key"].split("|")
        if psize != nsize or (nbrand and pbrand and pbrand != nbrand):
            continue
        r = SequenceMatcher(None, pname, nname).ratio()
        # rule: same brand + size and every word of the shorter name present in the other → equivalent
        ptokens = set(pname.split())
        if nbrand and pbrand and ntokens and (ntokens <= ptokens or ptokens <= ntokens):
            r = max(r, 0.86)
        if r > best_ratio:
            best, best_ratio = p, r
    if best and best_ratio >= 0.85:
        return str(best["_id"]), round(best_ratio, 2)
    prod = Product(key=key, name=name.strip().title(), brand=brand.strip().title(), size=norm_size(size) or size,
                   category=category or "Outros")
    res = await db.products.insert_one(prod.to_mongo())
    return str(res.inserted_id), 0.9 if nbrand and nsize else 0.6


# ---------------- Auth ----------------
bearer = HTTPBearer(auto_error=False)


def make_token(user_id: str) -> str:
    n = now()
    return jwt.encode({"sub": user_id, "iat": n, "exp": n + timedelta(days=30), "type": "access"}, JWT_SECRET,
                      algorithm="HS256")


async def current_user(creds: Annotated[Optional[HTTPAuthorizationCredentials], Depends(bearer)]) -> User:
    err = HTTPException(401, "Sessão inválida ou expirada")
    if not creds:
        raise err
    try:
        payload = jwt.decode(creds.credentials, JWT_SECRET, algorithms=["HS256"])
    except jwt.InvalidTokenError:
        raise err
    uid = payload.get("sub")
    if not uid or not ObjectId.is_valid(uid):
        raise err
    doc = await db.users.find_one({"_id": ObjectId(uid)})
    if not doc:
        raise err
    return User.from_mongo(doc)


def public_user(u: User) -> dict:
    return {"id": u.id, "email": u.email, "name": u.name, "region": u.region,
            "phone": u.phone, "city": u.city, "avatar": u.avatar, "created_at": u.created_at}


class RegisterIn(BaseModel):
    name: str = Field(min_length=1)
    email: EmailStr
    password: str = Field(min_length=6, max_length=128)


class LoginIn(BaseModel):
    email: EmailStr
    password: str


app = FastAPI()


@app.get("/health", include_in_schema=False)
@app.head("/health", include_in_schema=False)
async def health():
    return {"status": "ok"}


api = APIRouter(prefix="/api")


@api.post("/auth/register", status_code=201)
async def register(data: RegisterIn):
    email = str(data.email).lower().strip()
    if await db.users.find_one({"email": email}):
        raise HTTPException(409, "E-mail já cadastrado")
    pw = bcrypt.hashpw(data.password.encode(), bcrypt.gensalt()).decode()
    user = User(email=email, name=data.name.strip(), password_hash=pw)
    res = await db.users.insert_one(user.to_mongo())
    user.id = str(res.inserted_id)
    return {"access_token": make_token(user.id), "token_type": "bearer", "user": public_user(user)}


@api.post("/auth/login")
async def login(data: LoginIn):
    doc = await db.users.find_one({"email": str(data.email).lower().strip()})
    if not doc or not bcrypt.checkpw(data.password.encode(), doc["password_hash"].encode()):
        raise HTTPException(401, "E-mail ou senha incorretos")
    user = User.from_mongo(doc)
    return {"access_token": make_token(user.id), "token_type": "bearer", "user": public_user(user)}


@api.get("/auth/me")
async def me(user: User = Depends(current_user)):
    return public_user(user)


class ProfileIn(BaseModel):
    name: Optional[str] = None
    region: Optional[str] = None
    phone: Optional[str] = None
    city: Optional[str] = None
    avatar: Optional[str] = None


@api.patch("/auth/me")
async def update_me(data: ProfileIn, user: User = Depends(current_user)):
    updates: dict[str, Any] = {}
    if data.name is not None:
        name = data.name.strip()
        if not name:
            raise HTTPException(422, "Nome não pode ficar vazio")
        updates["name"] = name
    if data.region is not None:
        updates["region"] = data.region.strip()
    if data.phone is not None:
        updates["phone"] = data.phone.strip()
    if data.city is not None:
        updates["city"] = data.city.strip()
    if data.avatar is not None:
        avatar = data.avatar.strip()
        if avatar:
            if not avatar.startswith("data:image/") or ";base64," not in avatar:
                raise HTTPException(422, "Foto inválida: envie uma imagem em base64")
            if len(avatar) > 700_000:
                raise HTTPException(413, "Foto muito grande (máx. ~500 KB)")
        updates["avatar"] = avatar
    if updates:
        await db.users.update_one({"_id": ObjectId(user.id)}, {"$set": updates})
        for k, v in updates.items():
            setattr(user, k, v)
    return public_user(user)


# ---------------- Helpers ----------------
async def markets_map() -> dict[str, Supermarket]:
    return {str(d["_id"]): Supermarket.from_mongo(d) for d in await db.supermarkets.find().to_list(200)}


async def current_offers(product_ids: Optional[list[str]] = None, region: Optional[str] = None) -> list[Offer]:
    q: dict[str, Any] = {"valid_until": {"$gte": iso(now())}, "valid_from": {"$lte": iso(now())}}
    if product_ids is not None:
        q["product_id"] = {"$in": product_ids}
    if region:
        ids = [str(d["_id"]) async for d in db.supermarkets.find({"region": region}, {"_id": 1})]
        q["supermarket_id"] = {"$in": ids}
    return [Offer.from_mongo(d) for d in await db.offers.find(q).to_list(20000)]


GENERIC_ITEMS = [
    ("Arroz", "5kg", "Mercearia"), ("Feijão", "1kg", "Mercearia"),
    ("Açúcar", "1kg", "Mercearia"),
    ("Café", "500g", "Mercearia"), ("Leite", "1L", "Laticínios"),
    ("Leite em pó", "400g", "Mercearia"), ("Óleo de soja", "900ml", "Mercearia"),
    ("Farinha de trigo", "1kg", "Mercearia"), ("Macarrão", "500g", "Mercearia"),
    ("Molho de tomate", "340g", "Mercearia"), ("Sal", "1kg", "Mercearia"),
    ("Azeite", "500ml", "Mercearia"), ("Manteiga", "200g", "Laticínios"),
    ("Queijo muçarela", "400g", "Laticínios"), ("Presunto", "400g", "Laticínios"),
    ("Pão de forma", "400g", "Padaria"), ("Ovos", "12un", "Mercearia"),
    ("Frango", "1kg", "Carnes"), ("Carne moída", "1kg", "Carnes"),
    ("Refrigerante", "2L", "Bebidas"), ("Cerveja", "350ml", "Bebidas"),
    ("Água mineral", "1,5L", "Bebidas"), ("Suco", "1L", "Bebidas"),
    ("Achocolatado", "400g", "Mercearia"), ("Biscoito", "400g", "Mercearia"),
    ("Milho verde", "200g", "Mercearia"), ("Atum", "170g", "Mercearia"),
    ("Vinagre", "750ml", "Mercearia"), ("Maionese", "500g", "Mercearia"),
    ("Ketchup", "400g", "Mercearia"), ("Sabão em pó", "1kg", "Limpeza"),
    ("Detergente", "500ml", "Limpeza"), ("Amaciante", "2L", "Limpeza"),
    ("Água sanitária", "1L", "Limpeza"), ("Papel higiênico", "12un", "Higiene"),
    ("Shampoo", "350ml", "Higiene"), ("Creme dental", "90g", "Higiene"),
    ("Desodorante", "150ml", "Higiene"),
]
GENERIC_CATEGORY = {}


def _generic_category(name: str) -> str:
    if not GENERIC_CATEGORY:
        GENERIC_CATEGORY.update({norm_text(n): c for n, _, c in GENERIC_ITEMS})
    return GENERIC_CATEGORY.get(norm_text(name), "Outros")


_SIZE_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(kg|g|l|ml|un|unid|unidades|dz|duzia)")


def parse_amount(size: str):
    """'5kg' -> (5000, 'mass'); '1,5L' -> (1500, 'vol'); '12un' -> (12, 'count'); None se não der."""
    m = _SIZE_RE.search(norm_text(size or ""))
    if not m:
        return None
    v = float(m.group(1).replace(",", "."))
    u = m.group(2)
    if u == "kg":
        return (v * 1000, "mass")
    if u == "g":
        return (v, "mass")
    if u == "l":
        return (v * 1000, "vol")
    if u == "ml":
        return (v, "vol")
    if u in ("dz", "duzia"):
        return (v * 12, "count")
    return (v, "count")


def generic_candidates(base_name: str, products: list) -> list:
    """Produtos cujo nome contém os termos do item genérico (sem marca)."""
    toks = [t for t in norm_text(base_name).split() if len(t) > 2]
    if not toks:
        toks = norm_text(base_name).split()
    out = []
    for p in products:
        pname = norm_text(p.name)
        if all(t in pname for t in toks):
            if "integral" in pname and "integral" not in toks:
                continue  # 'Arroz' não casa com arroz integral: é outro produto
            out.append(p)
    return out


def effective_price(offer_price: float, prod_size: str, target_size: str):
    """Preço do produto ajustado pro tamanho do item genérico.

    Retorna (preço, tamanho_equivalente) ou None se incompatível. Tamanhos
    diferentes da mesma família (g/kg, ml/L, un) entram pelo preço por
    kg/L/unidade e são marcados como equivalentes.
    """
    pa, ta = parse_amount(prod_size), parse_amount(target_size)
    if pa and ta:
        if pa[1] != ta[1] or pa[0] <= 0:
            return None
        return (round(offer_price * ta[0] / pa[0], 2), pa[0] != ta[0])
    if target_size and norm_text(prod_size) == norm_text(target_size):
        return (offer_price, False)
    return None


def generic_market_prices(item, candidates: list, offers_by_pid: dict) -> dict:
    """{market_id: {price, product, equivalent}} com a marca mais barata por mercado."""
    out: dict[str, dict] = {}
    for p in candidates:
        for o in offers_by_pid.get(p.id, []):
            ep = effective_price(o.price, p.size, item.size)
            if not ep:
                continue
            price, equiv = ep
            cur = out.get(o.supermarket_id)
            if cur is None or price < cur["price"]:
                out[o.supermarket_id] = {
                    "price": price, "equivalent": equiv,
                    "product": " ".join(x for x in (p.name, p.brand, p.size) if x)}
    return out


async def compute_generic_prices(gen_items: list) -> dict:
    """Preços por mercado de todos os itens genéricos de uma lista."""
    if not gen_items:
        return {}
    all_products = [Product.from_mongo(d) for d in await db.products.find({}).to_list(20000)]
    cand_by_item, cand_ids = {}, set()
    for gi in gen_items:
        cands = generic_candidates(gi.name, all_products)
        cand_by_item[gi.id] = cands
        cand_ids.update(p.id for p in cands)
    by_pid: dict[str, list] = {}
    for o in await current_offers(sorted(cand_ids)):
        by_pid.setdefault(o.product_id, []).append(o)
    return {gi.id: generic_market_prices(gi, cand_by_item[gi.id], by_pid) for gi in gen_items}


def cheapest_by_product_market(offers: list[Offer]) -> dict[tuple[str, str], Offer]:
    out: dict[tuple[str, str], Offer] = {}
    for o in offers:
        k = (o.product_id, o.supermarket_id)
        if k not in out or o.price < out[k].price:
            out[k] = o
    return out


# ---------------- Catalog ----------------
@api.get("/regions")
async def regions():
    return {"city": CITY, "regions": sorted(await db.supermarkets.distinct("region"))}


@api.get("/supermarkets")
async def supermarkets(region: Optional[str] = None):
    q = {"region": region} if region else {}
    return [Supermarket.from_mongo(d).out() for d in await db.supermarkets.find(q).sort("name", 1).to_list(200)]


@api.get("/products")
async def products(q: str = "", category: Optional[str] = None, user: User = Depends(current_user)):
    filt: dict[str, Any] = {}
    if q:
        filt["key"] = {"$regex": re.escape(norm_text(q))}
    if category:
        filt["category"] = category
    prods = [Product.from_mongo(d) for d in await db.products.find(filt).sort("name", 1).limit(100).to_list(100)]
    offers = await current_offers([p.id for p in prods])
    mk = await markets_map()
    out = []
    for p in prods:
        po = [o for o in offers if o.product_id == p.id]
        best = min(po, key=lambda o: o.price) if po else None
        out.append({**p.out(), "offers_count": len({o.supermarket_id for o in po}),
                    "best_price": best.price if best else None,
                    "best_market": mk[best.supermarket_id].name if best and best.supermarket_id in mk else None})
    return out


class ProductIn(BaseModel):
    name: str
    brand: str = ""
    size: str = ""
    category: str = "Outros"


@api.post("/products", status_code=201)
async def create_product(body: ProductIn, user: User = Depends(current_user)):
    if not body.name.strip():
        raise HTTPException(400, "Informe o nome do produto")
    pid, _ = await match_product(body.name.strip(), body.brand.strip(), body.size.strip(),
                                 body.category.strip() or "Outros")
    doc = await db.products.find_one({"_id": ObjectId(pid)})
    p = Product.from_mongo(doc)
    offers = await current_offers([pid])
    mk = await markets_map()
    best = min(offers, key=lambda o: o.price) if offers else None
    return {**p.out(), "offers_count": len({o.supermarket_id for o in offers}),
            "best_price": best.price if best else None,
            "best_market": mk[best.supermarket_id].name if best and best.supermarket_id in mk else None}


def _off_fetch(q: str) -> dict:
    import urllib.parse
    import urllib.request
    params = urllib.parse.urlencode({"q": q, "page_size": 15, "fields": "product_name,brands,quantity"})
    req = urllib.request.Request(f"https://search.openfoodfacts.org/search?{params}",
                                 headers={"User-Agent": "CompraInteligente/1.0 (comparador de precos)"})
    with urllib.request.urlopen(req, timeout=8) as resp:
        return json.loads(resp.read().decode("utf-8"))


async def search_open_food_facts(q: str) -> list[dict]:
    """Busca nomes/marcas reais na base aberta Open Food Facts (não tem preços). Falha → []."""
    try:
        data = await asyncio.to_thread(_off_fetch, q)
    except Exception:
        return []
    out, seen = [], set()
    for it in data.get("hits", []):
        name = (it.get("product_name") or "").strip()
        if not name:
            continue
        brands = it.get("brands") or []
        brand = ""
        if isinstance(brands, list) and brands:
            brand = re.sub(r"^\w{2}:", "", str(brands[0])).strip().title()
        size = (it.get("quantity") or "").strip()
        k = product_key(name, brand, size)
        if k in seen:
            continue
        seen.add(k)
        out.append({"name": name, "brand": brand, "size": size})
    return out[:10]


def _off_barcode_fetch(ean: str) -> dict:
    import urllib.request
    req = urllib.request.Request(
        f"https://world.openfoodfacts.org/api/v2/product/{ean}.json?fields=product_name,brands,quantity",
        headers={"User-Agent": "CompraInteligente/1.0 (comparador de precos)"})
    with urllib.request.urlopen(req, timeout=8) as resp:
        return json.loads(resp.read().decode("utf-8"))


@api.get("/products/by-barcode/{ean}")
async def product_by_barcode(ean: str, user: User = Depends(current_user)):
    """Acha o produto pelo código de barras na base mundial (sem preços)."""
    ean = re.sub(r"\D", "", ean)
    if not (8 <= len(ean) <= 14):
        raise HTTPException(400, "Código de barras inválido")
    try:
        data = await asyncio.to_thread(_off_barcode_fetch, ean)
    except Exception:
        data = {}
    prod = data.get("product") or {}
    name = (prod.get("product_name") or "").strip()
    if data.get("status") != 1 or not name:
        raise HTTPException(404, "Nenhum produto com este código de barras")
    raw_brand = prod.get("brands") or ""
    if isinstance(raw_brand, list):
        brand = str(raw_brand[0]).strip().title() if raw_brand else ""
    else:
        brand = str(raw_brand).split(",")[0].strip().title()
    return {"name": name, "brand": brand, "size": (prod.get("quantity") or "").strip(), "barcode": ean}


@api.get("/products/external")
async def products_external(q: str, user: User = Depends(current_user)):
    if len(q.strip()) < 3:
        return []
    return await search_open_food_facts(q.strip())


class PriceIn(BaseModel):
    supermarket_id: str
    price: float


@api.post("/products/{pid}/prices", status_code=201)
async def report_price(pid: str, body: PriceIn, user: User = Depends(current_user)):
    if not ObjectId.is_valid(pid) or not await db.products.find_one({"_id": ObjectId(pid)}, {"_id": 1}):
        raise HTTPException(404, "Produto não encontrado")
    if not ObjectId.is_valid(body.supermarket_id):
        raise HTTPException(400, "Mercado inválido")
    mk = await db.supermarkets.find_one({"_id": ObjectId(body.supermarket_id)}, {"name": 1})
    if not mk:
        raise HTTPException(404, "Mercado não encontrado")
    if not (0 < body.price < 10000):
        raise HTTPException(400, "Informe um preço válido")
    start, end = now(), now() + timedelta(days=30)
    existing = await db.offers.find_one({"product_id": pid, "supermarket_id": body.supermarket_id,
                                          "source": "usuario", "valid_until": {"$gte": iso(start)}})
    if existing:
        await db.offers.update_one({"_id": existing["_id"]}, {"$set": {
            "price": round(body.price, 2), "valid_from": iso(start), "valid_until": iso(end),
            "updated_at": iso(start)}})
        oid = str(existing["_id"])
    else:
        offer = Offer(product_id=pid, supermarket_id=body.supermarket_id, flyer_id=None,
                      price=round(body.price, 2), regular_price=None, valid_from=iso(start),
                      valid_until=iso(end), source="usuario", raw_name="Preço informado por usuário")
        oid = str((await db.offers.insert_one(offer.to_mongo())).inserted_id)
    return {"id": oid, "price": round(body.price, 2), "supermarket": mk["name"], "valid_until": iso(end)}


@api.get("/categories")
async def categories():
    return sorted(await db.products.distinct("category"))


@api.get("/products/{pid}")
async def product_detail(pid: str, user: User = Depends(current_user)):
    if not ObjectId.is_valid(pid):
        raise HTTPException(404, "Produto não encontrado")
    doc = await db.products.find_one({"_id": ObjectId(pid)})
    if not doc:
        raise HTTPException(404, "Produto não encontrado")
    p = Product.from_mongo(doc)
    mk = await markets_map()
    cur = cheapest_by_product_market(await current_offers([pid]))
    current = sorted(
        [{"supermarket_id": o.supermarket_id, "supermarket": mk[o.supermarket_id].name,
          "region": mk[o.supermarket_id].region, "price": o.price, "regular_price": o.regular_price,
          "valid_until": o.valid_until, "updated_at": o.updated_at, "source": o.source,
          "needs_review": o.needs_review} for o in cur.values() if o.supermarket_id in mk],
        key=lambda x: x["price"])
    hist_docs = await db.offers.find({"product_id": pid}).sort("valid_from", 1).to_list(500)
    weeks: dict[str, float] = {}
    for d in hist_docs:
        wk = d["valid_from"][:10]
        weeks[wk] = min(weeks.get(wk, 1e9), d["price"])
    history = [{"date": k, "min_price": v} for k, v in sorted(weeks.items())][-8:]
    # equivalents: same name different brand/size
    base = p.key.split("|")[0]
    eq = []
    async for d in db.products.find({"_id": {"$ne": ObjectId(pid)}}):
        if SequenceMatcher(None, d["key"].split("|")[0], base).ratio() >= 0.8:
            eq.append(Product.from_mongo(d))
    eq_offers = await current_offers([e.id for e in eq])
    alternatives = []
    for e in eq:
        eo = [o for o in eq_offers if o.product_id == e.id]
        if eo:
            b = min(eo, key=lambda o: o.price)
            alternatives.append({**e.out(), "best_price": b.price,
                                 "best_market": mk[b.supermarket_id].name if b.supermarket_id in mk else ""})
    return {**p.out(), "current": current, "history": history,
            "alternatives": sorted(alternatives, key=lambda x: x["best_price"])}


# ---------------- Flyers ----------------
@api.get("/flyers")
async def flyers(region: Optional[str] = None, user: User = Depends(current_user)):
    mk = await markets_map()
    docs = await db.flyers.find().sort("created_at", -1).to_list(200)
    out = []
    for d in docs:
        f = Flyer.from_mongo(d)
        m = mk.get(f.supermarket_id)
        if region and (not m or m.region != region):
            continue
        out.append({**f.out(), "region": m.region if m else "", "active": f.valid_until >= iso(now())})
    return out


EXTRACT_PROMPT = """Você é um extrator de encartes de supermercado brasileiros.
Leia a imagem e retorne SOMENTE um JSON válido (sem markdown) no formato:
{"valid_from":"2026-12-03","valid_until":"2026-12-09","products":[{"name":"Arroz Branco Tipo 1","brand":"Tio João","size":"5kg","price":24.90,"regular_price":29.90,"category":"Mercearia","confidence":0.95}]}
Regras: name sem marca e sem tamanho; size com número e unidade (kg,g,l,ml,un); price em reais como número;
regular_price apenas se aparecer o preço "de"; category entre Mercearia, Hortifruti, Carnes, Laticínios, Bebidas, Limpeza, Higiene, Padaria, Congelados, Outros;
confidence de 0 a 1 indicando sua certeza na leitura. Ignore itens sem preço legível.
valid_from e valid_until são as datas de vigência IMPRESSAS no encarte (formato AAAA-MM-DD); quando não houver datas legíveis na página, use null nos dois."""


def _flyer_dates(data: dict, fallback_days: int) -> tuple[datetime, datetime, str]:
    """Vigência do encarte: prefere as datas impressas lidas pela IA
    (com checagens de sanidade); sem elas, vale o prazo padrão."""
    start = now()
    default_end = start + timedelta(days=max(1, min(fallback_days, 30)))

    def _parse(v):
        if not isinstance(v, str):
            return None
        try:
            return datetime.strptime(v.strip()[:10], "%Y-%m-%d").replace(tzinfo=start.tzinfo)
        except ValueError:
            return None

    df, du = _parse(data.get("valid_from")), _parse(data.get("valid_until"))
    today = start.replace(hour=0, minute=0, second=0, microsecond=0)
    if du and today - timedelta(days=30) <= du <= today + timedelta(days=60):
        end = du.replace(hour=23, minute=59, second=59)
        begin = df if df and df <= du and df >= today - timedelta(days=30) else start
        return begin, end, "encarte"
    if df and today - timedelta(days=30) <= df <= today + timedelta(days=60):
        return df, df + timedelta(days=max(1, min(fallback_days, 30))), "encarte"
    return start, default_end, "padrao"


def parse_json(text: str) -> dict:
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        raise ValueError("sem JSON")
    return json.loads(m.group(0))


async def extract_flyer_text(raw: bytes, content_type: str) -> str:
    """Lê o encarte com IA e devolve o texto (JSON) da extração.

    Prioridade: chave própria do Gemini (GEMINI_API_KEY, chamada direta à
    API do Google — é o caminho de produção); senão, a chave universal da
    Emergent, quando o pacote emergentintegrations está disponível
    (ambiente de desenvolvimento).
    """
    if GEMINI_API_KEY:
        import httpx

        payload = {
            "contents": [{
                "parts": [
                    {"text": EXTRACT_PROMPT},
                    {"inlineData": {
                        "mimeType": content_type or "image/jpeg",
                        "data": base64.b64encode(raw).decode(),
                    }},
                ],
            }],
            "generationConfig": {"responseMimeType": "application/json"},
        }
        # A chave vai no cabeçalho x-goog-api-key (nunca na URL, para não
        # vazar nos logs do httpx). Há fallback de modelos com retentativa:
        # nem todo projeto enxerga os mesmos nomes (404) e o nível gratuito
        # às vezes responde 503 por alta demanda. O gemini-3.5-flash vai
        # primeiro porque foi o que respondeu 200 de forma consistente
        # para esta chave (logs de 07/12); o 2.5-flash-lite devolve 404
        # para ela e saiu da lista. Timeouts de rede NÃO abortam a cadeia:
        # cada tentativa que expira cai para a próxima (bug corrigido em
        # 07/12 — um ReadTimeout na retentativa derrubava o upload todo).
        # Flash-Lite primeiro: no nível gratuito ele tem ~500 requisições/
        # dia contra ~20/dia do Flash (AI Studio, out-dez/2026) — e cada
        # página de encarte é 1 requisição, então um encarte de 12 páginas
        # quase estourava a cota do dia sozinho (502 em 08, 14 e 15/12).
        # Flash continua como fallback de qualidade/disponibilidade.
        models = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite",
                  "gemini-3.5-flash", "gemini-flash-latest",
                  "gemini-3-flash-preview"]
        async with httpx.AsyncClient(timeout=60) as http:
            last_exc: Exception | None = None
            for model in models:
                for attempt in range(2):
                    try:
                        resp = await http.post(
                            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                            headers={"x-goog-api-key": GEMINI_API_KEY,
                                     "Content-Type": "application/json"},
                            json=payload,
                        )
                    except (httpx.TimeoutException, httpx.TransportError) as exc:
                        logger.warning("Gemini model %s network error (%s); %s",
                                       model, type(exc).__name__,
                                       "retrying once" if attempt == 0
                                       else "trying next model")
                        last_exc = exc
                        if attempt == 0:
                            await asyncio.sleep(3)
                            continue
                        break
                    if resp.status_code == 404:
                        logger.warning("Gemini model %s not found for this key; trying next", model)
                        last_exc = httpx.HTTPStatusError(
                            f"404 model {model}", request=resp.request, response=resp)
                        break
                    if resp.status_code in (429, 503) and attempt == 0:
                        logger.warning("Gemini model %s busy (%s); retrying once",
                                       model, resp.status_code)
                        await asyncio.sleep(3)
                        continue
                    if resp.status_code >= 400:
                        logger.error("Gemini API error %s: %s",
                                     resp.status_code, resp.text[:300])
                        last_exc = httpx.HTTPStatusError(
                            f"{resp.status_code} model {model}",
                            request=resp.request, response=resp)
                        break
                    data = resp.json()
                    parts = data["candidates"][0]["content"]["parts"]
                    return "".join(p.get("text", "") for p in parts)
            assert last_exc is not None
            raise last_exc
    if not EMERGENT_LLM_KEY:
        raise HTTPException(503, "Leitura de encartes por IA não configurada neste servidor")
    try:
        from emergentintegrations.llm.chat import ImageContent, LlmChat, StreamDone, TextDelta, UserMessage
    except ImportError:
        raise HTTPException(503, "Leitura de encartes por IA não configurada neste servidor")
    chat = LlmChat(api_key=EMERGENT_LLM_KEY, session_id=f"flyer-{uuid.uuid4()}",
                   system_message="Extraia produtos e preços de encartes.").with_model("gemini", "gemini-3-flash-preview")
    text = ""
    async for ev in chat.stream_message(UserMessage(text=EXTRACT_PROMPT, file_contents=[
            ImageContent(image_base64=base64.b64encode(raw).decode())])):
        if isinstance(ev, TextDelta):
            text += ev.content
        elif isinstance(ev, StreamDone):
            break
    return text


@api.post("/flyers/upload")
async def upload_flyer(
    supermarket_id: str = Form(...),
    valid_days: int = Form(7),
    image: Optional[UploadFile] = File(None),
    images: List[UploadFile] = File(default=[]),
    user: User = Depends(current_user),
):
    if not ObjectId.is_valid(supermarket_id):
        raise HTTPException(400, "Supermercado inválido")
    mdoc = await db.supermarkets.find_one({"_id": ObjectId(supermarket_id)})
    if not mdoc:
        raise HTTPException(404, "Supermercado não encontrado")
    files = ([image] if image is not None else []) + (images or [])
    if not files:
        raise HTTPException(400, "Envie ao menos uma imagem do encarte")
    items: list = []
    failures = 0
    start = end = None
    validity_source = "padrao"
    for f in files:
        raw = await f.read()
        if not raw:
            raise HTTPException(400, "Imagem vazia")
        if len(raw) > 12 * 1024 * 1024:
            raise HTTPException(413, "Imagem muito grande (máx. 12MB)")
        try:
            text = await extract_flyer_text(raw, f.content_type or "image/jpeg")
            data = parse_json(text)
            items.extend(data.get("products", []))
            if start is None and (data.get("valid_from") or data.get("valid_until")):
                start, end, validity_source = _flyer_dates(data, valid_days)
        except HTTPException:
            raise
        except Exception as exc:
            failures += 1
            logger.warning("IA extraction failed for one page: %s", exc)
    if failures == len(files):
        raise HTTPException(502, "Não foi possível ler o encarte. Tente uma foto mais nítida.")
    if start is None:
        start, end, validity_source = _flyer_dates({}, valid_days)
    market = Supermarket.from_mongo(mdoc)
    flyer = Flyer(supermarket_id=supermarket_id, supermarket_name=market.name,
                  title=f"Encarte {market.name} - {start.strftime('%d/%m')}", source="upload_ia",
                  valid_from=iso(start), valid_until=iso(end))
    fres = await db.flyers.insert_one(flyer.to_mongo())
    flyer_id = str(fres.inserted_id)
    extracted, review = [], 0
    for it in items:
        try:
            price = float(it.get("price"))
        except (TypeError, ValueError):
            continue
        name = str(it.get("name") or "").strip()
        if not name or price <= 0:
            continue
        pid, match_conf = await match_product(name, str(it.get("brand") or ""), str(it.get("size") or ""),
                                              str(it.get("category") or "Outros"))
        conf = round(min(float(it.get("confidence") or 0.7), match_conf), 2)
        needs_review = conf < 0.75
        review += needs_review
        rp = it.get("regular_price")
        offer = Offer(product_id=pid, supermarket_id=supermarket_id, flyer_id=flyer_id, price=round(price, 2),
                      regular_price=float(rp) if isinstance(rp, (int, float)) and rp > price else None,
                      valid_from=iso(start), valid_until=iso(end), source="upload_ia", confidence=conf,
                      needs_review=needs_review, raw_name=f"{name} {it.get('brand', '')} {it.get('size', '')}".strip())
        await db.offers.insert_one(offer.to_mongo())
        extracted.append({"product_id": pid, "name": offer.raw_name, "price": offer.price, "confidence": conf,
                          "needs_review": needs_review})
    await db.flyers.update_one({"_id": fres.inserted_id},
                               {"$set": {"products_count": len(extracted), "review_count": review}})
    flyer.id, flyer.products_count, flyer.review_count = flyer_id, len(extracted), review
    return {"flyer": flyer.out(), "products": extracted, "validity_source": validity_source}


@api.get("/flyers/{fid}")
async def flyer_detail(fid: str, user: User = Depends(current_user)):
    if not ObjectId.is_valid(fid):
        raise HTTPException(404, "Encarte não encontrado")
    d = await db.flyers.find_one({"_id": ObjectId(fid)})
    if not d:
        raise HTTPException(404, "Encarte não encontrado")
    offers = [Offer.from_mongo(o) for o in await db.offers.find({"flyer_id": fid}).to_list(500)]
    prods = {str(p["_id"]): Product.from_mongo(p) for p in
             await db.products.find({"_id": {"$in": [ObjectId(o.product_id) for o in offers]}}).to_list(500)}
    items = [{"product_id": o.product_id, "name": prods[o.product_id].name if o.product_id in prods else o.raw_name,
              "brand": prods[o.product_id].brand if o.product_id in prods else "",
              "size": prods[o.product_id].size if o.product_id in prods else "",
              "price": o.price, "regular_price": o.regular_price, "confidence": o.confidence,
              "needs_review": o.needs_review} for o in offers]
    return {**Flyer.from_mongo(d).out(), "items": sorted(items, key=lambda x: x["name"])}


# ---------------- Shopping lists ----------------
async def ensure_default_list(user_id: str) -> ShoppingList:
    """Garante a lista padrão "Minha lista" e adota os itens antigos (sem list_id) nela."""
    doc = await db.shopping_lists.find_one({"user_id": user_id}, sort=[("created_at", 1)])
    if doc:
        default = ShoppingList.from_mongo(doc)
    else:
        default = ShoppingList(user_id=user_id, name="Minha lista")
        res = await db.shopping_lists.insert_one(default.to_mongo())
        default.id = str(res.inserted_id)
    await db.list_items.update_many({"user_id": user_id, "list_id": None}, {"$set": {"list_id": default.id}})
    return default


async def resolve_list_id(user: User, list_id: Optional[str]) -> str:
    """Sem list_id → lista padrão. Com list_id → valida que a lista é do usuário."""
    if list_id:
        if not ObjectId.is_valid(list_id):
            raise HTTPException(404, "Lista não encontrada")
        doc = await db.shopping_lists.find_one({"_id": ObjectId(list_id), "user_id": user.id})
        if not doc:
            raise HTTPException(404, "Lista não encontrada")
        return list_id
    return (await ensure_default_list(user.id)).id


async def list_summary(lst: ShoppingList) -> dict:
    items = [ListItem.from_mongo(d) for d in
             await db.list_items.find({"user_id": lst.user_id, "list_id": lst.id}).to_list(500)]
    pids = [i.product_id for i in items if i.product_id]
    cur = cheapest_by_product_market(await current_offers(pids))
    total = 0.0
    for i in items:
        if i.product_id:
            prices = [o.price for (pid, _), o in cur.items() if pid == i.product_id]
            if prices:
                total += min(prices) * i.quantity
    return {**lst.out(), "items_count": len(items),
            "checked_count": sum(1 for i in items if i.checked),
            "estimated_total": round(total, 2)}


class ListCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


@api.get("/lists")
async def get_lists(user: User = Depends(current_user)):
    await ensure_default_list(user.id)
    docs = await db.shopping_lists.find({"user_id": user.id}).sort("created_at", 1).to_list(100)
    return [await list_summary(ShoppingList.from_mongo(d)) for d in docs]


@api.post("/lists", status_code=201)
async def create_list(data: ListCreateIn, user: User = Depends(current_user)):
    name = data.name.strip()
    if not name:
        raise HTTPException(400, "Informe o nome da lista")
    await ensure_default_list(user.id)
    lst = ShoppingList(user_id=user.id, name=name)
    res = await db.shopping_lists.insert_one(lst.to_mongo())
    lst.id = str(res.inserted_id)
    return await list_summary(lst)


@api.patch("/lists/{lid}")
async def rename_list(lid: str, data: ListCreateIn, user: User = Depends(current_user)):
    if not ObjectId.is_valid(lid):
        raise HTTPException(404, "Lista não encontrada")
    name = data.name.strip()
    if not name:
        raise HTTPException(400, "Informe o nome da lista")
    res = await db.shopping_lists.find_one_and_update(
        {"_id": ObjectId(lid), "user_id": user.id}, {"$set": {"name": name}}, return_document=True)
    if not res:
        raise HTTPException(404, "Lista não encontrada")
    return await list_summary(ShoppingList.from_mongo(res))


@api.delete("/lists/{lid}")
async def delete_list(lid: str, user: User = Depends(current_user)):
    if not ObjectId.is_valid(lid):
        raise HTTPException(404, "Lista não encontrada")
    res = await db.shopping_lists.delete_one({"_id": ObjectId(lid), "user_id": user.id})
    if not res.deleted_count:
        raise HTTPException(404, "Lista não encontrada")
    await db.list_items.delete_many({"user_id": user.id, "list_id": lid})
    return {"ok": True}


# ---------------- Shopping list items ----------------
class ListItemIn(BaseModel):
    product_id: Optional[str] = None
    generic: bool = False
    name: Optional[str] = None
    brand: str = ""
    size: str = ""
    quantity: int = Field(1, ge=1, le=99)


class ListItemPatch(BaseModel):
    quantity: Optional[int] = Field(None, ge=1, le=99)
    checked: Optional[bool] = None


@api.get("/generics")
async def generics(user: User = Depends(current_user)):
    """Itens padrão sem marca, pra montar a lista pelo produto e não pela marca."""
    return [{"name": n, "size": sz, "category": c} for n, sz, c in GENERIC_ITEMS]


@api.get("/list")
async def get_list(list_id: Optional[str] = None, user: User = Depends(current_user)):
    lid = await resolve_list_id(user, list_id)
    items = [ListItem.from_mongo(d) for d in
             await db.list_items.find({"user_id": user.id, "list_id": lid}).sort("created_at", 1).to_list(500)]
    pids = [i.product_id for i in items if i.product_id]
    cur = cheapest_by_product_market(await current_offers(pids))
    gen_prices = await compute_generic_prices([i for i in items if i.generic and not i.product_id])
    mk = await markets_map()
    pinfo = {}
    if pids:
        async for d in db.products.find({"_id": {"$in": [ObjectId(x) for x in pids]}},
                                        {"category": 1}):
            pinfo[str(d["_id"])] = {"category": d.get("category", "Outros")}
    out = []
    for i in items:
        if i.generic and not i.product_id:
            gp = gen_prices.get(i.id, {})
            prices = sorted(
                ({"supermarket_id": mid, "supermarket": mk[mid].name, "price": v["price"],
                  "product": v["product"], "equivalent": v["equivalent"]}
                 for mid, v in gp.items() if mid in mk),
                key=lambda x: x["price"])
            b = prices[0] if prices else None
            out.append({**i.out(), "best_price": b["price"] if b else None,
                        "best_market": b["supermarket"] if b else None,
                        "best_product": b["product"] if b else None,
                        "category": _generic_category(i.name),
                        "prices": prices})
            continue
        prices = sorted(
            ({"supermarket_id": mid, "supermarket": mk[mid].name, "price": o.price}
             for (pid, mid), o in cur.items() if pid == i.product_id and mid in mk),
            key=lambda x: x["price"])
        b = prices[0] if prices else None
        info = pinfo.get(i.product_id or "", {})
        out.append({**i.out(), "best_price": b["price"] if b else None,
                    "best_market": b["supermarket"] if b else None,
                    "best_product": None,
                    "category": info.get("category", "Outros"),
                    "prices": prices})
    return out


@api.post("/list/items", status_code=201)
async def add_item(data: ListItemIn, list_id: Optional[str] = None, user: User = Depends(current_user)):
    lid = await resolve_list_id(user, list_id)
    if data.generic:
        if not (data.name or "").strip():
            raise HTTPException(400, "Informe o nome do item")
        existing = await db.list_items.find_one(
            {"user_id": user.id, "list_id": lid, "generic": True,
             "name": data.name.strip(), "size": data.size.strip()})
        if existing:
            await db.list_items.update_one({"_id": existing["_id"]}, {"$inc": {"quantity": data.quantity}})
            return ListItem.from_mongo(await db.list_items.find_one({"_id": existing["_id"]})).out()
        item = ListItem(user_id=user.id, list_id=lid, product_id=None, generic=True,
                        name=data.name.strip(), brand="", size=data.size.strip(),
                        quantity=data.quantity)
        res = await db.list_items.insert_one(item.to_mongo())
        item.id = str(res.inserted_id)
        return item.out()
    if data.product_id:
        if not ObjectId.is_valid(data.product_id):
            raise HTTPException(400, "Produto inválido")
        p = await db.products.find_one({"_id": ObjectId(data.product_id)})
        if not p:
            raise HTTPException(404, "Produto não encontrado")
        existing = await db.list_items.find_one(
            {"user_id": user.id, "product_id": data.product_id, "list_id": lid})
        if existing:
            await db.list_items.update_one({"_id": existing["_id"]}, {"$inc": {"quantity": data.quantity}})
            return ListItem.from_mongo(await db.list_items.find_one({"_id": existing["_id"]})).out()
        prod = Product.from_mongo(p)
        item = ListItem(user_id=user.id, list_id=lid, product_id=prod.id, name=prod.name, brand=prod.brand,
                        size=prod.size, quantity=data.quantity)
    else:
        if not (data.name or "").strip():
            raise HTTPException(400, "Informe o nome do produto")
        pid = None
        p = await db.products.find_one({"key": product_key(data.name, data.brand, data.size)})
        if p:
            pid = str(p["_id"])
        item = ListItem(user_id=user.id, list_id=lid, product_id=pid, name=data.name.strip(),
                        brand=data.brand.strip(), size=data.size.strip(), quantity=data.quantity)
    res = await db.list_items.insert_one(item.to_mongo())
    item.id = str(res.inserted_id)
    return item.out()


@api.patch("/list/items/{iid}")
async def patch_item(iid: str, data: ListItemPatch, user: User = Depends(current_user)):
    if not ObjectId.is_valid(iid):
        raise HTTPException(404, "Item não encontrado")
    upd = {k: v for k, v in data.model_dump().items() if v is not None}
    res = await db.list_items.find_one_and_update({"_id": ObjectId(iid), "user_id": user.id}, {"$set": upd},
                                                  return_document=True)
    if not res:
        raise HTTPException(404, "Item não encontrado")
    return ListItem.from_mongo(res).out()


@api.delete("/list/items/{iid}")
async def delete_item(iid: str, user: User = Depends(current_user)):
    if not ObjectId.is_valid(iid):
        raise HTTPException(404, "Item não encontrado")
    res = await db.list_items.delete_one({"_id": ObjectId(iid), "user_id": user.id})
    if not res.deleted_count:
        raise HTTPException(404, "Item não encontrado")
    return {"ok": True}


@api.delete("/list")
async def clear_list(list_id: Optional[str] = None, user: User = Depends(current_user)):
    lid = await resolve_list_id(user, list_id)
    await db.list_items.delete_many({"user_id": user.id, "list_id": lid})
    return {"ok": True}


# ---------------- Basket comparison ----------------
async def compute_comparison(user: User, region: Optional[str], list_id: Optional[str] = None) -> dict:
    lid = await resolve_list_id(user, list_id)
    items = [ListItem.from_mongo(d) for d in
             await db.list_items.find({"user_id": user.id, "list_id": lid}).to_list(500)]
    linked = [i for i in items if i.product_id]
    generics = [i for i in items if i.generic and not i.product_id]
    priced = linked + generics
    mk = await markets_map()
    if region:
        mk = {k: v for k, v in mk.items() if v.region == region}
    best = cheapest_by_product_market(await current_offers([i.product_id for i in linked]))
    gen_prices = await compute_generic_prices(generics)

    def price_for(item, mid):
        """Preço do item num mercado: produto exato ou marca mais barata (genérico)."""
        if item.product_id:
            o = best.get((item.product_id, mid))
            return {"price": o.price, "product": None, "equivalent": False} if o else None
        return gen_prices.get(item.id, {}).get(mid)

    results = []
    for mid, m in mk.items():
        total, found, missing, lines = 0.0, 0, [], []
        for i in priced:
            label = " ".join(x for x in (i.name, i.brand, i.size) if x)
            pf = price_for(i, mid)
            if pf:
                total += pf["price"] * i.quantity
                found += 1
                line = {"name": label, "quantity": i.quantity, "unit_price": pf["price"],
                        "subtotal": round(pf["price"] * i.quantity, 2)}
                if pf.get("product"):
                    line["product"] = pf["product"]
                if pf.get("equivalent"):
                    line["equivalent"] = True
                lines.append(line)
            else:
                missing.append(label)
        if found:
            results.append({"supermarket_id": mid, "supermarket": m.name, "region": m.region, "color": m.color,
                            "total": round(total, 2), "found": found, "missing": missing, "lines": lines})
    n = len(priced)
    # rank: markets with full coverage first, then cheaper
    results.sort(key=lambda r: (-r["found"], r["total"]))
    complete = [r for r in results if r["found"] == n] if n else []
    best_r = complete[0] if complete else (results[0] if results else None)
    worst_total = max((r["total"] for r in complete), default=best_r["total"] if best_r else 0)
    # best mix: cheapest per item across markets
    mix_total, mix_lines = 0.0, []
    for i in priced:
        cands = [(pf, mk[mid]) for mid in mk if (pf := price_for(i, mid))]
        if cands:
            pf, m = min(cands, key=lambda c: c[0]["price"])
            mix_total += pf["price"] * i.quantity
            entry = {"name": " ".join(x for x in (i.name, i.brand, i.size) if x), "quantity": i.quantity,
                     "supermarket": m.name, "unit_price": pf["price"]}
            if pf.get("product"):
                entry["product"] = pf["product"]
            mix_lines.append(entry)
    # Economia se ele confirmar a compra em CADA mercado (a escolha é dele):
    # cesta completa -> (cesta completa mais cara - total dele);
    # cesta incompleta -> por item que o mercado tem: (maior preço do item - preço dele) x qtd.
    max_by_item: dict[str, float] = {}
    for i in priced:
        vals = [pf["price"] for mid in mk if (pf := price_for(i, mid))]
        if vals:
            max_by_item[i.id] = max(vals)
    for r in results:
        if n and r["found"] == n:
            r["savings_if_chosen"] = round(worst_total - r["total"], 2)
        else:
            acc = 0.0
            for i in priced:
                pf = price_for(i, r["supermarket_id"])
                if pf:
                    acc += (max_by_item.get(i.id, pf["price"]) - pf["price"]) * i.quantity
            r["savings_if_chosen"] = round(acc, 2)
    return {
        "items_count": len(items), "comparable_count": n,
        "unmatched": [i.name for i in items if not i.product_id and not i.generic],
        "results": results,
        "best_market": best_r["supermarket"] if best_r else None,
        "best_total": best_r["total"] if best_r else 0,
        "worst_total": round(worst_total, 2),
        "savings": round(worst_total - best_r["total"], 2) if best_r else 0,
        "best_mix": {"total": round(mix_total, 2), "lines": mix_lines},
    }


@api.get("/compare")
async def compare(region: Optional[str] = None, list_id: Optional[str] = None, user: User = Depends(current_user)):
    return await compute_comparison(user, region, list_id)


class SaveCompareIn(BaseModel):
    supermarket_id: Optional[str] = None


@api.post("/compare/save", status_code=201)
async def save_compare(region: Optional[str] = None, list_id: Optional[str] = None,
                       body: Optional[SaveCompareIn] = None,
                       user: User = Depends(current_user)):
    lid = await resolve_list_id(user, list_id)
    c = await compute_comparison(user, region, lid)
    if not c["results"]:
        raise HTTPException(400, "Nada para comparar ainda")
    chosen_market, chosen_total, savings = None, 0.0, c["savings"]
    if body and body.supermarket_id:
        chosen = next((r for r in c["results"] if r["supermarket_id"] == body.supermarket_id), None)
        if not chosen:
            raise HTTPException(400, "Mercado não encontrado nesta comparação")
        chosen_market, chosen_total = chosen["supermarket"], chosen["total"]
        savings = chosen.get("savings_if_chosen", round(c["worst_total"] - chosen["total"], 2))
    snap_items = [ListItem.from_mongo(d) for d in
                  await db.list_items.find({"user_id": user.id, "list_id": lid}).to_list(500)]
    comp = Comparison(user_id=user.id, list_id=lid, items_count=c["items_count"], best_market=c["best_market"],
                      best_total=c["best_total"], worst_total=c["worst_total"], savings=savings,
                      chosen_market=chosen_market, chosen_total=chosen_total,
                      items_snapshot=[{"product_id": i.product_id, "generic": i.generic, "name": i.name,
                                       "brand": i.brand, "size": i.size, "quantity": i.quantity}
                                      for i in snap_items],
                      results=[{k: r[k] for k in ("supermarket", "total", "found")} for r in c["results"]])
    res = await db.comparisons.insert_one(comp.to_mongo())
    comp.id = str(res.inserted_id)
    return comp.out()


@api.get("/comparisons")
async def comparisons(user: User = Depends(current_user)):
    docs = await db.comparisons.find({"user_id": user.id}).sort("created_at", -1).to_list(100)
    return [Comparison.from_mongo(d).out() for d in docs]


@api.post("/comparisons/{cid}/repeat", status_code=201)
async def repeat_comparison(cid: str, user: User = Depends(current_user)):
    """Refazer compra: cria uma lista nova com os itens daquela compra."""
    if not ObjectId.is_valid(cid):
        raise HTTPException(404, "Compra não encontrada")
    doc = await db.comparisons.find_one({"_id": ObjectId(cid), "user_id": user.id})
    if not doc:
        raise HTTPException(404, "Compra não encontrada")
    comp = Comparison.from_mongo(doc)
    snap = comp.items_snapshot or []
    if not snap and comp.list_id:
        snap = [{"product_id": i.product_id, "generic": i.generic, "name": i.name, "brand": i.brand,
                 "size": i.size, "quantity": i.quantity}
                for i in [ListItem.from_mongo(d) for d in
                          await db.list_items.find({"user_id": user.id, "list_id": comp.list_id}).to_list(500)]]
    if not snap:
        raise HTTPException(400, "Não dá para refazer: a lista original não existe mais")
    when = comp.created_at[:10]
    try:
        label = datetime.strptime(when, "%Y-%m-%d").strftime("%d/%m")
    except ValueError:
        label = ""
    lst = ShoppingList(user_id=user.id, name=f"Compra de {label}" if label else "Compra refeita")
    res = await db.shopping_lists.insert_one(lst.to_mongo())
    new_id = str(res.inserted_id)
    for it in snap:
        item = ListItem(user_id=user.id, list_id=new_id, product_id=it.get("product_id"),
                        generic=bool(it.get("generic")), name=it.get("name", ""),
                        brand=it.get("brand", ""), size=it.get("size", ""),
                        quantity=int(it.get("quantity") or 1), checked=False)
        await db.list_items.insert_one(item.to_mongo())
    return {"list_id": new_id, "name": lst.name, "items_count": len(snap)}


# ---------------- Deals & alerts ----------------
async def deals_list(region: Optional[str], limit: int) -> list[dict]:
    offers = [o for o in await current_offers(region=region) if o.regular_price and o.regular_price > o.price]
    offers.sort(key=lambda o: (o.price / o.regular_price))
    mk = await markets_map()
    prods = {str(p["_id"]): Product.from_mongo(p) for p in await db.products.find(
        {"_id": {"$in": [ObjectId(o.product_id) for o in offers[:limit]]}}).to_list(limit)}
    return [{"product_id": o.product_id, "name": prods[o.product_id].name, "brand": prods[o.product_id].brand,
             "size": prods[o.product_id].size, "category": prods[o.product_id].category,
             "price": o.price, "regular_price": o.regular_price,
             "discount": round((1 - o.price / o.regular_price) * 100), "supermarket": mk[o.supermarket_id].name,
             "region": mk[o.supermarket_id].region, "valid_until": o.valid_until}
            for o in offers[:limit] if o.product_id in prods and o.supermarket_id in mk]


@api.get("/deals")
async def deals(region: Optional[str] = None, limit: int = 30, user: User = Depends(current_user)):
    return await deals_list(region, limit)


class AlertIn(BaseModel):
    product_id: str
    target_price: float = Field(gt=0)


@api.post("/alerts", status_code=201)
async def create_alert(data: AlertIn, user: User = Depends(current_user)):
    if not ObjectId.is_valid(data.product_id):
        raise HTTPException(400, "Produto inválido")
    p = await db.products.find_one({"_id": ObjectId(data.product_id)})
    if not p:
        raise HTTPException(404, "Produto não encontrado")
    await db.alerts.delete_many({"user_id": user.id, "product_id": data.product_id})
    a = Alert(user_id=user.id, product_id=data.product_id, product_name=p["name"], target_price=data.target_price)
    res = await db.alerts.insert_one(a.to_mongo())
    a.id = str(res.inserted_id)
    return a.out()


@api.get("/alerts")
async def list_alerts(user: User = Depends(current_user)):
    alerts = [Alert.from_mongo(d) for d in await db.alerts.find({"user_id": user.id}).to_list(200)]
    cur = await current_offers([a.product_id for a in alerts])
    mk = await markets_map()
    out = []
    for a in alerts:
        po = [o for o in cur if o.product_id == a.product_id]
        b = min(po, key=lambda o: o.price) if po else None
        out.append({**a.out(), "current_price": b.price if b else None,
                    "supermarket": mk[b.supermarket_id].name if b and b.supermarket_id in mk else None,
                    "triggered": bool(b and b.price <= a.target_price)})
    return out


@api.delete("/alerts/{aid}")
async def delete_alert(aid: str, user: User = Depends(current_user)):
    if not ObjectId.is_valid(aid):
        raise HTTPException(404, "Alerta não encontrado")
    await db.alerts.delete_one({"_id": ObjectId(aid), "user_id": user.id})
    return {"ok": True}


# ---------------- Dashboard ----------------
@api.get("/dashboard")
async def dashboard(user: User = Depends(current_user)):
    # Consultas independentes em paralelo: cada ida ao banco cruza Render (Oregon)
    # x Atlas (SP), então serializar tudo deixava a Home lenta.
    comps, active_flyers, list_count, markets_count, alerts, top_deals = await asyncio.gather(
        db.comparisons.find({"user_id": user.id}).to_list(1000),
        db.flyers.count_documents({"valid_until": {"$gte": iso(now())}}),
        db.list_items.count_documents({"user_id": user.id}),
        db.supermarkets.count_documents({}),
        list_alerts(user),
        deals_list(None, 6),
    )
    by_month: dict[str, float] = {}
    for c in comps:
        by_month[c.get("created_at", "")[:7]] = by_month.get(c.get("created_at", "")[:7], 0) + c.get("savings", 0)
    months = []
    cursor = now().replace(day=1)
    for _ in range(6):
        key = cursor.strftime("%Y-%m")
        months.append({"month": key, "total": round(by_month.get(key, 0), 2)})
        cursor = (cursor - timedelta(days=1)).replace(day=1)
    months.reverse()
    return {
        "city": CITY, "region": user.region,
        "total_savings": round(sum(c.get("savings", 0) for c in comps), 2),
        "savings_by_month": months,
        "comparisons_count": len(comps),
        "active_flyers": active_flyers,
        "markets_count": markets_count,
        "list_count": list_count,
        "alerts_triggered": sum(1 for a in alerts if a["triggered"]),
        "top_deals": top_deals,
    }


# ---------------- Seed (sample data for Juiz de Fora) ----------------
SEED_MARKETS = [
    ("Bahamas Supermercados", "Av. Barão do Rio Branco, Centro", "Centro", "#E3262E"),
    ("Bretas", "Av. Presidente Itamar Franco, São Mateus", "São Mateus", "#F28C00"),
    ("Supermercados BH", "Av. Juscelino Kubitschek, Benfica", "Benfica", "#0057B8"),
    ("Mineirão Atacarejo", "Av. Deusdedith Salgado, Teixeiras", "Teixeiras", "#0B7A3B"),
    ("Assaí Atacadista", "Av. Brasil, Mariano Procópio", "Mariano Procópio", "#1F3A93"),
    ("Carrefour Hipermercado", "Av. Presidente Itamar Franco, Cascatinha", "Cascatinha", "#0E5AA7"),
    ("Pais & Filhos Supermercados", "Rua Halfeld, Centro", "Centro", "#D62E2E"),
    ("Mart Minas", "Av. Juiz de Fora, Granjas Betânia", "Granjas Betânia", "#E86A10"),
    # Três Rios - RJ (adicionados em 2026-12-27 a pedido do Rafael)
    ("Bramil Supermercados", "Av. Condessa do Rio Novo, 1365, Centro", "Três Rios - RJ", "#1B2A6B", "Três Rios - RJ"),
    ("Royal Supermercados", "Rua Jacinto Sobrinho, 1, Vila Isabel", "Três Rios - RJ", "#E30613", "Três Rios - RJ"),
]
SEED_PRODUCTS = [
    ("Arroz Branco Tipo 1", "Tio João", "5kg", "Mercearia", 27.9),
    ("Arroz Branco Tipo 1", "Camil", "5kg", "Mercearia", 24.5),
    ("Feijão Carioca", "Camil", "1kg", "Mercearia", 8.4),
    ("Açúcar Cristal", "União", "5kg", "Mercearia", 21.9),
    ("Café Torrado e Moído", "Pilão", "500g", "Mercearia", 19.9),
    ("Café Torrado e Moído", "3 Corações", "500g", "Mercearia", 18.5),
    ("Óleo de Soja", "Soya", "900ml", "Mercearia", 7.2),
    ("Macarrão Espaguete", "Renata", "500g", "Mercearia", 4.9),
    ("Leite Integral", "Itambé", "1l", "Laticínios", 5.6),
    ("Leite Integral", "Piracanjuba", "1l", "Laticínios", 5.4),
    ("Queijo Muçarela", "Fatiado", "1kg", "Laticínios", 44.9),
    ("Manteiga com Sal", "Aviação", "200g", "Laticínios", 14.9),
    ("Peito de Frango", "Seara", "1kg", "Carnes", 17.9),
    ("Carne Moída Patinho", "", "1kg", "Carnes", 42.9),
    ("Banana Prata", "", "1kg", "Hortifruti", 6.9),
    ("Tomate", "", "1kg", "Hortifruti", 8.5),
    ("Batata Inglesa", "", "1kg", "Hortifruti", 5.9),
    ("Pão de Forma", "Pullman", "480g", "Padaria", 9.9),
    ("Refrigerante Cola", "Coca-Cola", "2l", "Bebidas", 10.9),
    ("Detergente Líquido", "Ypê", "500ml", "Limpeza", 2.6),
    ("Sabão em Pó", "Omo", "1.6kg", "Limpeza", 27.9),
    ("Papel Higiênico", "Neve", "12un", "Higiene", 22.9),
    ("Creme Dental", "Colgate", "90g", "Higiene", 4.5),
]
# Catálogo-base SEM preços: produtos comuns de supermercado que podem nunca
# aparecer em encartes. Eles entram na busca e nas listas; o preço chega depois
# via encarte ou pelo botão "informar preço" (source="usuario").
SEED_CATALOG = [
    ("Achocolatado em Pó", "Nescau", "400g", "Mercearia"),
    ("Achocolatado em Pó", "Toddy", "400g", "Mercearia"),
    ("Achocolatado Líquido", "Toddynho", "200ml", "Mercearia"),
    ("Arroz Branco Tipo 1", "Tio João", "1kg", "Mercearia"),
    ("Arroz Parboilizado", "Camil", "5kg", "Mercearia"),
    ("Arroz Integral", "Camil", "1kg", "Mercearia"),
    ("Feijão Preto", "Camil", "1kg", "Mercearia"),
    ("Feijão Fradinho", "Camil", "500g", "Mercearia"),
    ("Lentilha", "Yoki", "500g", "Mercearia"),
    ("Grão-de-Bico", "Yoki", "500g", "Mercearia"),
    ("Açúcar Refinado", "União", "1kg", "Mercearia"),
    ("Açúcar Cristal", "União", "1kg", "Mercearia"),
    ("Açúcar Demerara", "União", "1kg", "Mercearia"),
    ("Sal Refinado", "Cisne", "1kg", "Mercearia"),
    ("Sal Grosso", "Cisne", "1kg", "Mercearia"),
    ("Café em Grãos", "3 Corações", "500g", "Mercearia"),
    ("Café Solúvel", "Nescafé", "200g", "Mercearia"),
    ("Chá Mate", "Leão", "250g", "Mercearia"),
    ("Óleo de Girassol", "Liza", "900ml", "Mercearia"),
    ("Óleo de Canola", "Liza", "900ml", "Mercearia"),
    ("Azeite de Oliva", "Gallo", "500ml", "Mercearia"),
    ("Vinagre de Álcool", "Castelo", "750ml", "Mercearia"),
    ("Macarrão Penne", "Renata", "500g", "Mercearia"),
    ("Macarrão Parafuso", "Barilla", "500g", "Mercearia"),
    ("Macarrão Instantâneo", "Nissin", "85g", "Mercearia"),
    ("Massa para Lasanha", "Renata", "500g", "Mercearia"),
    ("Farinha de Trigo", "Dona Benta", "1kg", "Mercearia"),
    ("Farinha de Mandioca", "Yoki", "1kg", "Mercearia"),
    ("Farinha de Rosca", "Yoki", "500g", "Mercearia"),
    ("Fubá de Milho", "Yoki", "1kg", "Mercearia"),
    ("Amido de Milho", "Maizena", "500g", "Mercearia"),
    ("Fermento em Pó", "Royal", "100g", "Mercearia"),
    ("Mistura para Bolo", "Dona Benta", "450g", "Mercearia"),
    ("Molho de Tomate", "Pomarola", "300g", "Mercearia"),
    ("Extrato de Tomate", "Elefante", "310g", "Mercearia"),
    ("Ketchup", "Heinz", "397g", "Mercearia"),
    ("Maionese", "Hellmann's", "500g", "Mercearia"),
    ("Mostarda", "Heinz", "255g", "Mercearia"),
    ("Atum em Lata", "Gomes da Costa", "170g", "Mercearia"),
    ("Sardinha em Lata", "Gomes da Costa", "125g", "Mercearia"),
    ("Milho Verde em Conserva", "Bonduelle", "200g", "Mercearia"),
    ("Ervilha em Conserva", "Bonduelle", "200g", "Mercearia"),
    ("Leite em Pó", "Ninho", "400g", "Mercearia"),
    ("Leite Condensado", "Moça", "395g", "Mercearia"),
    ("Creme de Leite", "Nestlé", "200g", "Mercearia"),
    ("Biscoito Recheado", "Oreo", "90g", "Mercearia"),
    ("Biscoito Cream Cracker", "Marilan", "350g", "Mercearia"),
    ("Biscoito de Maisena", "Marilan", "350g", "Mercearia"),
    ("Wafer Recheado", "Bauducco", "140g", "Mercearia"),
    ("Chocolate em Barra", "Lacta", "90g", "Mercearia"),
    ("Chocolate em Barra", "Nestlé", "90g", "Mercearia"),
    ("Bombom Sortido", "Garoto", "250g", "Mercearia"),
    ("Creme de Avelã", "Nutella", "350g", "Mercearia"),
    ("Granola", "Mãe Terra", "250g", "Mercearia"),
    ("Aveia em Flocos", "Quaker", "450g", "Mercearia"),
    ("Cereal Matinal", "Sucrilhos Kellogg's", "510g", "Mercearia"),
    ("Pipoca de Micro-ondas", "Yoki", "100g", "Mercearia"),
    ("Batata Palha", "Yoki", "140g", "Mercearia"),
    ("Mel Silvestre", "", "500g", "Mercearia"),
    ("Geleia de Morango", "Queensberry", "320g", "Mercearia"),
    ("Leite Desnatado", "Itambé", "1l", "Laticínios"),
    ("Leite Semidesnatado", "Piracanjuba", "1l", "Laticínios"),
    ("Leite Zero Lactose", "Itambé", "1l", "Laticínios"),
    ("Iogurte Natural", "Nestlé", "170g", "Laticínios"),
    ("Iogurte Grego", "Vigor", "100g", "Laticínios"),
    ("Bebida Láctea Fermentada", "Yakult", "480ml", "Laticínios"),
    ("Queijo Prato Fatiado", "", "1kg", "Laticínios"),
    ("Queijo Minas Frescal", "", "500g", "Laticínios"),
    ("Queijo Parmesão Ralado", "Vigor", "50g", "Laticínios"),
    ("Requeijão Cremoso", "Vigor", "200g", "Laticínios"),
    ("Cream Cheese", "Philadelphia", "150g", "Laticínios"),
    ("Manteiga sem Sal", "Aviação", "200g", "Laticínios"),
    ("Margarina", "Qualy", "500g", "Laticínios"),
    ("Presunto Cozido Fatiado", "Sadia", "200g", "Laticínios"),
    ("Peito de Peru Fatiado", "Sadia", "200g", "Laticínios"),
    ("Mortadela", "Perdigão", "1kg", "Laticínios"),
    ("Filé de Peito de Frango", "Sadia", "1kg", "Carnes"),
    ("Coxa de Frango", "Perdigão", "1kg", "Carnes"),
    ("Frango Inteiro Congelado", "Sadia", "1un", "Carnes"),
    ("Linguiça Calabresa", "Perdigão", "1kg", "Carnes"),
    ("Linguiça Toscana", "Perdigão", "1kg", "Carnes"),
    ("Salsicha Hot Dog", "Perdigão", "500g", "Carnes"),
    ("Bacon Fatiado", "Sadia", "250g", "Carnes"),
    ("Carne Moída de Acém", "", "1kg", "Carnes"),
    ("Alcatra Bovina", "", "1kg", "Carnes"),
    ("Picanha Bovina", "", "1kg", "Carnes"),
    ("Costela Bovina", "", "1kg", "Carnes"),
    ("Fraldinha Bovina", "", "1kg", "Carnes"),
    ("Lombo Suíno", "", "1kg", "Carnes"),
    ("Costelinha Suína", "", "1kg", "Carnes"),
    ("Filé de Tilápia Congelado", "", "500g", "Carnes"),
    ("Camarão Congelado", "", "400g", "Carnes"),
    ("Cebola", "", "1kg", "Hortifruti"),
    ("Alho", "", "100g", "Hortifruti"),
    ("Cenoura", "", "1kg", "Hortifruti"),
    ("Abobrinha", "", "1kg", "Hortifruti"),
    ("Pepino", "", "1kg", "Hortifruti"),
    ("Pimentão Verde", "", "1kg", "Hortifruti"),
    ("Beterraba", "", "1kg", "Hortifruti"),
    ("Mandioca", "", "1kg", "Hortifruti"),
    ("Batata Doce", "", "1kg", "Hortifruti"),
    ("Milho Verde", "", "1un", "Hortifruti"),
    ("Couve-Flor", "", "1un", "Hortifruti"),
    ("Brócolis", "", "1un", "Hortifruti"),
    ("Alface Crespa", "", "1un", "Hortifruti"),
    ("Maçã Gala", "", "1kg", "Hortifruti"),
    ("Uva Thompson sem Semente", "", "500g", "Hortifruti"),
    ("Morango", "", "250g", "Hortifruti"),
    ("Mamão Papaya", "", "1un", "Hortifruti"),
    ("Abacaxi", "", "1un", "Hortifruti"),
    ("Melancia", "", "1kg", "Hortifruti"),
    ("Laranja Pera", "", "1kg", "Hortifruti"),
    ("Limão Taiti", "", "1kg", "Hortifruti"),
    ("Maracujá", "", "1kg", "Hortifruti"),
    ("Manga Tommy", "", "1kg", "Hortifruti"),
    ("Pão Francês", "", "1kg", "Padaria"),
    ("Pão de Forma", "Wickbold", "500g", "Padaria"),
    ("Pão Integral", "Wickbold", "500g", "Padaria"),
    ("Bisnaguinha", "Pullman", "300g", "Padaria"),
    ("Bolo Pronto", "Bauducco", "200g", "Padaria"),
    ("Panettone", "Bauducco", "500g", "Padaria"),
    ("Torrada", "Bauducco", "142g", "Padaria"),
    ("Refrigerante Guaraná", "Antarctica", "2l", "Bebidas"),
    ("Refrigerante de Laranja", "Fanta", "2l", "Bebidas"),
    ("Refrigerante de Limão", "Sprite", "2l", "Bebidas"),
    ("Refrigerante de Cola", "Pepsi", "2l", "Bebidas"),
    ("Refrigerante de Cola Zero", "Coca-Cola", "2l", "Bebidas"),
    ("Suco de Laranja", "Natural One", "900ml", "Bebidas"),
    ("Suco de Caixinha", "Del Valle", "1l", "Bebidas"),
    ("Água Mineral sem Gás", "Crystal", "500ml", "Bebidas"),
    ("Água Mineral com Gás", "Crystal", "500ml", "Bebidas"),
    ("Água Mineral sem Gás", "Bonafont", "1.5l", "Bebidas"),
    ("Cerveja Pilsen Lata", "Skol", "350ml", "Bebidas"),
    ("Cerveja Pilsen Lata", "Brahma", "350ml", "Bebidas"),
    ("Cerveja Premium Lata", "Heineken", "350ml", "Bebidas"),
    ("Vinho Tinto Suave", "", "750ml", "Bebidas"),
    ("Energético", "Red Bull", "250ml", "Bebidas"),
    ("Isotônico", "Gatorade", "500ml", "Bebidas"),
    ("Água de Coco", "Kero Coco", "1l", "Bebidas"),
    ("Chá Pronto Mate", "Matte Leão", "1.5l", "Bebidas"),
    ("Pizza Congelada", "Sadia", "460g", "Congelados"),
    ("Lasanha Congelada", "Sadia", "600g", "Congelados"),
    ("Hambúrguer Bovino", "Sadia", "672g", "Congelados"),
    ("Nuggets de Frango", "Sadia", "300g", "Congelados"),
    ("Batata Frita Congelada", "McCain", "1.5kg", "Congelados"),
    ("Pão de Queijo Congelado", "Forno de Minas", "1kg", "Congelados"),
    ("Sorvete de Creme", "Kibon", "1.5l", "Congelados"),
    ("Açaí Congelado", "", "500g", "Congelados"),
    ("Sabão em Pó", "Tixan", "1.6kg", "Limpeza"),
    ("Sabão Líquido para Roupas", "Omo", "3l", "Limpeza"),
    ("Amaciante Concentrado", "Downy", "1l", "Limpeza"),
    ("Amaciante", "Comfort", "1l", "Limpeza"),
    ("Água Sanitária", "Qboa", "1l", "Limpeza"),
    ("Desinfetante", "Pinho Sol", "1l", "Limpeza"),
    ("Limpador Multiuso", "Veja", "500ml", "Limpeza"),
    ("Álcool 70%", "", "1l", "Limpeza"),
    ("Esponja de Aço", "Bombril", "8un", "Limpeza"),
    ("Esponja de Cozinha", "Scotch-Brite", "3un", "Limpeza"),
    ("Saco de Lixo", "", "30l", "Limpeza"),
    ("Papel Toalha", "Scott", "2un", "Limpeza"),
    ("Sabão em Barra", "Ypê", "5un", "Limpeza"),
    ("Shampoo", "Seda", "325ml", "Higiene"),
    ("Condicionador", "Seda", "325ml", "Higiene"),
    ("Sabonete em Barra", "Dove", "90g", "Higiene"),
    ("Sabonete Líquido", "Nivea", "250ml", "Higiene"),
    ("Desodorante Aerosol", "Rexona", "150ml", "Higiene"),
    ("Creme Dental", "Sensodyne", "90g", "Higiene"),
    ("Escova de Dentes", "Colgate", "1un", "Higiene"),
    ("Fio Dental", "Oral-B", "50m", "Higiene"),
    ("Enxaguante Bucal", "Listerine", "500ml", "Higiene"),
    ("Papel Higiênico", "Personal", "12un", "Higiene"),
    ("Absorvente", "Always", "16un", "Higiene"),
    ("Protetor Solar FPS 50", "Nivea", "200ml", "Higiene"),
    ("Hidratante Corporal", "Nivea", "400ml", "Higiene"),
    ("Aparelho de Barbear", "Gillette", "2un", "Higiene"),
    ("Fralda Infantil M", "Pampers", "32un", "Bebê"),
    ("Fralda Infantil G", "Huggies", "28un", "Bebê"),
    ("Lenço Umedecido", "Huggies", "48un", "Bebê"),
    ("Fórmula Infantil", "Nan", "800g", "Bebê"),
    ("Fórmula Infantil", "Aptamil", "800g", "Bebê"),
    ("Cereal Infantil", "Mucilon", "360g", "Bebê"),
    ("Ração para Cães", "Pedigree", "10kg", "Pet"),
    ("Ração para Gatos", "Whiskas", "3kg", "Pet"),
    ("Sachê para Gatos", "Whiskas", "85g", "Pet"),
    ("Sachê para Cães", "Pedigree", "100g", "Pet"),
    ("Areia Sanitária para Gatos", "", "4kg", "Pet"),
]


async def seed():
    """Idempotent: adds any missing market/product and the base catalog (no prices)."""
    mids = []
    for entry in SEED_MARKETS:
        name, addr, region, color = entry[:4]
        city = entry[4] if len(entry) > 4 else CITY
        d = await db.supermarkets.find_one({"name": name})
        if d:
            await db.supermarkets.update_one(
                {"_id": d["_id"]},
                {"$set": {"address": addr, "region": region, "color": color, "city": city}})
            mid = str(d["_id"])
        else:
            mid = str((await db.supermarkets.insert_one(
                Supermarket(name=name, address=addr, region=region, color=color, city=city).to_mongo())).inserted_id)
        mids.append((mid, name))
    pids = []
    for name, brand, size, cat, base in SEED_PRODUCTS:
        key = product_key(name, brand, size)
        d = await db.products.find_one({"key": key})
        pid = str(d["_id"]) if d else str((await db.products.insert_one(Product(
            key=key, name=name, brand=brand, size=norm_size(size), category=cat).to_mongo())).inserted_id)
        pids.append((pid, base))
    for name, brand, size, cat in SEED_CATALOG:
        key = product_key(name, brand, size)
        if not await db.products.find_one({"key": key}, {"_id": 1}):
            await db.products.insert_one(Product(
                key=key, name=name, brand=brand, size=norm_size(size), category=cat).to_mongo())
    # Ofertas de exemplo (source="exemplo") removidas em 2026-12-08 por decisão
    # do Rafael: o app só trabalha com preços reais — de encartes lidos por IA
    # (source="upload_ia") ou informados por usuários (source="usuario").


app.include_router(api)
app.add_middleware(CORSMiddleware, allow_credentials=True, allow_origins=["*"], allow_methods=["*"],
                   allow_headers=["*"])
logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")


@app.on_event("startup")
async def startup():
    await seed()
    app.state.index_task = asyncio.create_task(ensure_indexes())


@app.on_event("shutdown")
async def shutdown_db_client():
    app.state.index_task.cancel()
    with suppress(asyncio.CancelledError):
        await app.state.index_task
    client.close()
