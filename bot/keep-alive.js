// Bot keep-alive de Ride Mota — gratis, sin dependencias.
// Hace ping cada 10 minutos para que Render gratis no se duerma,
// y avisa si la página se cae (webhook opcional).
//
// Uso:  node bot/keep-alive.js https://ridemota.onrender.com
// Aviso opcional: pon la variable ALERT_WEBHOOK con una URL de webhook
// (por ejemplo de un servicio gratuito de alertas) y el bot manda un POST si se cae.
const url = (process.argv[2] || process.env.SITE_URL || 'https://ridemota.onrender.com').replace(/\/$/, '');
const webhook = process.env.ALERT_WEBHOOK || '';
const EVERY_MS = 10 * 60 * 1000; // 10 minutos
let wasDown = false;

async function ping() {
  const time = new Date().toLocaleString('es-US', { timeZone: 'America/New_York' });
  try {
    const res = await fetch(url + '/health', { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    console.log(`[${time}] ✅ ${url} despierto`);
    if (wasDown) { wasDown = false; await alert('✅ Ride Mota volvió a estar en línea: ' + url); }
  } catch (e) {
    console.log(`[${time}] ❌ ${url} no responde: ${e.message}`);
    if (!wasDown) { wasDown = true; await alert('❌ Ride Mota se cayó o no responde: ' + url + ' (' + e.message + ')'); }
  }
}
async function alert(text) {
  if (!webhook) { console.log('AVISO: ' + text + ' (sin webhook configurado)'); return; }
  try { await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }) }); } catch {}
}
console.log('Bot keep-alive iniciado para ' + url + ' — ping cada 10 minutos. Ctrl+C para parar.');
ping();
setInterval(ping, EVERY_MS);
