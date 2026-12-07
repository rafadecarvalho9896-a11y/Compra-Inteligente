# Publicação do Compra Inteligente nas lojas

Passo a passo para publicar o app na Google Play e na App Store.
Ordem importa: primeiro o servidor no ar, depois as lojas.

## 1. Hospedar o backend (pré-requisito de tudo)

O app precisa do backend FastAPI acessível pela internet.

1. **MongoDB Atlas** (grátis): criar conta em https://www.mongodb.com/atlas,
   criar um cluster gratuito (M0), um usuário de banco e liberar o acesso
   de rede (0.0.0.0/0). Guardar a string de conexão (`MONGO_URL`).
2. **Render** (plano gratuito para começar): https://render.com →
   New → Web Service → conectar este repositório GitHub.
   - Root Directory: `backend`
   - Build Command: `pip install -r requirements-deploy.txt`
   - Start Command: `uvicorn server:app --host 0.0.0.0 --port $PORT`
   - Variáveis de ambiente: `MONGO_URL` (do Atlas), `DB_NAME=compra_inteligente`,
     `JWT_SECRET` (uma frase secreta longa qualquer), `EMERGENT_LLM_KEY`
     (opcional por enquanto — sem ela, só a leitura de encartes por IA fica desligada)
   - Observação: o plano gratuito "dorme" após inatividade; o primeiro acesso
     pode demorar ~1 minuto. Para uso real, considerar o plano pago mais barato.
3. Anotar a URL pública do backend (ex.: `https://compra-inteligente.onrender.com`)
   e testar `GET /health` no navegador.

## 2. Apontar o app para o backend de produção

- No EAS (passo 3), configurar a variável `EXPO_PUBLIC_BACKEND_URL`
  com a URL pública do passo 1. Sem isso o app publicado não sai da tela de login.

## 3. Conta Expo / EAS (compilação na nuvem, sem precisar de Mac)

1. Criar conta gratuita em https://expo.dev
2. No computador: `npm install -g eas-cli`, `eas login`, `eas init`
   dentro de `frontend/` (isso cria o `eas.json` e o ID do projeto)
3. Builds: `eas build --platform android` (gera o .aab da Play Store)
   e `eas build --platform ios` (gera o .ipa da App Store)

## 4. Google Play (Android)

- Conta de desenvolvedor: **US$ 25, pagamento único** — https://play.google.com/console
- Identificador do app já configurado: `com.rafaelcarvalho.comprainteligente`
- Contas pessoais novas exigem **teste fechado com pelo menos 12 testadores
  por 14 dias** antes da publicação aberta. Dá para recrutar os testadores
  no próprio grupo de WhatsApp.
- Preparar: nome, descrição curta e completa, ícone, imagem de destaque,
  pelo menos 4 prints, categoria, classificação de conteúdo, formulário de
  segurança de dados e **URL de política de privacidade** (obrigatória —
  o app tem cadastro/login).
- Conta de teste para o revisor: criar um usuário de demonstração no app
  e informar e-mail/senha no campo "acesso ao app" do Play Console.

## 5. App Store (iPhone)

- Apple Developer Program: **US$ 99 por ano** — https://developer.apple.com/programs
- Identificador do app já configurado: `com.rafaelcarvalho.comprainteligente`
- Envio pelo EAS: `eas submit --platform ios` (sobe para o TestFlight/App Store Connect)
- Preparar: descrição, palavras-chave, prints (6,9" e 6,5"), URL de suporte,
  **URL de política de privacidade** e as respostas do questionário de privacidade.
- Revisão da Apple: em geral 1 a 3 dias; podem pedir ajustes.

## 6. Política de privacidade

- Página simples (pode ser uma página no portfólio) dizendo: quais dados o app
  guarda (e-mail, listas de compras), para quê (funcionamento do app), que não
  vende dados e como pedir exclusão da conta/dados (e-mail de contato).

## Resumo de custos

| Item | Custo |
| --- | --- |
| MongoDB Atlas (M0) | grátis |
| Render (inicial) | grátis |
| Expo/EAS | grátis para começar |
| Google Play Console | US$ 25 (único) |
| Apple Developer | US$ 99/ano |
