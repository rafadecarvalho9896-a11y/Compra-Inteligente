#!/usr/bin/env python3
"""Coletor automático de encartes do Compra Inteligente.

Busca o encarte vigente nas páginas oficiais dos mercados, baixa o PDF ou as
imagens das páginas e envia tudo para o endpoint /flyers/upload do backend
(que faz a leitura por IA e grava as ofertas). Deduplica pela URL de origem:
se o encarte não mudou desde a última coleta, não reenvia.

Uso:
  COMPRA_API=https://compra-inteligente-131o.onrender.com \
  COLLECTOR_EMAIL=... COLLECTOR_PASSWORD=... \
  python3 collector.py [--only martminas,bretas] [--force]

Estado: ~/.compra-collector-state.json (URLs já coletadas por mercado).
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"}
STATE_PATH = Path(os.environ.get("COLLECTOR_STATE", Path.home() / ".compra-collector-state.json"))
API = os.environ.get("COMPRA_API", "https://compra-inteligente-131o.onrender.com").rstrip("/")


def load_state() -> dict:
    try:
        return json.loads(STATE_PATH.read_text())
    except Exception:
        return {}


def save_state(state: dict) -> None:
    STATE_PATH.write_text(json.dumps(state, indent=1, ensure_ascii=False))


def get(url: str, **kw) -> requests.Response:
    r = requests.get(url, headers=UA, timeout=kw.pop("timeout", 40), **kw)
    r.raise_for_status()
    return r


def pdf_to_pages(pdf_bytes: bytes, tmp: Path) -> list[Path]:
    """Renderiza as páginas do PDF em PNG (pdftoppm; fallback PyMuPDF)."""
    src = tmp / "encarte.pdf"
    src.write_bytes(pdf_bytes)
    try:
        subprocess.run(["pdftoppm", "-png", "-r", "130", str(src), str(tmp / "pg")],
                       check=True, capture_output=True, timeout=180)
        pages = sorted(tmp.glob("pg-*.png"))
        if pages:
            return pages
    except Exception:
        pass
    import fitz  # PyMuPDF
    doc = fitz.open(str(src))
    pages = []
    for i, page in enumerate(doc):
        pix = page.get_pixmap(dpi=130)
        out = tmp / f"pg-{i + 1}.png"
        pix.save(str(out))
        pages.append(out)
    return pages


def fetch_martminas() -> list[dict]:
    """Página da loja → PDF regional (nome contém Juiz-de-Fora)."""
    html = get("https://www.martminas.com.br/loja/juiz-de-fora-teixeiras/").text
    pdfs = sorted(set(re.findall(r'href="(https?://[^"]+\.pdf)"', html)))
    pdfs.sort(key=lambda u: ("Juiz-de-Fora" not in u, u))
    if not pdfs:
        return []
    return [{"kind": "pdf", "url": pdfs[0], "valid_days": 7}]


def fetch_bretas() -> list[dict]:
    """PortaFolhetos: página de Juiz de Fora → edição atual → PDFs (CloudFront)."""
    html = get("https://www.portafolhetos.com.br/ofertas/juiz-de-fora/bretas/").text
    editions = sorted(set(re.findall(r'href="(/bretas/bretas-[^"]+-\d{5,})/?"', html)))
    if not editions:
        html = get("https://www.portafolhetos.com.br/bretas/").text
        editions = sorted(set(re.findall(r'href="(/bretas/bretas-[^"]+-\d{5,})/?"', html)))
    if not editions:
        return []
    page = get("https://www.portafolhetos.com.br" + editions[0]).text
    pdfs = sorted(set(re.findall(r'href="(https?://[^"]+\.pdf)"', page)))
    return [{"kind": "pdf", "url": u, "valid_days": 7} for u in pdfs]


def fetch_paisefilhos() -> list[dict]:
    """Página de ofertas → imagens PAG-NN das páginas do encarte vigente."""
    html = get("https://paisefilhossm.com.br/ofertas/").text
    imgs = sorted(set(re.findall(r'https?://paisefilhossm\.com\.br/wp-content/uploads/\d{4}/\d{2}/PAG-\d+-\d+\.png', html)))
    if not imgs:
        return []
    return [{"kind": "images", "urls": imgs, "valid_days": 4}]


FETCHERS = {
    "Mart Minas": fetch_martminas,
    "Bretas": fetch_bretas,
    "Pais & Filhos": fetch_paisefilhos,
}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="", help="nomes separados por vírgula")
    ap.add_argument("--force", action="store_true", help="recoleta mesmo sem mudança de URL")
    args = ap.parse_args()

    email = os.environ["COLLECTOR_EMAIL"]
    password = os.environ["COLLECTOR_PASSWORD"]
    s = requests.Session()
    r = s.post(f"{API}/api/auth/login", json={"email": email, "password": password}, timeout=60)
    if r.status_code != 200:
        r = s.post(f"{API}/api/auth/register",
                   json={"name": "Coletor de Encartes", "email": email, "password": password}, timeout=60)
    r.raise_for_status()
    auth = {"Authorization": f"Bearer {r.json()['access_token']}"}

    markets = s.get(f"{API}/api/supermarkets", headers=auth, timeout=60).json()
    by_name = {m["name"]: m["id"] for m in markets}
    state = load_state()
    only = {x.strip() for x in args.only.split(",") if x.strip()}
    summary = []

    for name, fetcher in FETCHERS.items():
        if only and name not in only:
            continue
        mid = next((v for k, v in by_name.items() if name.split()[0].lower() in k.lower()), None)
        if not mid:
            summary.append(f"{name}: mercado não encontrado no app")
            continue
        try:
            jobs = fetcher()
        except Exception as exc:
            summary.append(f"{name}: ERRO ao buscar a página ({type(exc).__name__})")
            continue
        if not jobs:
            summary.append(f"{name}: nenhum encarte encontrado na página")
            continue
        done = state.setdefault(name, [])
        collected = 0
        for job in jobs:
            key = job["url"] if job["kind"] == "pdf" else "|".join(job["urls"])
            if key in done and not args.force:
                continue
            try:
                with tempfile.TemporaryDirectory() as td:
                    tmp = Path(td)
                    if job["kind"] == "pdf":
                        pages = pdf_to_pages(get(job["url"]).content, tmp)
                    else:
                        pages = []
                        for i, u in enumerate(job["urls"]):
                            p = tmp / f"pg-{i + 1}.png"
                            p.write_bytes(get(u).content)
                            pages.append(p)
                    files = [("images", (p.name, p.read_bytes(), "image/png")) for p in pages]
                    resp = s.post(f"{API}/api/flyers/upload", headers=auth,
                                  data={"supermarket_id": mid, "valid_days": job["valid_days"]},
                                  files=files, timeout=600)
                    resp.raise_for_status()
                    data = resp.json()
                    collected += data["flyer"]["products_count"]
                    done.append(key)
            except Exception as exc:
                summary.append(f"{name}: ERRO ao coletar {key[:80]} ({type(exc).__name__}: {exc})")
        if collected:
            summary.append(f"{name}: {collected} produtos coletados")
        else:
            summary.append(f"{name}: sem novidade (encarte já coletado)")
    save_state(state)
    print("\n".join(summary))
    return 0


if __name__ == "__main__":
    sys.exit(main())
