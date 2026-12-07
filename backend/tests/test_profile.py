"""Testes do perfil do usuário: PATCH /auth/me com nome, telefone, cidade, região e foto."""
import os
import uuid

import pytest
import requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")

# PNG de 1x1 transparente em base64
PNG_1PX = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


@pytest.fixture(scope="module")
def session():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="module")
def auth(session):
    email = f"perfil-{uuid.uuid4().hex[:8]}@example.com"
    r = session.post(f"{BASE}/api/auth/register",
                     json={"name": "Maria Teste", "email": email, "password": "senha123"})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_me_traz_campos_de_perfil_vazios(session, auth):
    me = session.get(f"{BASE}/api/auth/me", headers=auth).json()
    assert me["phone"] == ""
    assert me["city"] == ""
    assert me["avatar"] == ""


def test_atualiza_nome_telefone_cidade(session, auth):
    r = session.patch(f"{BASE}/api/auth/me", headers=auth,
                      json={"name": "Maria Silva", "phone": "(32) 99999-0000", "city": "Juiz de Fora - MG"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["name"] == "Maria Silva"
    assert body["phone"] == "(32) 99999-0000"
    assert body["city"] == "Juiz de Fora - MG"
    me = session.get(f"{BASE}/api/auth/me", headers=auth).json()
    assert me["name"] == "Maria Silva" and me["phone"] == "(32) 99999-0000"


def test_atualiza_so_regiao_como_antes(session, auth):
    r = session.patch(f"{BASE}/api/auth/me", headers=auth, json={"region": "São Mateus"})
    assert r.status_code == 200
    assert r.json()["region"] == "São Mateus"
    # campos anteriores preservados
    assert r.json()["name"] == "Maria Silva"


def test_atualiza_e_remove_foto(session, auth):
    r = session.patch(f"{BASE}/api/auth/me", headers=auth, json={"avatar": PNG_1PX})
    assert r.status_code == 200, r.text
    assert r.json()["avatar"] == PNG_1PX
    r = session.patch(f"{BASE}/api/auth/me", headers=auth, json={"avatar": ""})
    assert r.status_code == 200
    assert r.json()["avatar"] == ""


def test_foto_invalida_rejeitada(session, auth):
    r = session.patch(f"{BASE}/api/auth/me", headers=auth, json={"avatar": "nao-e-uma-imagem"})
    assert r.status_code == 422


def test_foto_gigante_rejeitada(session, auth):
    big = "data:image/png;base64," + "A" * 700_001
    r = session.patch(f"{BASE}/api/auth/me", headers=auth, json={"avatar": big})
    assert r.status_code == 413


def test_nome_vazio_rejeitado(session, auth):
    r = session.patch(f"{BASE}/api/auth/me", headers=auth, json={"name": "   "})
    assert r.status_code == 422
