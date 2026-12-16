# Ride Mota — paquete gratis

Aplicación de taxis **Mota Transportación / Ride Mota** lista para publicar
fuera de Muse sin pagar, en Render free tier con subdominio tipo
`ridemota.onrender.com`.

**Empieza por [GUIA.md](GUIA.md)** — paso a paso en español simple.

- `server.js` — servidor Node sin dependencias (SQLite integrado).
- `public/index.html` — Pedir / Taxista / dueño oculto (5 toques en la M), ES/EN.
- `render.yaml` — Blueprint de Render (plan free).
- `bot/keep-alive.js` — bot que hace ping cada 10 minutos y avisa si se cae.
- `.github/workflows/keep-alive.yml` — el bot corriendo gratis en GitHub.

Correr local: `OWNER_USER=tu_usuario OWNER_PASS=tu_clave node server.js`
