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
    """GET com novas tentativas: o proxy até o PortaFolhetos falha de forma
    intermitente (ProxyError recorrente em 09-15/12/2026, inclusive nas
    coletas das 07:39 e 11:07) e volta a responder minutos depois.
    Espaçamento crescente até ~18 min no total (o proxy falha
    principalmente no começo da manhã; a coleta diária roda às 09:07
    desde 16/12/2026 por esse motivo). Só repete em erro de rede,
    nunca em HTTP 4xx/5xx."""
    import time
    timeout = kw.pop("timeout", 40)
    last_exc = None
    for attempt, wait in enumerate((0, 15, 45, 120, 300, 600)):
        if wait:
            time.sleep(wait)
        try:
            r = requests.get(url, headers=UA, timeout=timeout, **kw)
            r.raise_for_status()
            return r
        except (requests.exceptions.ProxyError,
                requests.exceptions.ConnectionError,
                requests.exceptions.Timeout) as exc:
            last_exc = exc
    raise last_exc


def sniff_ct(b: bytes) -> tuple[str, str]:
    """(extensão, content-type) pelos bytes mágicos do arquivo."""
    if b[:4] == b"\x89PNG":
        return ".png", "image/png"
    if b[:3] == b"\xff\xd8\xff":
        return ".jpg", "image/jpeg"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return ".webp", "image/webp"
    return ".png", "image/png"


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


THUMBOR_RE = re.compile(r'https?://na\.leafletscdn\.com/thumbor/[^"]*?/com\.br/data/\d+/\d+/(\d+)\.jpg[^"]*')


def portafolhetos_images(edition_url: str) -> list[str]:
    """Colhe as imagens das páginas de uma edição do PortaFolhetos.

    A página da edição traz a imagem da pág. 1; as demais vêm nas versões
    paginadas (?page=N). Prefere a variante /0x0/ (tamanho original).
    """
    found: dict[int, str] = {}

    def harvest(html: str) -> int:
        new = 0
        for m in THUMBOR_RE.finditer(html):
            url, num = m.group(0), int(m.group(1))
            if num not in found or "/0x0/" in url:
                if num not in found:
                    new += 1
                found[num] = url
        return new

    harvest(get(edition_url).text)
    stale = 0
    for n in range(2, 17):
        if harvest(get(f"{edition_url}?page={n}").text) == 0:
            stale += 1
            if stale >= 2:
                break
        else:
            stale = 0
    return [found[k] for k in sorted(found)]


def fetch_portafolhetos(chain: str, prefer: tuple = ("ofertas-da-semana", "semanal"),
                        strict: bool = False, newest_wins: bool = False) -> list[dict]:
    """PortaFolhetos/Juiz de Fora → edição vigente da rede → imagens das páginas.

    (Os PDFs via CloudFront que a página linka NÃO são o encarte — são arquivos
    de anunciantes; o encarte de verdade é servido como imagens leafletscdn.)

    A página "Juiz de Fora" lista edições de TODAS as regiões (verificado em
    14/12/2026: Assaí com ofertas-go/rn/sp e uma edição do Mato Grosso do Sul;
    Bretas só com edições de Goiás). Por isso:
    - strict=True: só aceita edição cujo slug contém um dos trechos de
      `prefer`; sem match, retorna [] (sem encarte é melhor que preço de
      outro estado). Usado no Assaí (ofertas-mg) e no BH (ofertas-varejo,
      porque a "ofertas-da-semana" dele é a edição atacado).
    - newest_wins=True: entre os tipos preferidos, vence a edição mais nova
      (Bahamas: a quinzena de Natal de 14/12 perdia para o "show" velho de
      07/12 já coletado, e o encarte novo nunca entrava).
    """
    html = get(f"https://www.portafolhetos.com.br/ofertas/juiz-de-fora/{chain}/").text
    editions = sorted(set(re.findall(r'href="(/' + chain + r'/' + chain + r'-[^"]+-\d{5,})/?"', html)))
    if not editions:
        return []
    # Dentro da preferência, a edição mais nova é a de maior id no fim da URL.
    # (Ordenar só alfabeticamente pegava a edição antiga: em 11/12 o Assaí tinha
    # ofertas-mg de 09/12 e de 11/12, e o coletor escolhia a de 09/12, já
    # coletada, perdendo o encarte novo.)
    def edition_id(e: str) -> int:
        return int(re.search(r'-(\d{5,})/?$', e).group(1))
    chosen = None
    if newest_wins:
        candidates = [e for e in editions if any(p in e for p in prefer)]
        if candidates:
            chosen = max(candidates, key=edition_id)
    else:
        for pref in prefer:
            candidates = [e for e in editions if pref in e]
            if candidates:
                chosen = max(candidates, key=edition_id)
                break
    if chosen is None:
        if strict:
            return []
        chosen = max(editions, key=edition_id)
    imgs = portafolhetos_images("https://www.portafolhetos.com.br" + chosen)
    if not imgs:
        return []
    return [{"kind": "images", "urls": imgs, "valid_days": 7}]


def fetch_bretas() -> list[dict]:
    # DESATIVADO em 14/12/2026: as edições do Bretas no PortaFolhetos são de
    # GOIÁS ("ofertas válidas para as lojas Bretas de Goiás" impresso no
    # encarte) — o Bretas de MG foi vendido ao Supermercados BH em 2025 e não
    # há encarte de Juiz de Fora. Coletar preço de GO pro app de JF é erro.
    # Reativar só se surgir edição MG/JF ou por decisão do Rafael.
    return []


def fetch_carrefour() -> list[dict]:
    return fetch_portafolhetos("carrefour")


def fetch_paisefilhos() -> list[dict]:
    """Página de ofertas → imagens PAG-NN das páginas do encarte vigente."""
    html = get("https://paisefilhossm.com.br/ofertas/").text
    imgs = sorted(set(re.findall(r'https?://paisefilhossm\.com\.br/wp-content/uploads/\d{4}/\d{2}/PAG-\d+-\d+\.png', html)))
    if not imgs:
        return []
    return [{"kind": "images", "urls": imgs, "valid_days": 4}]


KIMBI_RE = re.compile(
    r'https?://na\.kimbicdn\.com/thumbor/[^"]*?/com\.br/data/\d+/(\d+)/(\d+)\.jpg[^"]*')


def fetch_cataloguethisweek(slug: str, valid_days: int) -> list[dict]:
    """Fonte alternativa (CatalogueThisWeek) p/ quando o proxy até o
    PortaFolhetos falha — como em 11–14/12/2026, quatro dias seguidos.

    ATENÇÃO à região: a página nacional mostra UMA edição por rede, de região
    arbitrária (em 14/12/2026: Assaí = Mato Grosso do Sul, Bretas = Goiás,
    Supermercados BH = edição atacado). Por isso o fallback só é ligado para
    redes cuja edição nacional é segura: Bahamas (rede da Zona da Mata/JF,
    edição impressa "Zona da Mata e Campo das Vertentes") e Carrefour
    (encarte nacional "todas as lojas Hiper e Bairro", validade impressa de
    1 dia). Assaí, Bretas e BH NÃO têm fallback: preço de outro estado é
    pior que encarte atrasado. A validade impressa no encarte continua
    mandando no backend; valid_days é só o padrão se ela estiver ilegível.
    """
    html = get(f"https://cataloguethisweek.com/br/{slug}/").text
    pages: dict[int, dict[int, str]] = {}
    for m in KIMBI_RE.finditer(html):
        url, edition, num = m.group(0), int(m.group(1)), int(m.group(2))
        slot = pages.setdefault(edition, {})
        if num not in slot or "/0x0/" in url:
            slot[num] = url
    if not pages:
        return []
    # edição vigente = maior id (as demais são miniaturas de edições antigas)
    edition = max(pages)
    imgs = [pages[edition][k] for k in sorted(pages[edition])]
    return [{"kind": "images", "urls": imgs, "valid_days": valid_days,
             "edition_id": edition, "source": "fonte alternativa"}]


def fetch_bramil() -> list[dict]:
    """Home do Bramil → PDF do folheto vigente (wp-content/uploads)."""
    html = get("https://bramil.com.br/").text
    pdfs = sorted(set(re.findall(r'href="(https?://[^"]+\.pdf)"', html)))
    return [{"kind": "pdf", "url": u, "valid_days": 7} for u in pdfs]


def fetch_royal() -> list[dict]:
    """Pasta pública do Drive com os encartes do Royal de Três Rios
    (linkada em royalsupermercados.com.br/institucional/pagina/encartes).
    Coleta todos os PDFs da pasta, menos catálogos institucionais."""
    folder = "1T8aNB9gNQYw7knqJBZb6ApbNFSOyyRqL"  # Encartes - TRÊS RIOS
    html = get(f"https://drive.google.com/embeddedfolderview?id={folder}#list").text
    jobs = []
    for fid, title in re.findall(r'/file/d/([A-Za-z0-9_-]+).*?>([^<]{3,80})<', html, re.S):
        title = title.strip()
        if not title.lower().endswith(".pdf") or "catálogo" in title.lower() or "catalogo" in title.lower():
            continue
        jobs.append({"kind": "pdf",
                     "url": f"https://drive.google.com/uc?export=download&id={fid}",
                     "valid_days": 7})
    return jobs


FETCHERS = {
    # nome exibido: (buscador, trecho p/ casar com o nome do mercado no app,
    #                slug do fallback CatalogueThisWeek ou None, valid_days do fallback)
    "Mart Minas": (fetch_martminas, "mart minas", None, 7),
    # Bretas fora da coleta desde 14/12/2026 (só há edição de Goiás; ver fetch_bretas)
    "Carrefour": (fetch_carrefour, "carrefour", "carrefour", 1),
    "Pais & Filhos": (fetch_paisefilhos, "pais", None, 4),
    "Bahamas": (lambda: fetch_portafolhetos(
        "bahamas-supermercados", prefer=("ofertas-show", "ofertas-da-quinzena"),
        newest_wins=True),
        "bahamas", "bahamas-supermercados", 7),
    "Supermercados BH": (lambda: fetch_portafolhetos(
        "supermercados-bh", prefer=("ofertas-varejo",), strict=True),
        "supermercados bh", None, 7),
    "Assaí": (lambda: fetch_portafolhetos(
        "assai-atacadista", prefer=("ofertas-mg",), strict=True), "assa", None, 7),
    # Três Rios - RJ (adicionados em 2026-12-27)
    "Bramil": (fetch_bramil, "bramil", None, 7),
    "Royal": (fetch_royal, "royal", None, 7),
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

    for name, (fetcher, match, fallback_slug, fallback_days) in FETCHERS.items():
        if only and name not in only:
            continue
        mid = next((v for k, v in by_name.items() if match in k.lower()), None)
        if not mid:
            summary.append(f"{name}: mercado não encontrado no app")
            continue
        try:
            jobs = fetcher()
        except (requests.exceptions.ProxyError,
                requests.exceptions.ConnectionError,
                requests.exceptions.Timeout) as exc:
            if not fallback_slug:
                summary.append(f"{name}: ERRO ao buscar a página ({type(exc).__name__})")
                continue
            try:
                jobs = fetch_cataloguethisweek(fallback_slug, fallback_days)
            except Exception as exc2:
                summary.append(f"{name}: ERRO ao buscar a página ({type(exc).__name__}; "
                               f"fonte alternativa também falhou: {type(exc2).__name__})")
                continue
        except Exception as exc:
            summary.append(f"{name}: ERRO ao buscar a página ({type(exc).__name__})")
            continue
        if not jobs:
            summary.append(f"{name}: nenhum encarte encontrado na página")
            continue
        done = state.setdefault(name, [])
        collected = 0
        via_fallback = False
        for job in jobs:
            key = job["url"] if job["kind"] == "pdf" else "|".join(job["urls"])
            # dedupe também pelo id da edição: a mesma edição pode vir do
            # PortaFolhetos (leafletscdn) ou da fonte alternativa (kimbicdn)
            # com URLs diferentes
            edition_id = job.get("edition_id")
            if edition_id is None and job["kind"] == "images":
                m = re.search(r'/com\.br/data/\d+/(\d+)/\d+\.jpg', job["urls"][0])
                edition_id = int(m.group(1)) if m else None
            already = key in done or (
                edition_id is not None
                and any(f"/data/" in k and f"/{edition_id}/" in k for k in done))
            if already and not args.force:
                continue
            try:
                with tempfile.TemporaryDirectory() as td:
                    tmp = Path(td)
                    if job["kind"] == "pdf":
                        pages = [(p.read_bytes(), "image/png") for p in pdf_to_pages(get(job["url"]).content, tmp)]
                    else:
                        pages = []
                        for u in job["urls"]:
                            raw = get(u).content
                            pages.append((raw, sniff_ct(raw)[1]))
                    from datetime import datetime, timezone
                    import time as _t
                    started = datetime.now(timezone.utc)
                    count = None
                    last_exc = None
                    # O proxy também derruba o upload pro backend (14/12/2026:
                    # Bahamas/Bretas/Assaí falharam no POST). Tenta de novo com
                    # espera crescente; antes de reenviar, confirma na lista de
                    # encartes se a tentativa anterior pousou sem resposta,
                    # pra não duplicar. Erro HTTP (ex.: 502 = cota do Gemini)
                    # NÃO repete.
                    for wait in (0, 30, 60, 120):
                        if wait:
                            _t.sleep(wait)
                            try:
                                fl = s.get(f"{API}/api/flyers", headers=auth, timeout=60).json()
                                fresh = [f for f in fl if f["supermarket_id"] == mid
                                         and datetime.fromisoformat(
                                             f["created_at"].replace("Z", "+00:00")) >= started]
                                if fresh:
                                    count = fresh[0]["products_count"]
                                    break
                            except Exception:
                                pass
                        files = [("images", (f"pg-{i + 1}", raw, ct))
                                 for i, (raw, ct) in enumerate(pages)]
                        try:
                            resp = s.post(f"{API}/api/flyers/upload", headers=auth,
                                          data={"supermarket_id": mid,
                                                "valid_days": job["valid_days"]},
                                          files=files, timeout=600)
                            resp.raise_for_status()
                            count = resp.json()["flyer"]["products_count"]
                            break
                        except (requests.exceptions.ProxyError,
                                requests.exceptions.ConnectionError,
                                requests.exceptions.Timeout) as exc:
                            last_exc = exc
                    if count is None:
                        raise last_exc
                    if count == 0:
                        # 0 produtos = leitura por IA falhou (cota gratuita
                        # do Gemini esgotada, 14-15/12/2026). NÃO marcar
                        # como coletado: a próxima coleta tenta de novo.
                        # (Antes marcava, e o encarte nunca completava.)
                        summary.append(
                            f"{name}: 0 produtos lidos (cota do Gemini?), "
                            "entra na próxima coleta")
                        continue
                    collected += count
                    if job.get("source"):
                        via_fallback = True
                    done.append(key)
            except Exception as exc:
                summary.append(f"{name}: ERRO ao coletar {key[:80]} ({type(exc).__name__}: {exc})")
        if collected:
            suffix = " (via fonte alternativa)" if via_fallback else ""
            summary.append(f"{name}: {collected} produtos coletados{suffix}")
        elif not any(line.startswith(f"{name}: ERRO") for line in summary):
            summary.append(f"{name}: sem novidade (encarte já coletado)")
    save_state(state)
    print("\n".join(summary))
    return 0


if __name__ == "__main__":
    sys.exit(main())
