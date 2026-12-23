import { findRule, fillTemplate, pickVariant, normalize, byAny } from './match.js';
import { NEW_RULES } from './new-rules.js';
import * as ai from './ai.js';
import { SHLOMI_JPG } from './photo.js';
import * as meta from './meta.js';
import { adminPage } from './admin.js';
import { privacyPage, deletionPage } from './pages.js';
import { esc } from './util.js';
import * as flow from './flow.js';
import * as faq from './faq.js';
import * as area from './area.js';

const HOUR = 3600;
const TOKEN_REFRESH_AFTER = 20 * 24 * HOUR; // הטוקן תקף 60 יום; מחדשים כל 20
const MAX_ATTEMPTS = 3;
const DRAIN_BATCH = 20; // מגבלת קריאות חיצוניות לבקשה בתוכנית החינמית

const now = () => Math.floor(Date.now() / 1000);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/webhook' && request.method === 'GET') return verifyWebhook(url, env);
    if (path === '/webhook' && request.method === 'POST') return receiveWebhook(request, env, ctx);
    if (path === '/shlomi.jpg') {
      const bytes = Uint8Array.from(atob(SHLOMI_JPG), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' } });
    }
    if (path === '/privacy') return html(privacyPage(env));
    if (path === '/data-deletion') return html(deletionPage(env));
    if (path === '/callback') return oauthCallback(url, env);

    if (path.startsWith('/api/')) return api(request, url, env);

    if (path === '/' || path.startsWith('/admin') || path === '/connect') {
      if (!isAdmin(request, env)) {
        return new Response('נדרשת סיסמה', {
          status: 401,
          headers: { 'WWW-Authenticate': 'Basic realm="admin", charset="UTF-8"' },
        });
      }
      if (path === '/connect') return connect(url, env);
      if (request.method === 'POST') {
        if (!sameOrigin(request, url)) return new Response('bad origin', { status: 403 });
        return adminAction(request, env);
      }
      return renderAdmin(url, env);
    }
    return new Response('Not found', { status: 404 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(Promise.all([drainQueue(env), addNewRules(env).catch((e) => console.error('new rules', e.message)), maybeRefreshToken(env), purgeOld(env), summarizeLeads(env).catch((e) => console.error('summary', e.message))]));
  },
};

// ---------- Webhook ----------

function verifyWebhook(url, env) {
  const ok = url.searchParams.get('hub.mode') === 'subscribe'
    && url.searchParams.get('hub.verify_token') === env.VERIFY_TOKEN;
  return ok
    ? new Response(url.searchParams.get('hub.challenge'))
    : new Response('forbidden', { status: 403 });
}

async function receiveWebhook(request, env, ctx) {
  const raw = await request.text();
  // מטא חותמת לפעמים עם ה-App secret של האפליקציה (Basic) ולא עם ה-Instagram app secret, אז בודקים את שניהם
  const sig = request.headers.get('X-Hub-Signature-256');
  let valid = false;
  for (const secret of [env.IG_APP_SECRET, env.META_APP_SECRET]) {
    if (secret && await meta.verifySignature(secret, raw, sig)) { valid = true; break; }
  }
  if (!valid) {
    console.log('bad signature: check IG_APP_SECRET / META_APP_SECRET');
    return new Response('bad signature', { status: 401 });
  }
  // אפליקציית מטא אחת שולחת את כל ה-webhooks לכתובת אחת. אם יש חשבון נוסף (למשל החשבון האנגלי)
  // שרץ ב-Worker משלו, מעבירים אליו את אותה בקשה בדיוק, עם אותה חתימה
  if (env.FORWARD_URL) {
    ctx.waitUntil(fetch(env.FORWARD_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: raw,
    }).catch((e) => console.error('forward', e.message)));
  }
  // עונים למטא מיד, והעבודה ממשיכה ברקע
  ctx.waitUntil(handleEvents(JSON.parse(raw), env).catch((e) => console.error('webhook', e)));
  return new Response('ok');
}

async function handleEvents(payload, env) {
  // רישום קצר של כל אירוע, כדי שאפשר יהיה לראות ב-wrangler tail מה מגיע
  console.log('webhook', JSON.stringify(payload).slice(0, 800));
  const s = await getSettings(env);
  if (!s.token) return console.log('no token');
  const { results: rules } = await env.DB.prepare('SELECT * FROM rules WHERE active = 1').all();

  for (const entry of payload.entry || []) {
    // FILTER_BY_ACCOUNT=1: מטפלים רק באירועים של החשבון המחובר (כשכמה חשבונות חולקים אפליקציה אחת)
    if (env.FILTER_BY_ACCOUNT === '1' && entry.id && String(entry.id) !== String(s.ig_user_id)) {
      console.log('skip entry of another account', entry.id);
      continue;
    }
    for (const change of entry.changes || []) {
      if (change.field !== 'comments') continue;
      const v = change.value || {};
      if (!v.id || v.from?.id === s.ig_user_id) continue; // לא עונים לתגובות של עצמנו
      const rule = findRule(rules, 'comment', v.media?.id, v.text);
      console.log('comment', JSON.stringify(v.text), rule ? `rule ${rule.id}` : `no rule (of ${rules.length})`);
      if (rule?.flow) {
        await routeFlow(env, s, { event_id: v.id, source: 'comment', rule, user_id: v.from?.id, username: v.from?.username || '', text: v.text });
        continue;
      }
      // "כל תגובה": לא על שיחה בין מגיבים, לא על נושא רגיש, ופעם אחת לכל אדם
      if (rule && byAny(rule, v.text) && (v.parent_id || await skipAny(env, rule, v.from?.username, v.text))) continue;
      if (rule) await enqueue(env, {
        event_id: v.id, source: 'comment', rule, recipient_id: null,
        username: v.from?.username || '', text: v.text,
      });
    }

    for (const m of entry.messaging || []) {
      if (m.postback?.payload) {
        const pb = m.postback.payload;
        if (/^(GATE|FOLLOWED):/.test(pb)) {
          await handleGate(env, s, m.sender.id, pb).catch((e) => console.error('gate', e.message));
        } else {
          // לחיצה על כפתור בתפריט: כמו תשובה בכפתור מהיר
          await continueFlow(env, s, m.sender.id, { mid: m.postback.mid || `pb:${m.sender.id}:${m.timestamp}`, text: m.postback.title || '', quick_reply: { payload: pb } }, 'dm', rules)
            .catch((e) => console.error('postback', e.message));
        }
        continue;
      }
      const msg = m.message;
      if (!msg?.mid || msg.is_echo || msg.is_deleted || !msg.text) continue;
      if (m.sender?.id === s.ig_user_id) continue;
      const source = msg.reply_to?.story ? 'story' : 'dm';
      // "#איפוס" מחשבון בדיקה (TEST_USERNAMES): מוחק את הליד שלו כדי לבדוק מהתחלה
      if (RESET.test((msg.text || '').trim()) && await resetTestUser(env, s, m.sender.id)) continue;
      const original = msg.text;
      let unknown = false;
      // הודעה חופשית שהכללים לא מבינים: Gemini מתרגם אותה לשאלה קבועה (אם הוגדר מפתח)
      // לא כשהבוט מחכה לתשובה (עיר, גיל, סניף, טלפון, הודעה לשלומי) ולא אחרי ששלומי לקח את השיחה
      const status0 = await env.DB.prepare('SELECT status FROM leads WHERE user_id = ?').bind(m.sender.id).first('status');
      if (!m.postback && !msg.quick_reply && !understood(msg.text) && !AI_SKIP.has(status0)) {
        const canon = env.GEMINI_API_KEY ? await ai.understand(env, msg.text) : null;
        if (canon) msg.text = canon;
        // שאלה שגם ה-AI לא הבין: לרשימה השבועית לשלומי
        else unknown = faq.isQuestion(original) && ai.worthAsking(original);
      }
      await handleDm(env, s, m, msg, source, rules);
      await logMessage(env, m.sender.id, original, unknown);
    }
  }
  await drainQueue(env, s);
}

async function enqueue(env, e) {
  // INSERT OR IGNORE: אם מטא שולחת את אותו אירוע פעמיים, נשלחת רק הודעה אחת
  await env.DB.prepare(
    `INSERT OR IGNORE INTO sends (event_id, source, rule_id, recipient_id, username, incoming_text, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
  ).bind(e.event_id, e.source, e.rule.id, e.recipient_id, e.username, (e.text || '').slice(0, 500), now()).run();
}

// ---------- שאלון ----------

const FLOW_TTL = 24 * HOUR; // אחרי יממה בלי תשובה השאלון נסגר (וגם מטא מרשה לענות רק 24 שעות)

// רושמים את האירוע. false = מטא שלחה אותו פעמיים וכבר טיפלנו בו
async function claimEvent(env, e) {
  const ins = await env.DB.prepare(
    `INSERT OR IGNORE INTO sends (event_id, source, rule_id, recipient_id, username, incoming_text, status, created_at, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, 'sending', ?, ?)`,
  ).bind(e.event_id, e.source, e.rule.id, e.user_id, e.username, (e.text || '').slice(0, 500), now(), now()).run();
  return Boolean(ins.meta.changes);
}

// מילה של השאלון הופיעה. שאלה מקבלת תשובה, בקשה לפרטים פותחת שאלון, ומילה אגבית לא מפעילה כלום
async function routeFlow(env, s, e) {
  if (!e.user_id) return;
  if (faq.isPersonal(e.text)) return handOff(env, s, e);
  const d = faq.decide(e.text, e.rule.keyword);
  console.log('route', d.action);
  if (d.action === 'flow') return startFlow(env, s, e, faq.GREET_ONLY.test(`${normalize(e.text)} `));
  if (d.action === 'ignore') return;
  // שאלה בתגובה שאין לנו תשובה עליה: משאירים לשלומי לענות בתגובות
  if (d.action === 'human' && e.source === 'comment') return;
  if (d.action === 'sensitive') return handOff(env, s, e, faq.SENSITIVE_TEXT);
  if (!await claimEvent(env, e)) return;
  if (d.action === 'answer') {
    const known = await env.DB.prepare('SELECT status, answers FROM leads WHERE user_id = ?').bind(e.user_id).first();
    const busy = known && (['active', 'phone', 'waiting'].includes(known.status) || JSON.parse(known.answers || '{}').area);
    if (!busy) return startArea(env, s, e);
  }
  const lead = await env.DB.prepare('SELECT status FROM leads WHERE user_id = ?').bind(e.user_id).first();
  // מי שכבר באמצע השאלון או סיים אותו: רק תשובה, בלי להציע שוב ובלי לדרוס את הפרטים שלו
  const offer = d.action === 'answer' && !['active', 'done'].includes(lead?.status);
  const msg = d.action === 'answer' ? faq.answerMessage(d.body, { source: e.source, offer }) : { text: faq.HUMAN_TEXT };
  try {
    if (e.source === 'comment') {
      await meta.sendPrivateReply(env, s.token, s.ig_user_id, e.event_id, msg);
      const pub = pickVariant(e.rule.public_reply);
      if (pub) await meta.replyPublicly(env, s.token, e.event_id, fillTemplate(pub, { username: e.username })).catch(() => {});
    } else {
      await meta.sendMessage(env, s.token, s.ig_user_id, e.user_id, msg);
    }
    if (offer || d.action === 'human') {
      await env.DB.prepare(
        `INSERT INTO leads (user_id, username, source, step, answers, status, created_at, updated_at)
         VALUES (?, ?, ?, 0, '{}', ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
         WHERE leads.status NOT IN ('active', 'done')`,
      ).bind(e.user_id, e.username, e.source, offer ? 'offer' : 'phone', now(), now()).run();
    }
    await mark(env, { event_id: e.event_id, username: e.username }, 'sent');
  } catch (err) {
    await mark(env, { event_id: e.event_id, username: e.username, attempts: 1 }, 'failed', err.message);
  }
}

// שאלו איפה אנחנו: עונים על שאר השאלות, ושואלים מאיפה הם בארץ (מצב area)
async function startArea(env, s, e) {
  const rest = faq.answerText(e.text, { skipLocation: true });
  // כבר כתבו מאיפה הם ("אנחנו מתל אביב, יש אימונים?"): לא שואלים שוב, עוברים לגיל
  const cls = area.classify(e.text);
  const next = cls === 'unknown' ? area.AREA_Q : area.AGE_Q;
  const msg = { text: rest ? `${rest}\n\n${next}` : next };
  try {
    if (e.source === 'comment') await meta.sendPrivateReply(env, s.token, s.ig_user_id, e.event_id, msg);
    else await meta.sendMessage(env, s.token, s.ig_user_id, e.user_id, msg);
    await setStatus(env, e.user_id, e.username, e.source, cls === 'unknown' ? 'area' : 'age');
    if (cls !== 'unknown') {
      await env.DB.prepare('UPDATE leads SET answers = ? WHERE user_id = ?')
        .bind(JSON.stringify({ area: e.text.slice(0, 100), area_class: cls }), e.user_id).run();
    }
    await mark(env, { event_id: e.event_id, username: e.username }, 'sent');
  } catch (err) {
    await mark(env, { event_id: e.event_id, username: e.username, attempts: 1 }, 'failed', err.message);
  }
}

function setStatus(env, userId, username, source, status) {
  return env.DB.prepare(
    `INSERT INTO leads (user_id, username, source, step, answers, status, created_at, updated_at)
     VALUES (?1, ?2, ?3, 0, '{}', ?4, ?5, ?5)
     ON CONFLICT(user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
  ).bind(userId, username || '', source, status, now()).run();
}

// הודעה אישית ומפורטת: תודה, ושלומי חוזר בעצמו. ההודעה נשמרת בליד כדי שלא ישאלו שוב מה כבר נכתב
async function handleDm(env, s, m, msg, source, rules) {
  if (await continueFlow(env, s, m.sender.id, msg, source, rules)) return;
  let rule = findRule(rules, source, null, msg.text);
  // שאלה מוכרת בלי מילת מפתח ("באיזה ערים?"): מטפלים בה כמו בחוק של הפניות לפרטים
  if (!rule && ((faq.isQuestion(msg.text) && (faq.answerText(msg.text) || faq.asksLocation(msg.text))) || faq.isSensitive(msg.text)
    || faq.GREET_ONLY.test(`${normalize(msg.text)} `) || faq.INTEREST.test(normalize(msg.text)))) {
    rule = rules.find((r) => r.flow && (r.source || 'comment') === source) || null;
  }
  if (rule?.flow) {
    await routeFlow(env, s, { event_id: msg.mid, source, rule, user_id: m.sender.id, username: '', text: msg.text });
    return;
  }
  if (rule) await enqueue(env, {
    event_id: msg.mid, source, rule, recipient_id: m.sender.id, username: '', text: msg.text,
  });
}

// שומרים את מה שההורה כתב (12 ההודעות האחרונות) בשביל הסיכום לשלומי,
// ושאלות שהבוט לא הבין ברשימה בהגדרות (100 האחרונות)
async function logMessage(env, userId, text, unknown) {
  try {
    const row = await env.DB.prepare('SELECT answers FROM leads WHERE user_id = ?').bind(userId).first();
    if (row) {
      const a = JSON.parse(row.answers || '{}');
      a.msgs = [...(a.msgs || []), String(text).replace(/\+?\d[\d\s-]{7,}\d/g, '[טלפון]').slice(0, 200)].slice(-12);
      delete a.summary; // יש הודעה חדשה: הסיכום ייכתב מחדש
      await env.DB.prepare('UPDATE leads SET answers = ? WHERE user_id = ?').bind(JSON.stringify(a), userId).run();
    }
    if (unknown) {
      const cur = JSON.parse(await env.DB.prepare("SELECT value FROM settings WHERE key = 'unanswered'").first('value') || '[]');
      cur.push({ t: Math.floor(Date.now() / 1000), q: String(text).slice(0, 300) });
      await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('unanswered', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(JSON.stringify(cur.slice(-100))).run();
    }
  } catch (e) {
    console.error('log', e.message);
  }
}

// כל 5 דקות: סיכום של שורה אחת לכל ליד שהשאיר טלפון או מחכה לשלומי (עד 5 בכל ריצה)
async function summarizeLeads(env) {
  if (!env.GEMINI_API_KEY) return;
  const { results } = await env.DB.prepare("SELECT user_id, answers FROM leads WHERE status IN ('waiting', 'phone') AND answers NOT LIKE '%\"summary\"%' AND answers LIKE '%\"msgs\"%' ORDER BY updated_at DESC LIMIT 5").all();
  for (const r of results || []) {
    const a = JSON.parse(r.answers || '{}');
    const summary = await ai.summarize(env, a);
    if (!summary) continue;
    a.summary = summary;
    await env.DB.prepare('UPDATE leads SET answers = ? WHERE user_id = ?').bind(JSON.stringify(a), r.user_id).run();
  }
}

const RESET = /^#\s*איפוס$/;
async function resetTestUser(env, s, userId) {
  const allowed = (env.TEST_USERNAMES || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length) return false;
  const username = (await meta.getUsername(env, s.token, userId).catch(() => '') || '').toLowerCase();
  if (!allowed.includes(username)) return false;
  await env.DB.prepare('DELETE FROM leads WHERE user_id = ?').bind(userId).run();
  await meta.sendMessage(env, s.token, s.ig_user_id, userId, { text: '🔄 אופס. שלחו "שלום" (או כל הודעה) כדי להתחיל שיחה חדשה.' }).catch(() => {});
  return true;
}
const AI_SKIP = new Set(['area', 'age', 'branch', 'kind', 'gender', 'greet', 'personal', 'waiting', 'video', 'done']);
// האם הכללים כבר מבינים את ההודעה (ואז אין צורך ב-AI)
function understood(text) {
  const t = normalize(text);
  return Boolean((faq.isQuestion(text) && faq.answerText(text)) || faq.isSensitive(text) || faq.findPhone(text) || faq.GREET_ONLY.test(`${t} `)
    || faq.INTEREST.test(t) || faq.asksLocation(text));
}

async function handOff(env, s, e, text = faq.PERSONAL_TEXT) {
  if (!await claimEvent(env, e)) return;
  const msg = { text };
  try {
    if (e.source === 'comment') await meta.sendPrivateReply(env, s.token, s.ig_user_id, e.event_id, msg);
    else await meta.sendMessage(env, s.token, s.ig_user_id, e.user_id, msg);
    await setHandoff(env, e.user_id, e.username, e.source, (e.text || '').slice(0, 500), faq.findPhone(e.text));
    await mark(env, { event_id: e.event_id, username: e.username }, 'sent');
  } catch (err) {
    await mark(env, { event_id: e.event_id, username: e.username, attempts: 1 }, 'failed', err.message);
  }
}

// ליד שמחכה לשלומי: phone = עוד לא השאיר טלפון, waiting = השאיר (או ביקש שיעצרו)
function setHandoff(env, userId, username, source, note, phone) {
  return env.DB.prepare(
    `INSERT INTO leads (user_id, username, source, step, answers, status, created_at, updated_at)
     VALUES (?1, ?2, ?3, 0, json_object('note', ?4, 'phone', ?5), ?6, ?7, ?7)
     ON CONFLICT(user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at,
       answers = json_set(json_set(leads.answers, '$.note', coalesce(?4, json_extract(leads.answers, '$.note'))),
         '$.phone', coalesce(?5, json_extract(leads.answers, '$.phone')))`,
  ).bind(userId, username || '', source, note, phone, phone ? 'waiting' : 'phone', now()).run();
}

async function startFlow(env, s, e, greeting = false) {
  if (!e.user_id || !await claimEvent(env, e)) return;
  if (greeting) {
    // רק "שלום": שואלים במה אפשר לעזור (אימונים, או הודעה אישית לשלומי)
    try {
      if (e.source === 'comment') await meta.sendPrivateReply(env, s.token, s.ig_user_id, e.event_id, { text: flow.GREET_Q_COMMENT });
      else await meta.sendMessage(env, s.token, s.ig_user_id, e.user_id, flow.buttons(flow.GREET_Q, [flow.GREET_TRAIN, flow.GREET_PERSONAL]));
      await setStatus(env, e.user_id, e.username, e.source, 'greet');
      await mark(env, { event_id: e.event_id, username: e.username }, 'sent');
    } catch (err) {
      await mark(env, { event_id: e.event_id, username: e.username, attempts: 1 }, 'failed', err.message);
    }
    return;
  }
  // קודם שואלים אם מכירים את שלומי (מצב know). השאלון מתחיל רק אחרי "כן" להצעה (מצב offer)
  try {
    if (e.source === 'comment') {
      // תשובה פרטית לתגובה: טקסט בלבד, בלי כפתורים
      await meta.sendPrivateReply(env, s.token, s.ig_user_id, e.event_id, { text: flow.KNOW_Q_COMMENT });
      const pub = pickVariant(e.rule.public_reply);
      if (pub) await meta.replyPublicly(env, s.token, e.event_id, fillTemplate(pub, { username: e.username })).catch(() => {});
    } else {
      await meta.sendMessage(env, s.token, s.ig_user_id, e.user_id,
        flow.buttons(flow.KNOW_Q, [flow.KNOW_YES, flow.KNOW_NO].map((o) => [o.title, o.payload])));
    }
    await env.DB.prepare(
      `INSERT INTO leads (user_id, username, source, step, answers, status, created_at, updated_at)
       VALUES (?, ?, ?, 0, '{}', 'know', ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, source = excluded.source, step = 0,
         answers = '{}', status = 'know', last_mid = NULL, created_at = excluded.created_at, updated_at = excluded.updated_at`,
    ).bind(e.user_id, e.username, e.source, now(), now()).run();
    await mark(env, { event_id: e.event_id, username: e.username }, 'sent');
  } catch (err) {
    await mark(env, { event_id: e.event_id, username: e.username, attempts: 1 }, 'failed', err.message);
  }
}

// ממשיך שיחה פתוחה. מחזיר true אם טיפלנו בהודעה. המצבים של ליד:
// offer = קיבל תשובה לשאלה והוצע לו שאלון, active = באמצע שאלון, waiting = מחכה לשלומי, done = סיים
async function continueFlow(env, s, userId, msg, source, rules) {
  const lead = await env.DB.prepare('SELECT * FROM leads WHERE user_id = ?').bind(userId).first();
  if (!lead || now() - lead.updated_at > FLOW_TTL) return false;
  if (lead.last_mid === msg.mid) return true; // אותה הודעה הגיעה פעמיים
  // גם ההודעה שפתחה את השיחה יכולה להגיע שוב; היא רשומה ב-sends
  if (await env.DB.prepare('SELECT 1 AS x FROM sends WHERE event_id = ?').bind(msg.mid).first()) return true;
  const payload = msg.quick_reply?.payload;
  const text = (payload || msg.text || '').trim();
  // תשובה "1", "2" או "3" להודעת המתנה ששלומי שולח: שלומי עונה בעצמו, הבוט שותק
  // (חוץ ממי שהבוט שאל אותו עכשיו את גיל הילד)
  if (!payload && isCampaignReply(text) && lead.status !== 'age') return true;
  const send = (m) => meta.sendMessage(env, s.token, s.ig_user_id, userId, m).catch((e) => console.error('flow send', e.message));
  const touch = (status) => env.DB.prepare('UPDATE leads SET status = ?, last_mid = ?, updated_at = ? WHERE user_id = ?')
    .bind(status, msg.mid, now(), userId).run();

  // השאירו טלפון: שומרים ומודים
  const phone = !payload && faq.findPhone(text);
  if (phone && lead.status !== 'done') {
    await setHandoff(env, userId, lead.username, lead.source, null, phone);
    await touch('waiting');
    // במתנה: מתכונים ומדריכים חינם. לא למי ששיתף נושא רגיש
    const a0 = JSON.parse(lead.answers || '{}');
    // מי שכתב הודעה אישית או נושא רגיש (note) מקבל רק תודה
    if (a0.sensitive || a0.note) await send({ text: faq.PHONE_THANKS });
    else await send(meta.buttonsMessage(`${faq.PHONE_THANKS}\n\n${faq.FREE_TEXT}`, faq.FREE_LINKS));
    return true;
  }

  // ביקשו מדריך או מתכון: החוק הרגיל שולח אותם גם באמצע שיחה.
  // בשלב בחירת המסלול "מדריך" הוא תשובה, ולכן שם ממשיכים בשאלון
  const direct = !payload && findRule(rules.filter((x) => !x.flow), source, null, msg.text);
  if (direct && !(lead.status === 'active' && lead.step >= flow.CHOICE_STEP)) return false;

  const body = payload ? null : faq.answerText(text, { branch: JSON.parse(lead.answers || '{}').branch_key });
  const question = !payload && faq.isQuestion(text);

  const answers = JSON.parse(lead.answers || '{}');
  const save = (extra, status) => env.DB.prepare('UPDATE leads SET answers = ?, status = ?, last_mid = ?, updated_at = ? WHERE user_id = ?')
    .bind(JSON.stringify({ ...answers, ...extra }), status, msg.mid, now(), userId).run();

  // נושא אישי ורגיש באמצע שיחה: שלומי עונה בעצמו
  if (!payload && faq.isSensitive(text) && !['active', 'waiting'].includes(lead.status) && !(lead.status === 'phone' && answers.sensitive)) {
    await save({ note: text.slice(0, 500), sensitive: 1 }, 'phone');
    await send({ text: faq.SENSITIVE_TEXT });
    return true;
  }

  // אחרי "שלום": אימונים, או הודעה אישית לשלומי
  if (lead.status === 'greet' && payload !== faq.ASK_PAYLOAD && !(question && body)) {
    const train = payload === 'GREET:train' || (!payload && (/אימון|אימונים|ליווי|כושר|מאמן|חוג|קבוצ|פרטים/.test(normalize(text)) || faq.isYes(text)));
    if (train) {
      await save({}, 'know');
      await send(flow.buttons(flow.KNOW_Q_SHORT, [flow.KNOW_YES, flow.KNOW_NO].map((o) => [o.title, o.payload])));
      return true;
    }
    if (payload === 'GREET:personal' || /אישי|לשלומי|פרטי/.test(normalize(text))) {
      await save({}, 'personal');
      await send({ text: flow.PERSONAL_MSG });
      return true;
    }
    if (!payload) {
      // כתבו משהו אחר: זו כנראה הודעה לשלומי
      await save({ note: text.slice(0, 500) }, 'waiting');
      await send({ text: flow.PERSONAL_THANKS });
      return true;
    }
  }
  if (lead.status === 'personal' && !payload) {
    await save({ note: text.slice(0, 500) }, 'waiting');
    await send({ text: flow.PERSONAL_THANKS });
    return true;
  }

  // מאיפה אתם ← גיל ← סניף קרוב או אונליין
  const sendOnline = async (prefix, extra) => {
    await save({ service: 'ליווי אונליין 90 יום', ...extra }, 'online');
    await send(flow.buttons(`${prefix}${area.PROCESS_OFFER}`, [['כן, ספרו לי', 'PROCESS_INFO'], ['לתאם שיחת וידאו', 'VIDEO_CALL']]));
  };
  const afterAge = async (extra) => {
    const kind = extra.area_class || answers.area_class || 'unknown';
    const years = area.ageNumber(extra.age || answers.age || '');
    if (years && years < area.PERSONAL_MIN_AGE) return sendOnline(area.YOUNG_PREFIX, extra);
    if (kind === 'far') return sendOnline(area.FAR_PREFIX, extra);
    await save(extra, 'branch');
    const b = area.BRANCHES;
    await send(kind === 'near'
      ? flow.buttons(area.BRANCH_Q, [[b.oa.title, 'BRANCH:oa'], [b.ntn.title, 'BRANCH:ntn'], [b.hadera.title, 'BRANCH:hadera']])
      : flow.buttons(area.UNKNOWN_Q, [[b.oa.title, 'BRANCH:oa'], [b.ntn.title, 'BRANCH:ntn'], ['ליווי אונליין', 'BRANCH:online']]));
  };
  // סוג אימון (קבוצתי או אישי), אחרי שיודעים איזה סניף
  const applyKind = async (kind, branchKey) => {
    const years = area.ageNumber(answers.age || '');
    if (kind === 'group' && years && (years < area.GROUP_MIN_AGE || years > area.GROUP_MAX_AGE)) {
      await save({ branch_key: branchKey, service: 'אימון אישי (צעיר לקבוצה)' }, 'phone');
      await send({ text: area.NOT_GROUP_TEXT });
      return;
    }
    if (kind === 'personal') {
      await save({ service: 'אימון אישי' }, 'phone');
      await send({ text: area.PERSONAL_TEXT });
      return;
    }
    const g = answers.gender || area.findGender(answers.area || '') || area.findGender(answers.age || '');
    if (g) {
      await save({ service: 'אימון בקבוצה', gender: g, branch_key: branchKey }, 'phone');
      await send({ text: `${area.groupText(branchKey, g)}\n\n${area.BRANCH_PHONE}` });
    } else {
      await save({ service: 'אימון בקבוצה', branch_key: branchKey }, 'gender');
      await send(flow.buttons(area.GENDER_Q, [['בן', 'GENDER:boy'], ['בת', 'GENDER:girl']]));
    }
  };

  // בחרו מה מעניין אותם: אימון ← מאיפה אתם; ליווי ← 90 יום; קורסים ותוכניות ← הרשימה
  if (lead.status === 'pick' && payload !== faq.ASK_PAYLOAD && !(question && body)) {
    const pick = flow.pickChoice(text, payload);
    if (pick === 'group' || pick === 'personal') {
      await save({ kind: pick }, 'area');
      await send({ text: area.AREA_Q });
      return true;
    }
    if (pick === 'close') { await sendOnline('', {}); return true; }
    if (pick === 'courses' || pick === 'digital') {
      await env.DB.prepare('UPDATE leads SET step = ?, answers = ?, status = ?, last_mid = ?, updated_at = ? WHERE user_id = ?')
        .bind(flow.COURSES_STEP, JSON.stringify({ ...answers, service: pick === 'digital' ? 'תוכניות דיגיטליות' : 'קורסים' }), 'active', msg.mid, now(), userId).run();
      await send(flow.quickReplyMessage(flow.stepMessage(flow.COURSES_STEP, answers)));
      return true;
    }
    if (!payload) {
      // כתבו משהו אחר: שלומי יחזור אליהם בעצמו
      await save({ note: text.slice(0, 500) }, 'phone');
      await send({ text: question ? faq.HUMAN_TEXT : faq.HANDOFF_TEXT });
      return true;
    }
  }
  if (lead.status === 'area' && !payload && !(question && body && !faq.asksLocation(text))) {
    const extra = { area: text.slice(0, 100), area_class: area.classify(text) };
    const age = area.findAge(text);
    if (age) { await afterAge({ ...extra, age }); return true; }
    await save(extra, 'age');
    await send({ text: area.AGE_Q });
    return true;
  }
  if (lead.status === 'age' && !payload && !(question && body)) {
    await afterAge({ age: text.slice(0, 50) });
    return true;
  }
  if (lead.status === 'branch' && payload !== faq.ASK_PAYLOAD) {
    const key = area.pickBranch(text, payload);
    if (key === 'online') { await sendOnline('', {}); return true; }
    if (key === 'hadera') {
      await save({ branch: area.BRANCHES.hadera.title }, 'phone');
      await send({ text: `${area.BRANCHES.hadera.text}\n\n${area.BRANCH_PHONE}` });
      return true;
    }
    if (key && area.BRANCHES[key] && answers.kind) {
      answers.branch = area.BRANCHES[key].title; answers.branch_key = key;
      await applyKind(answers.kind, key);
      return true;
    }
    if (key && area.BRANCHES[key]) {
      await save({ branch: area.BRANCHES[key].title, branch_key: key }, 'kind');
      await send(flow.buttons(area.KIND_Q, [['אימון בקבוצה', 'KIND:group'], ['אימון אישי', 'KIND:personal']]));
      return true;
    }
  }
  if (lead.status === 'kind' && payload !== faq.ASK_PAYLOAD && !(question && body)) {
    const kind = area.pickKind(text, payload);
    if (kind) { await applyKind(kind, answers.branch_key); return true; }
  }
  if (lead.status === 'gender' && payload !== faq.ASK_PAYLOAD) {
    const g = area.findGender(text, payload);
    if (g) {
      await save({ gender: g }, 'phone');
      await send({ text: `${area.groupText(answers.branch_key, g)}\n\n${area.BRANCH_PHONE}` });
      return true;
    }
  }
  if (lead.status === 'online' && (payload === 'PROCESS_INFO' || (!payload && faq.isYes(text) && !question))) {
    await save({}, 'video');
    await send({ text: area.PROCESS_INFO });
    await send(flow.buttons(area.VIDEO_OFFER, [['לתאם שיחת וידאו', 'VIDEO_CALL'], ['יש לי שאלה', 'ASK']]));
    return true;
  }
  if (['online', 'video'].includes(lead.status) && (payload === 'VIDEO_CALL' || (!payload && faq.isYes(text) && !question))) {
    await save({}, 'phone');
    await send({ text: area.VIDEO_ASK });
    return true;
  }
  // שאלה באמצע שיחה, כשעוד לא יודעים מאיפה הם: תשובה קצרה ו"מאיפה אתם בארץ?"
  if (!['active', 'done', 'phone', 'waiting'].includes(lead.status) && !answers.area && question && (body || faq.asksLocation(text))) {
    const rest = faq.answerText(text, { skipLocation: true });
    await save({}, 'area');
    await send({ text: rest ? `${rest}\n\n${area.AREA_Q}` : area.AREA_Q });
    return true;
  }

  if (lead.status !== 'active') {
    // עדיין לא השאירו טלפון אחרי שהתבקשו: עונים, ומזכירים בעדינות (עד פעמיים, בלי לנדנד)
    // רק במי שהגיע לבקשת הטלפון דרך בחירת סניף או מסלול, ולא על "תודה" או "אוקיי"
    const nudge = lead.status === 'phone' && !answers.phone && (answers.nudged || 0) < 2
      && Boolean(answers.branch || answers.service) && !/^(תודה|אוקיי?|סבבה|מעולה|טוב|ביי|👍|🙏)/.test(text);
    const wanted = flow.pickService(text, null);
    if (question && body) {
      if (nudge) {
        await save({ nudged: (answers.nudged || 0) + 1, ...(wanted && !answers.service ? { service: wanted.title } : {}) }, 'phone');
        await send({ text: `${body}\n\n${area.PHONE_TAIL}` });
        return true;
      }
      await touch(lead.status);
      await send(faq.answerMessage(body, { source: 'dm', offer: lead.status === 'offer' }));
      return true;
    }
    // שאלה שאין לה תשובה מוכנה: לא עונים "השאירו טלפון" בלבד, אלא אומרים ששלומי יענה
    if (question && !body && !payload && lead.status === 'phone' && !answers.asked_human && /[א-ת]{2}/.test(text)) {
      await save({ asked_human: 1, note: text.slice(0, 500) }, 'phone');
      await send({ text: faq.HUMAN_TEXT });
      return true;
    }
    if (nudge && !payload) {
      await save({ nudged: (answers.nudged || 0) + 1, ...(wanted ? { service: wanted.title } : {}) }, 'phone');
      await send({ text: area.PHONE_NUDGE });
      return true;
    }
    if (lead.status === 'done') return false;
    if (lead.status === 'know' && !(payload && payload !== flow.KNOW_YES.payload && payload !== flow.KNOW_NO.payload)) {
      if (question && !body) {
        await touch('phone');
        await send({ text: faq.HUMAN_TEXT });
        return true;
      }
      // הודעה אחת בכל פעם: ממשיכים ל"מאיפה אתם בארץ?"
      await touch('pick');
      if (payload === flow.KNOW_YES.payload || (!payload && faq.isYes(text))) {
        for (const m of flow.pickMessages(flow.KNOWN_TEXT)) await send(m);
        return true;
      }
      // תמונה של שלומי, ואז רקע קצר והשאלה. בלי קישורים: ההורה נשאר בשיחה
      try {
        await meta.sendMessage(env, s.token, s.ig_user_id, userId, { attachment: { type: 'image', payload: { url: flow.ABOUT_IMAGE } } });
      } catch (e) {
        console.error('about image', e.message);
      }
      for (const m of flow.pickMessages(flow.ABOUT)) await send(m);
      return true;
    }
    if (payload === faq.ASK_PAYLOAD) {
      await touch(lead.status);
      await send({ text: faq.ASK_TEXT });
      return true;
    }
    if (payload === faq.YES_PAYLOAD || (lead.status === 'offer' && faq.isYes(text) && !question)) {
      await touch('area');
      await send({ text: area.AREA_Q });
      return true;
    }
    // תפריט המסלולים (וגם לחיצה על כפתור מסלול מהודעה ישנה)
    if (lead.status === 'menu' || payload?.startsWith('SERVICE:')) {
      const svc = flow.pickService(text, payload);
      const answers = JSON.parse(lead.answers || '{}');
      if (svc?.key === 'courses') {
        await env.DB.prepare('UPDATE leads SET step = ?, answers = ? WHERE user_id = ?')
          .bind(flow.COURSES_STEP, JSON.stringify({ ...answers, service: svc.title }), userId).run();
        await touch('active');
        await send(flow.quickReplyMessage(flow.stepMessage(flow.COURSES_STEP, answers)));
        return true;
      }
      if (svc?.key === 'close') { await sendOnline('', {}); return true; }
      if (svc) {
        // ההסבר על המסלול, ואז בקשה לטלפון. בלי תשלום
        await env.DB.prepare('UPDATE leads SET answers = ? WHERE user_id = ?')
          .bind(JSON.stringify({ ...answers, service: svc.title }), userId).run();
        await touch('phone');
        await send({ text: `${svc.text}\n\n${flow.PHONE_ASK}` });
        return true;
      }
      if (payload) return true;
      // כתבו משהו אחר: שלומי יחזור אליהם בעצמו
      await env.DB.prepare('UPDATE leads SET answers = ? WHERE user_id = ?')
        .bind(JSON.stringify({ ...answers, note: text.slice(0, 500) }), userId).run();
      await touch('phone');
      await send({ text: question ? faq.HUMAN_TEXT : faq.HANDOFF_TEXT });
      return true;
    }
    if (lead.status === 'offer' && question) {
      await touch('phone');
      await send({ text: faq.HUMAN_TEXT });
      return true;
    }
    // שלומי ממשיך את השיחה בעצמו: הבוט לא מתערב עם שאלון
    return ['waiting', 'phone'].includes(lead.status);
  }

  if (!payload && faq.isStop(text)) {
    await touch('waiting');
    await send({ text: faq.STOP_TEXT });
    return true;
  }
  // שאלה באמצע השאלון היא לא תשובה: עונים עליה, ונשארים באותו שלב
  if (question && !flow.isOption(lead.step, JSON.parse(lead.answers || '{}'), text)) {
    if (!body) {
      await touch('phone');
      await send({ text: faq.HUMAN_TEXT });
      return true;
    }
    await touch('active');
    const again = flow.stepMessage(lead.step, JSON.parse(lead.answers || '{}'));
    await send(flow.quickReplyMessage({ ...again, text: `${body}\n\nואם נוח להמשיך: ${again.text}` }));
    return true;
  }
  const r = flow.answer(lead.step, JSON.parse(lead.answers || '{}'), text, s);
  if (r.handoff) {
    await env.DB.prepare('UPDATE leads SET answers = ? WHERE user_id = ?').bind(JSON.stringify(r.answers), userId).run();
    await touch('phone');
    await send({ text: faq.HANDOFF_TEXT });
    return true;
  }
  let username = lead.username;
  if (!username) username = await meta.getUsername(env, s.token, userId).catch(() => '');
  await env.DB.prepare(
    `UPDATE leads SET step = ?, answers = ?, status = ?, last_mid = ?, username = ?, updated_at = ? WHERE user_id = ?`,
  ).bind(r.step, JSON.stringify(r.answers), r.done ? 'done' : 'active', msg.mid, username, now(), userId).run();
  const out = r.done
    ? meta.buildMessage(r.final.text, r.final.button)
    : flow.quickReplyMessage(flow.stepMessage(r.step, r.answers));
  try {
    await meta.sendMessage(env, s.token, s.ig_user_id, userId, out);
  } catch (e) {
    console.error('flow send', e.message);
    if (r.done && r.final.button) {
      await meta.sendMessage(env, s.token, s.ig_user_id, userId, { text: `${r.final.text}\n${r.final.button.url}` }).catch(() => {});
    }
  }
  return true;
}

// "1" / "2" / "3" לבד (אפשר עם נקודה או אימוג'י)
export function isCampaignReply(text) {
  return /^\s*[123]\s*[.!?🙏❤️💪👍]*\s*$/u.test(text || '');
}

// ---------- שליחה למי שכבר הגיב ----------

const PRIVATE_REPLY_WINDOW = 7 * 24 * HOUR; // מטא מרשה תשובה פרטית לתגובה עד 7 ימים אחריה

// עובר על התגובות הקיימות ומכניס לתור את אלה שמתאימות לחוק. כפילויות נחסמות לפי מזהה התגובה
async function skipAny(env, rule, username, text) {
  if (faq.isSensitive(text)) return true;
  if (!username) return false;
  return Boolean(await env.DB.prepare('SELECT 1 AS x FROM sends WHERE rule_id = ? AND username = ? LIMIT 1').bind(rule.id, username).first());
}

// חוקים שנוספו דרך הקוד (src/new-rules.js): מוצאים את הריל לפי הקישור, מוסיפים את החוק פעם אחת, ושולחים למי שכבר הגיב
const RESCAN = 24 * HOUR; // יממה אחרי ההוספה בודקים שוב את התגובות, למקרה שמשהו נכשל בפעם הראשונה
async function addNewRules(env) {
  const s = await getSettings(env);
  if (!s.token) return;
  for (const r of NEW_RULES) {
    if (now() > r.until) continue;
    try { await addNewRule(env, s, r); } catch (e) { console.error('new rule', r.shortcode || r.id, e.message); }
  }
}

async function addNewRule(env, s, r) {
  const name = r.shortcode || r.id;
  const get = (k) => env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(k).first('value');
  const addedAt = await get(`rule_added_${name}`);
  if (addedAt) {
    const id = Number(await get(`rule_id_${name}`));
    if (id && r.shortcode && now() - Number(addedAt) < RESCAN) await backfill(env, id, true);
    return;
  }
  // בלי shortcode: חוק לכל הפוסטים
  const m = r.shortcode ? await meta.findMedia(env, s.token, r.shortcode) : { id: null };
  if (!m) { console.log('new rule: reel not found', name); return; }
  const put = (k, v) => env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind(k, String(v)).run();
  if (!(await put(`rule_added_${name}`, now())).meta.changes) return;
  const ins = await env.DB.prepare(
    `INSERT INTO rules (source, keyword, media_id, media_label, media_thumb, message, public_reply, button_text, button_url, flow, follow_gate, pre_text, active, created_at)
     VALUES ('comment', ?, ?, ?, ?, ?, ?, ?, ?, 0, 2, ?, 1, ?)`,
  ).bind(r.keyword, m.id, r.label || null, m.thumbnail_url || m.media_url || null, r.message, r.public_reply, r.button_text, r.button_url, r.pre_text, now()).run();
  await put(`rule_id_${name}`, ins.meta.last_row_id);
  console.log('new rule added', name, 'backfill', await backfill(env, ins.meta.last_row_id, true));
}

// only: מתעלמים מחוקים אחרים שתופסים את אותה מילה (הכפילות נחסמת לפי מזהה התגובה)
async function backfill(env, ruleId, only = false) {
  const s = await getSettings(env);
  if (!s.token) return 'backfill_error';
  const rule = await env.DB.prepare('SELECT * FROM rules WHERE id = ?').bind(ruleId).first();
  if (!rule || (rule.source || 'comment') !== 'comment') return 'backfill_error';
  let mediaIds = rule.media_id ? [rule.media_id] : [];
  if (!mediaIds.length) {
    // חוק לכל הפוסטים: בודקים רק את הפוסטים מהשבוע האחרון
    const media = await meta.listMedia(env, s.token).catch(() => []);
    mediaIds = media.filter((m) => Date.parse(m.timestamp) / 1000 > now() - PRIVATE_REPLY_WINDOW).map((m) => m.id);
  }
  const { results: active } = await env.DB.prepare('SELECT * FROM rules WHERE active = 1').all();
  const rules = only ? active.filter((x) => x.id === rule.id) : active;
  let added = 0;
  for (const mediaId of mediaIds) {
    const comments = await meta.listComments(env, s.token, mediaId).catch((e) => {
      console.error('backfill comments', e.message);
      return [];
    });
    for (const c of comments) {
      if (c.from?.id === s.ig_user_id || c.username === s.username) continue;
      if (Date.parse(c.timestamp) / 1000 < now() - PRIVATE_REPLY_WINDOW) continue;
      // אותו סדר עדיפויות כמו בתגובה חדשה, אבל שולחים רק אם החוק שנבחר הוא זה שמתאים
      const match = findRule(rules, 'comment', mediaId, c.text);
      if (!match || match.id !== rule.id || match.flow) continue;
      if (byAny(match, c.text) && await skipAny(env, match, c.username, c.text)) continue;
      const ins = await env.DB.prepare(
        `INSERT OR IGNORE INTO sends (event_id, source, rule_id, recipient_id, username, incoming_text, status, created_at)
         VALUES (?, 'comment', ?, NULL, ?, ?, 'pending', ?)`,
      ).bind(c.id, rule.id, c.username || '', (c.text || '').slice(0, 500), now()).run();
      added += ins.meta.changes;
    }
  }
  await drainQueue(env, s);
  return added;
}

// ---------- הודעה מקדימה ועוקבים בלבד ----------

// טקסטים קבועים של שלב "עוקבים בלבד". LANG=en בחשבון האנגלי
const STRINGS = {
  he: {
    pre: 'היי {username}! 👋 ראיתי שביקשת את המדריך 🎁 לשלוח לך?',
    yes: 'ברור, שלח!',
    profile: 'לפרופיל שלי',
    followed: 'אני כבר עוקב/ת',
    notYet: 'עוד לא רואה שעקבת 🙂 לוחצים על "לפרופיל שלי", ואז "עקוב", וחוזרים לכאן ללחוץ "אני כבר עוקב/ת"',
    almost: 'כמעט! 🙏 המדריך נשלח לעוקבים שלי. עוקבים ולוחצים "אני כבר עוקב/ת":',
  },
  en: {
    pre: 'Hey {username}! 👋 I saw you asked for the guide 🎁 Want me to send it?',
    yes: 'Yes, send it!',
    profile: 'Go to my profile',
    followed: "I'm following ✅",
    notYet: "I don't see the follow yet 🙂 Tap \"Go to my profile\", hit \"Follow\", then come back and tap \"I'm following\"",
    almost: 'Almost there! 🙏 The guide is for my followers. Follow me and tap "I\'m following":',
  },
};
const t = (env) => STRINGS[env.LANG] || STRINGS.he;

// במקום הלינק: הודעה מקדימה עם כפתור. הלינק יוצא רק אחרי הלחיצה
function gateIntro(env, row, fallbackText) {
  const pre = fillTemplate(row.pre_text || t(env).pre, { username: row.username || '' }).replace(/\s*@?\{username\}/g, '');
  return meta.buttonsMessage(pre || fallbackText, [{ type: 'postback', title: t(env).yes, payload: `GATE:${row.rule_id}` }]);
}

async function handleGate(env, s, userId, payload) {
  const [kind, id] = payload.split(':');
  if (!['GATE', 'FOLLOWED'].includes(kind)) return;
  const rule = await env.DB.prepare('SELECT * FROM rules WHERE id = ?').bind(Number(id)).first();
  if (!rule) return;
  const send = (msg) => meta.sendMessage(env, s.token, s.ig_user_id, userId, msg);
  // אם אי אפשר לבדוק מול מטא (null), שולחים בכל מקרה
  const follows = rule.follow_gate === 2 ? await meta.isFollower(env, s.token, userId) : true;
  if (follows !== false) {
    let username = '';
    if (rule.message.includes('{username}')) username = await meta.getUsername(env, s.token, userId).catch(() => '');
    const text = fillTemplate(rule.message, { username }).replace(/\s*@?\{username\}/g, '');
    const button = rule.button_url ? { url: rule.button_url, title: rule.button_text } : null;
    try {
      await send(meta.buildMessage(text, button));
    } catch (e) {
      await send({ text: button ? `${text}\n${button.url}` : text });
    }
    return;
  }
  const profile = `https://www.instagram.com/${s.username}/`;
  const text = kind === 'FOLLOWED' ? t(env).notYet : t(env).almost;
  await send(meta.buttonsMessage(text, [
    { type: 'web_url', title: t(env).profile, url: profile },
    { type: 'postback', title: t(env).followed, payload: `FOLLOWED:${rule.id}` },
  ]));
}

// ---------- שליחה ----------

async function drainQueue(env, settings) {
  const s = settings || (await getSettings(env));
  if (!s.token) return;
  const sentLastHour = await env.DB.prepare('SELECT COUNT(*) AS n FROM sends WHERE sent_at > ?')
    .bind(now() - HOUR).first('n');
  // שורה שנתקעה באמצע שליחה (נדיר): לא מנסים שוב כדי לא לשלוח כפול
  await env.DB.prepare(
    `UPDATE sends SET status = 'failed', error = 'נקטע באמצע שליחה' WHERE status = 'sending' AND sent_at < ?`,
  ).bind(now() - 900).run();
  const room = Math.min(DRAIN_BATCH, Number(env.MAX_PER_HOUR || 150) - sentLastHour);
  if (room <= 0) return;

  const { results } = await env.DB.prepare(
    `SELECT sends.*, rules.message, rules.public_reply, rules.button_text, rules.button_url, rules.follow_gate, rules.pre_text FROM sends
     LEFT JOIN rules ON rules.id = sends.rule_id
     WHERE sends.status = 'pending' ORDER BY sends.created_at LIMIT ?`,
  ).bind(room).all();

  for (const row of results) await sendOne(env, s, row);
}

async function sendOne(env, s, row) {
  if (!row.message) return mark(env, row, 'failed', 'החוק נמחק');
  // תופסים את השורה לפני השליחה, כדי ששתי ריצות במקביל לא ישלחו את אותה הודעה פעמיים
  const claim = await env.DB.prepare(
    `UPDATE sends SET status = 'sending', sent_at = ? WHERE event_id = ? AND status = 'pending'`,
  ).bind(now(), row.event_id).run();
  if (!claim.meta.changes) return;
  try {
    let username = row.username;
    if (row.source === 'comment') {
      const text = fillTemplate(row.message, { username });
      await sendWithButton(env, row, text, (msg) => meta.sendPrivateReply(env, s.token, s.ig_user_id, row.event_id, msg));
      const pub = pickVariant(row.public_reply);
      if (pub) {
        await meta.replyPublicly(env, s.token, row.event_id, fillTemplate(pub, { username }))
          .catch((e) => console.error('public reply', e.message)); // ההודעה הפרטית כבר נשלחה; לא נכשלים בגלל זה
      }
    } else {
      if (!username && row.message.includes('{username}')) {
        username = await meta.getUsername(env, s.token, row.recipient_id).catch(() => '');
      }
      const text = fillTemplate(row.message, { username }).replace(/\s*@?\{username\}/g, '');
      await sendWithButton(env, row, text, (msg) => meta.sendMessage(env, s.token, s.ig_user_id, row.recipient_id, msg));
    }
    await mark(env, { ...row, username }, 'sent');
  } catch (e) {
    const attempts = row.attempts + 1;
    await mark(env, { ...row, attempts }, attempts >= MAX_ATTEMPTS ? 'failed' : 'pending', e.message);
  }
}

// אם מטא דוחה את הכפתור, שולחים טקסט רגיל עם הקישור בסוף כדי שהאדם יקבל את מה שביקש
async function sendWithButton(env, row, text, send) {
  if (row.follow_gate) {
    try {
      return await send(gateIntro(env, row, text));
    } catch (e) {
      console.error('gate intro failed, sending the link directly', e.message); // עדיף שיקבל את הלינק מאשר כלום
    }
  }
  const button = row.button_url ? { url: row.button_url, title: row.button_text } : null;
  try {
    await send(meta.buildMessage(text, button));
  } catch (e) {
    if (!button) throw e;
    console.error('button template failed, sending plain text', e.message);
    await send({ text: `${text}\n${button.url}` });
  }
}

function mark(env, row, status, error = null) {
  return env.DB.prepare(
    'UPDATE sends SET status = ?, error = ?, attempts = ?, username = ?, sent_at = ? WHERE event_id = ?',
  ).bind(status, error, row.attempts || 0, row.username || '', status === 'sent' ? now() : null, row.event_id).run();
}

// מדיניות הפרטיות מבטיחה מחיקה אחרי 90 יום
function purgeOld(env) {
  return env.DB.batch([
    env.DB.prepare('DELETE FROM sends WHERE created_at < ?').bind(now() - 90 * 24 * HOUR),
    env.DB.prepare('DELETE FROM leads WHERE updated_at < ?').bind(now() - 90 * 24 * HOUR),
  ]);
}

// ---------- טוקן וחיבור ----------

async function maybeRefreshToken(env) {
  const s = await getSettings(env);
  if (!s.token || now() - Number(s.token_at || 0) < TOKEN_REFRESH_AFTER) return;
  try {
    const token = await meta.refreshToken(s.token);
    await setSettings(env, { token, token_at: String(now()) });
  } catch (e) {
    await setSettings(env, { token_error: e.message });
  }
}

async function connect(url, env) {
  const state = crypto.randomUUID();
  await setSettings(env, { oauth_state: state });
  return Response.redirect(meta.authorizeUrl(env, `${url.origin}/callback`, state), 302);
}

async function oauthCallback(url, env) {
  const s = await getSettings(env);
  const state = url.searchParams.get('state');
  if (!state || state !== s.oauth_state) return html('<p dir="rtl">הקישור פג תוקף. חוזרים לדף הניהול ומנסים שוב.</p>', 400);
  if (url.searchParams.get('error')) return Response.redirect(`${url.origin}/admin?msg=cancelled`, 302);
  try {
    const token = await meta.exchangeCode(env, url.searchParams.get('code'), `${url.origin}/callback`);
    const me = await meta.getMe(env, token);
    await meta.subscribe(env, token);
    await setSettings(env, {
      token, token_at: String(now()), ig_user_id: String(me.user_id), username: me.username,
      oauth_state: '', token_error: '',
    });
    return Response.redirect(`${url.origin}/admin?msg=connected`, 302);
  } catch (e) {
    return html(`<p dir="rtl">החיבור נכשל: ${esc(e.message)}</p><p dir="rtl"><a href="/admin">חזרה</a></p>`, 500);
  }
}

// ---------- דף ניהול ----------

async function renderAdmin(url, env) {
  const s = await getSettings(env);
  const { results: rules } = await env.DB.prepare('SELECT * FROM rules ORDER BY created_at DESC').all();
  const { results: recent } = await env.DB.prepare('SELECT * FROM sends ORDER BY created_at DESC LIMIT 40').all();
  const counts = await env.DB.prepare(
    `SELECT rule_id, COUNT(*) AS n FROM sends WHERE status = 'sent' GROUP BY rule_id`,
  ).all();
  const pending = await env.DB.prepare(`SELECT COUNT(*) AS n FROM sends WHERE status = 'pending'`).first('n');
  let media = [];
  let mediaError = null;
  if (s.token) {
    try { media = await meta.listMedia(env, s.token); } catch (e) { mediaError = e.message; }
  }
  const { results: leads } = await env.DB.prepare('SELECT * FROM leads ORDER BY updated_at DESC LIMIT 100').all();
  const sentByRule = Object.fromEntries(counts.results.map((r) => [r.rule_id, r.n]));
  return html(adminPage({ s, rules, recent, sentByRule, pending, media, mediaError, leads, msg: url.searchParams.get('msg'), env }));
}

async function adminAction(request, env) {
  const f = await request.formData();
  const action = f.get('action');
  const back = (msg) => Response.redirect(new URL(`/admin?msg=${msg}`, request.url).toString(), 303);

  if (action === 'add') {
    const source = ['comment', 'story', 'dm'].includes(f.get('source')) ? f.get('source') : 'comment';
    const keyword = (f.get('keyword') || '').trim();
    const message = (f.get('message') || '').trim() || (f.get('flow') ? 'שאלון' : '');
    if (!keyword || !message) return back('missing');
    let mediaId = null, label = null, thumb = null;
    if (source === 'comment' && f.get('media')) {
      [mediaId, thumb, label] = JSON.parse(f.get('media'));
    }
    const pub = source === 'comment' ? (f.get('public_reply') || '').trim() || null : null;
    const buttonUrl = (f.get('button_url') || '').trim() || null;
    const buttonText = buttonUrl ? (f.get('button_text') || '').trim() || 'לפתיחה' : null;
    if (buttonUrl && !/^https:\/\//.test(buttonUrl)) return back('badurl');
    const startsFlow = f.get('flow') ? 1 : 0;
    // 0 = הלינק ישר, 1 = הודעה מקדימה עם כפתור, 2 = הודעה מקדימה + עוקבים בלבד
    const gate = f.get('followers') ? 2 : f.get('pre') ? 1 : 0;
    const preText = (f.get('pre_text') || '').trim() || null;
    await env.DB.prepare(
      `INSERT INTO rules (source, keyword, media_id, media_label, media_thumb, message, public_reply, button_text, button_url, flow, follow_gate, pre_text, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).bind(source, keyword, mediaId, label, thumb, message, pub, buttonText, buttonUrl, startsFlow, gate, preText, now()).run();
    return back('added');
  }
  const id = Number(f.get('id'));
  if (action === 'toggle') {
    await env.DB.prepare('UPDATE rules SET active = 1 - active WHERE id = ?').bind(id).run();
    return back('saved');
  }
  if (action === 'backfill') {
    const n = await backfill(env, id);
    return back(typeof n === 'number' ? `backfill_${n}` : n);
  }
  if (action === 'delete') {
    await env.DB.prepare('DELETE FROM rules WHERE id = ?').bind(id).run();
    return back('deleted');
  }
  if (action === 'links') {
    const links = {};
    for (const k of ['pay_intro', 'pay_consult', 'online_url']) {
      const v = (f.get(k) || '').trim();
      if (v && !/^https:\/\//.test(v)) return back('badurl');
      links[k] = v;
    }
    await setSettings(env, links);
    return back('saved');
  }
  if (action === 'delete_lead') {
    await env.DB.prepare('DELETE FROM leads WHERE user_id = ?').bind(f.get('user_id')).run();
    return back('deleted');
  }
  if (action === 'disconnect') {
    await setSettings(env, { token: '', ig_user_id: '', username: '' });
    return back('disconnected');
  }
  return back('unknown');
}

// ---------- עזרים ----------

async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

async function setSettings(env, obj) {
  const stmt = env.DB.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  await env.DB.batch(Object.entries(obj).map(([k, v]) => stmt.bind(k, v)));
}

// ---------- API לצ'אטים של Claude ----------
// גישה עם Authorization: Bearer <API_TOKEN>. כל שינוי נעשה רק אחרי ששלומי אישר בצ'אט (ההנחיה בסקיל).

const json = (data, status = 200) => new Response(JSON.stringify(data, null, 2), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8' },
});

const RULE_FIELDS = ['source', 'keyword', 'media_id', 'media_label', 'media_thumb', 'message', 'public_reply',
  'button_text', 'button_url', 'flow', 'follow_gate', 'pre_text', 'active'];

async function api(request, url, env) {
  const h = request.headers.get('Authorization') || '';
  if (!env.API_TOKEN || !h.startsWith('Bearer ') || !meta.timingSafeEqual(h.slice(7), env.API_TOKEN)) {
    return json({ error: 'unauthorized' }, 401);
  }
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const [, resource, idPart, sub] = parts;
  const id = Number(idPart);
  const method = request.method;
  const s = await getSettings(env);

  if (resource === 'status' && method === 'GET') {
    const pending = await env.DB.prepare(`SELECT COUNT(*) AS n FROM sends WHERE status = 'pending'`).first('n');
    return json({ connected: Boolean(s.token), username: s.username || null, token_error: s.token_error || null, pending });
  }
  if (resource === 'media' && method === 'GET') {
    if (!s.token) return json({ error: 'not connected' }, 409);
    const media = await meta.listMedia(env, s.token);
    return json(media.map((m) => ({
      id: m.id, caption: (m.caption || '').slice(0, 200), type: m.media_product_type, permalink: m.permalink,
      timestamp: m.timestamp, thumb: m.thumbnail_url || m.media_url,
    })));
  }
  if (resource === 'rules' && !idPart && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM rules ORDER BY created_at DESC').all();
    return json(results);
  }
  if (resource === 'rules' && !idPart && method === 'POST') {
    const b = await request.json().catch(() => ({}));
    const source = ['comment', 'story', 'dm'].includes(b.source) ? b.source : 'comment';
    const keyword = String(b.keyword || '').trim();
    const flow = b.flow ? 1 : 0;
    const message = String(b.message || '').trim() || (flow ? 'שאלון' : '');
    if (!keyword || !message) return json({ error: 'keyword and message are required' }, 400);
    const buttonUrl = b.button_url ? String(b.button_url).trim() : null;
    if (buttonUrl && !/^https:\/\//.test(buttonUrl)) return json({ error: 'button_url must start with https://' }, 400);
    const r = await env.DB.prepare(
      `INSERT INTO rules (source, keyword, media_id, media_label, media_thumb, message, public_reply, button_text, button_url, flow, follow_gate, pre_text, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).bind(source, keyword, source === 'comment' ? b.media_id || null : null, b.media_label || null, b.media_thumb || null,
      message, source === 'comment' ? b.public_reply || null : null, buttonUrl ? (b.button_text || 'לפתיחה').slice(0, 20) : null,
      buttonUrl, flow, [0, 1, 2].includes(b.follow_gate) ? b.follow_gate : 0, b.pre_text || null, now()).run();
    return json({ ok: true, id: r.meta.last_row_id }, 201);
  }
  if (resource === 'rules' && id && !sub && method === 'PATCH') {
    const b = await request.json().catch(() => ({}));
    const keys = Object.keys(b).filter((k) => RULE_FIELDS.includes(k));
    if (!keys.length) return json({ error: 'nothing to update' }, 400);
    if (b.button_url && !/^https:\/\//.test(b.button_url)) return json({ error: 'button_url must start with https://' }, 400);
    await env.DB.prepare(`UPDATE rules SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
      .bind(...keys.map((k) => b[k] ?? null), id).run();
    return json({ ok: true });
  }
  if (resource === 'rules' && id && !sub && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM rules WHERE id = ?').bind(id).run();
    return json({ ok: true });
  }
  if (resource === 'rules' && id && sub === 'backfill' && method === 'POST') {
    const n = await backfill(env, id);
    return typeof n === 'number' ? json({ ok: true, queued: n }) : json({ error: 'backfill failed' }, 400);
  }
  if (resource === 'activity' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM sends ORDER BY created_at DESC LIMIT 50').all();
    return json(results);
  }
  if (resource === 'leads' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM leads ORDER BY updated_at DESC LIMIT 100').all();
    return json(results.map((l) => ({ ...l, answers: JSON.parse(l.answers || '{}') })));
  }
  return json({ error: 'not found' }, 404);
}

function isAdmin(request, env) {
  const h = request.headers.get('Authorization') || '';
  if (!h.startsWith('Basic ') || !env.ADMIN_PASSWORD) return false;
  let decoded = '';
  try { decoded = new TextDecoder().decode(Uint8Array.from(atob(h.slice(6)), (c) => c.charCodeAt(0))); } catch { return false; }
  const password = decoded.slice(decoded.indexOf(':') + 1);
  return meta.timingSafeEqual(password, env.ADMIN_PASSWORD);
}

function sameOrigin(request, url) {
  const origin = request.headers.get('Origin');
  return !origin || origin === url.origin;
}

function html(body, status = 200) {
  return new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
