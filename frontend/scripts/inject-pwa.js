// Injeta as tags de PWA (manifest, ícone Apple, theme-color) no dist/index.html.
// Necessário porque o export web roda com output "single" (SPA), que ignora o app/+html.tsx.
const fs = require("fs");
const path = require("path");

const file = path.join(process.cwd(), "dist", "index.html");
let html = fs.readFileSync(file, "utf8");

if (html.includes('rel="manifest"')) {
  console.log("inject-pwa: tags já presentes, nada a fazer");
  process.exit(0);
}

const tags = [
  '<link rel="manifest" href="/manifest.json" />',
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
  '<meta name="theme-color" content="#12462A" />',
  '<meta name="mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
  '<meta name="apple-mobile-web-app-title" content="Compra Inteligente" />',
].join("\n");

if (!html.includes("</head>")) {
  console.error("inject-pwa: </head> não encontrado no index.html");
  process.exit(1);
}

html = html.replace("</head>", tags + "\n</head>");
fs.writeFileSync(file, html);
console.log("inject-pwa: tags inseridas no dist/index.html");
