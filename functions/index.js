// Lectura de rutinas con IA (Claude) para Ronda. La clave vive como secreto del servidor.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const Anthropic = require('@anthropic-ai/sdk');

initializeApp();
const KEY = defineSecret('ANTHROPIC_API_KEY');
const LIMITE_DIARIO = 15;
const PROMPT = `Eres un entrenador de CrossFit/funcional. Convierte la rutina de la foto o del texto en JSON. Responde SOLO un objeto JSON con esta forma exacta:
{"title":string,"date":string|null,"blocks":[{"name":string,"type":"amrap"|"fortime"|"rounds"|"emom"|"tabata"|"sets","minutes":number|null,"rounds":number|null,"scheme":number[]|null,"rest":number|null,"note":string|null,"exercises":[{"name":string,"reps":number|null,"scheme":number[]|null,"unit":"reps"|"cal"|"m"|"s"|"kg","note":string|null,"orig":string|null,"how":string|null}]}]}
Reglas:
- Un bloque por cada sección (entrada en calor, partes del WOD, fuerza, core, vuelta a la calma...). Nombres cortos en español, como en el original.
- AMRAP N' -> type "amrap", minutes N. EMOM N -> "emom", minutes N. Tabata -> "tabata". "21-15-9" o "por tiempo" -> "fortime". "N rondas" -> "rounds", rounds N. Series de fuerza (4x10, 5x5) -> "sets", rounds = series, reps por ejercicio, rest en segundos si lo dice.
- Esquemas de reps que bajan o suben (25-20-15-10-5): ponlos en "scheme". Si el esquema vale para todos los ejercicios del bloque, ponlo en el bloque; si es de un ejercicio, en el ejercicio.
- Distancias en metros: unit "m"; calorías: "cal"; isométricos en segundos: "s". Pesos (kg/lb) o variantes van en "note".
- "name" del ejercicio: el nombre más conocido en español de Argentina, claro para cualquiera que va al gimnasio, sin siglas ni jerga en inglés. Ejemplos: DU -> "Saltos dobles a la soga"; C2B -> "Dominadas al pecho"; T2B -> "Pies a la barra"; KB -> "pesa rusa"; DB -> "mancuerna"; Box step over -> "Subidas al cajón pasando al otro lado"; Power clean -> "Cargada de potencia". Si el nombre en inglés es el que usa todo el mundo (burpees, wall ball, thruster, devil press), dejalo y aclaralo entre paréntesis.
- "orig": cómo está escrito en la hoja, solo si es distinto de "name"; si no, null.
- "how": una frase corta (máximo 15 palabras) que explique cómo se hace, en español rioplatense (vos).
- No inventes ejercicios. Si algo no se lee, omítelo.`;

exports.leerRutina = onCall(
  { region: 'southamerica-east1', secrets: [KEY], timeoutSeconds: 120, memory: '512MiB', invoker: 'public', cors: true },
  async (req) => {
    try { return await leer(req); } catch (e) {
      if (e instanceof HttpsError) throw e;
      console.error('leerRutina', e);
      throw new HttpsError('internal', 'Error del servidor: ' + String((e && e.message) || e).slice(0, 160));
    }
  }
);

async function leer(req) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Iniciá sesión para leer tu rutina.');
  const imgs = (req.data && Array.isArray(req.data.images)) ? req.data.images : [];
  const text = (req.data && typeof req.data.text === 'string') ? req.data.text.slice(0, 8000) : '';
  if (!imgs.length && !text.trim()) throw new HttpsError('invalid-argument', 'Mandá una foto o el texto de la rutina.');
  if (imgs.length > 4 || imgs.some((b) => typeof b !== 'string' || b.length > 4_000_000)) throw new HttpsError('invalid-argument', 'Foto inválida.');

  const db = getFirestore();
  const dia = new Date().toISOString().slice(0, 10);
  const ref = db.doc(`lecturas/${req.auth.uid}_${dia}`);
  await db.runTransaction(async (t) => {
    const d = await t.get(ref);
    const n = (d.exists ? d.data().n : 0) + 1;
    if (n > LIMITE_DIARIO) throw new HttpsError('resource-exhausted', 'Llegaste al límite de lecturas de hoy. Probá mañana.');
    t.set(ref, { n, uid: req.auth.uid, dia });
  });

  const content = imgs.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }));
  content.push({ type: 'text', text: PROMPT + (text.trim() ? '\n\nTexto de la rutina:\n' + text : '\n\nLa rutina está en la imagen adjunta.') });

  const client = new Anthropic({ apiKey: KEY.value() });
  let msg;
  try {
    msg = await client.messages.create({ model: 'claude-sonnet-5-5', max_tokens: 12000, messages: [{ role: 'user', content }] });
  } catch (e) {
    console.error('Claude', e && e.status, e && e.message);
    throw new HttpsError('unavailable', 'No pudimos leer la rutina ahora (servicio ' + ((e && e.status) || 'sin respuesta') + '). Probá de nuevo en un rato.');
  }
  const out = msg.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  const a = out.indexOf('{'), b = out.lastIndexOf('}');
  let routine = null;
  try { routine = JSON.parse(out.slice(a, b + 1)); } catch (e) { routine = null; }
  if (!routine || !Array.isArray(routine.blocks) || !routine.blocks.length) { console.error('Sin rutina', msg.stop_reason, out.slice(0, 300)); throw new HttpsError('not-found', 'No encontré una rutina en eso' + (msg.stop_reason === 'max_tokens' ? ' (la rutina es muy larga)' : '') + '.'); }
  return { routine };
}
