# Compra Inteligente – PRD

## Original problem
Mobile app (pt-BR) for comparing supermarket flyers (encartes) in Juiz de Fora - MG. Free for users. Core: AI-based flyer registration, price comparison per product and per basket, lowest price identification, price history, promo alerts, brand/size comparison, offers by region. Family-shared list deferred. Brand design: deep green / bright green / promo yellow poster.

## User choices
Gemini 3 Flash vision (Emergent LLM key) · flyer photo upload + sample JF seed data · email/password JWT login · family sharing next phase.

## Architecture
- Expo Router (tabs: Início, Lista, Encartes, Comparar; NativeTabs on iOS 26+) + modals (add-item, flyer-upload) + product/[id], flyer/[id], history, alerts.
- FastAPI + MongoDB. Collections: users, supermarkets, flyers, products (normalized key name|brand|size), offers (price, regular_price, valid_from/until, source, confidence, needs_review, updated_at), list_items, comparisons, alerts.
- AI: Gemini 3 Flash extracts JSON products → rule-based equivalence (normalized size units, exact key, same brand+size fuzzy/token match) → low confidence flagged for review.

## Implemented (2026-06)
- JWT auth (register/login/me)
- Dashboard: savings, active flyers, markets, list count, triggered alerts, top deals
- Shopping list with catalog search, category chips, manual items, qty/check
- Flyer center with region chips, AI upload (gallery/camera with permission flow), flyer detail
- Basket comparison per market (ranking, missing items, savings, split-purchase best mix), save to history
- Product detail: current prices by market, weekly price history chart, alternatives by brand/size, price alerts
- Seed: 5 JF markets, 23 products, 6 weeks of offers (marked "exemplo")

## Backlog
- P1: Family-shared list; review screen for low-confidence products; PDF flyer upload; automated weekly flyer fetching (n8n-like scheduler)
- P2: Ads/premium plans, supermarket partnerships, push alerts, map of markets
