// שיחות מלאות מול ה-Worker: webhook חתום נכנס, מסד נתונים אמיתי בזיכרון, ומטא מדומה שרושמת מה נשלח
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { decide, isQuestion, findTopics } from '../src/faq.js';

const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
console.log = () => {};

function setup(extraEnv = {}, fake = null) {
  const sql = new DatabaseSync(':memory:');
  sql.exec(read('schema.sql'));
  sql.exec(read('seed-rules.sql'));
  sql.exec("INSERT INTO settings VALUES ('token','t'),('ig_user_id','me'),('username','shlomichen1')");
  const DB = {
    async batch(list) { return Promise.all(list.map((x) => x.run())); },
    prepare(q) {
      let args = [];
      const st = {
        bind(...a) { args = a; return st; },
        async first(col) { const row = sql.prepare(q).get(...args); return row ? (col ? row[col] : row) : null; },
        async all() { return { results: sql.prepare(q).all(...args) }; },
        async run() { const x = sql.prepare(q).run(...args); return { meta: { changes: Number(x.changes), last_row_id: Number(x.lastInsertRowid) } }; },
      };
      return st;
    },
  };
  const env = { DB, IG_APP_SECRET: 'x', GRAPH_VERSION: 'v1', ...extraEnv };
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const faked = fake && fake(String(url), init);
    if (faked) return faked;
    if (String(url).includes('/messages')) sent.push(JSON.parse(init.body).message);
    return new Response(JSON.stringify({ username: 'dana' }));
  };
  let n = 0;
  async function post(entry) {
    const raw = JSON.stringify({ entry: [entry] });
    const jobs = [];
    const before = sent.length;
    await worker.fetch(new Request('https://w/webhook', {
      method: 'POST', body: raw,
      headers: { 'X-Hub-Signature-256': `sha256=${createHmac('sha256', 'x').update(raw).digest('hex')}` },
    }), env, { waitUntil: (p) => jobs.push(p) });
    await Promise.all(jobs);
    return sent.slice(before).map((m) => m.text || m.attachment.payload.text).join('\n###\n');
  }
  const postback = (payload, title = '') => post({ messaging: [{ sender: { id: 'u1' }, timestamp: ++n, postback: { mid: `pb${n}`, payload, title } }] });
  const dm = (text, payload, mid = `m${++n}`) => post({ messaging: [{ sender: { id: 'u1' }, message: { mid, text, ...(payload ? { quick_reply: { payload } } : {}) } }] });
  const comment = (text) => post({ changes: [{ field: 'comments', value: { id: `c${++n}`, text, from: { id: 'u1', username: 'dana' }, media: { id: 'r' } } }] });
  const lead = () => sql.prepare('SELECT * FROM leads').get();
  // השאלון כבר לא נפתח מהתפריט, אבל הקוד שלו נשאר. כך מגיעים אליו בבדיקות
  const begin = async () => { sql.exec("UPDATE leads SET status = 'active', step = 0"); return 'מה השם של הילד'; };
  return { dm, comment, lead, sent, begin, postback, sql, env };
}

test('a question gets its answer and not the questionnaire', async () => {
  const { dm, lead, begin } = setup();
  const out = await dm('היי, כמה אימונים יש בשבוע?');
  assert.match(out, /נתניה: שלישי וחמישי. בנות 16:00 עד 17:00, בנים 17:00 עד 18:00/);
  assert.doesNotMatch(out, /שם של הילד/);
  assert.match(out, /מאיפה אתם בארץ/);
  assert.equal(lead().status, 'area');
  assert.match(await dm('ומאיזה גיל?'), /בקבוצה לגילאי 8 עד 12[\s\S]*מאיפה אתם בארץ/);
  assert.match(await dm('קדימה'), /בן\/בת כמה/);
});

test('several questions in one message', async () => {
  const { dm } = setup();
  const out = await dm('כמה אימונים יש, מאיזה גיל ומה צריך להביא?');
  assert.match(out, /אור עקיבא: שני ורביעי/); assert.match(out, /לגילאי 8 עד 12/); assert.match(out, /מגבת/);
});

test('a question in the middle of the questionnaire is not saved as an answer', async () => {
  const { dm, lead, begin } = setup();
  assert.match(await dm('אשמח לפרטים'), /העוזר של שלומי/);
  await dm('כן מכירים');
  assert.match(await begin(), /מה השם של הילד/);
  const out = await dm('כמה זה עולה?');
  assert.match(out, /119₪/); assert.match(out, /מה השם של הילד/);
  const { msgs, ...rest } = JSON.parse(lead().answers); assert.deepEqual(rest, {}); assert.equal(lead().step, 0);
  assert.match(await dm('מתי'), /בן\/בת כמה/);
  assert.equal(JSON.parse(lead().answers).child, 'מתי');
});

test('schedule appears once, duration and price by phone', async () => {
  const { dm } = setup();
  const out = await dm('כמה אימונים בשבוע ובאיזה ימים?');
  assert.equal(out.match(/נתניה: שלישי/g).length, 1);
  assert.match(await dm('כמה זמן נמשך אימון?'), /שעה/);
  assert.match(await dm('כמה עולה לחודש?'), /בטלפון עם שלומי: 055-4606511/);
});

test('full questionnaire still works', async () => {
  const { dm, lead, begin } = setup();
  await dm('פרטים'); await begin(); await dm('נועם'); await dm('7-9', '7-9'); await dm('הוא עולה במשקל');
  await dm('נתניה והסביבה', 'נתניה והסביבה');
  assert.match(await dm('כן, ניסינו כמה חוגים'), /הצעד הבא/);
  const end = await dm('אימון היכרות 119₪', 'אימון היכרות 119₪');
  assert.match(end, /לפרטים ותיאום/); assert.doesNotMatch(end, /תשלום/);
  assert.equal(lead().status, 'done');
  assert.equal(JSON.parse(lead().answers).goal, 'הוא עולה במשקל');
  assert.match(await dm('איפה אתם נמצאים?'), /נתניה ובאור עקיבא/); // כבר יודעים מאיפה הם
  assert.equal(lead().status, 'done');
});

test('first contact asks if they know Shlomi; "not yet" gets a photo and short background, no links', async () => {
  const { dm, lead, sent } = setup();
  const out = await dm('פרטים');
  assert.match(out, /העוזר של שלומי חן[\s\S]*מכירים את שלומי/);
  assert.doesNotMatch(out, /₪|תשלום|מה השם/);
  assert.deepEqual(sent.at(-1).attachment.payload.buttons.map((q) => q.title), ['כן, מכירים', 'עוד לא, ספרו לי']);
  assert.equal(lead().status, 'know');
  const about = await dm('עוד לא', 'KNOW_NO');
  assert.match(about, /990 משפחות[\s\S]*מה מעניין אתכם/);
  assert.equal(sent.at(-3).attachment.type, 'image'); // תמונה של שלומי
  assert.ok([sent.at(-2), sent.at(-1)].every((m) => m.attachment.payload.buttons.every((b) => b.type === 'postback'))); // בלי קישורים שמוציאים מהשיחה
  assert.deepEqual([...sent.at(-2).attachment.payload.buttons, ...sent.at(-1).attachment.payload.buttons].map((q) => q.title), ['אימון קבוצתי', 'אימון אישי', 'ליווי אישי', 'תוכניות דיגיטליות', 'קורסים']);
  assert.equal(lead().status, 'pick');
});

test('"yes, we know him" goes straight to the services', async () => {
  let setup2;
  const { sent } = setup2 = setup();
  await setup2.dm('פרטים');
  const out = await setup2.dm('כן מכירה');
  assert.match(out, /כיף לשמוע 🙂[\s\S]*מה מעניין אתכם/); assert.doesNotMatch(out, /990/);
  const c = setup();
  const pr = await c.comment('אשמח לפרטים על אימונים');
  assert.match(pr, /מכירים את שלומי[\s\S]*"עוד לא"/); assert.doesNotMatch(pr, /₪|מה השם/);
});

test('the softest step, a talk with Shlomi, is offered first', async () => {
  const { dm, sent, begin } = setup();
  await dm('פרטים'); await begin(); await dm('נועם'); await dm('7-9', '7-9'); await dm('ביטחון עצמי', 'ביטחון עצמי');
  await dm('אזור אחר', 'אזור אחר');
  await dm('לא', 'לא');
  assert.equal(sent.at(-1).quick_replies[0].title, 'שיחה עם שלומי');
  assert.match(await dm('שיחה עם שלומי', 'שיחה עם שלומי'), /שלומי ישמח להכיר[\s\S]*בלי שום התחייבות/);
});

test('unknown question: honest handoff, then the bot stays quiet', async () => {
  const { dm, lead, begin } = setup();
  await dm('פרטים'); await begin();
  assert.match(await dm('האם צריך אישור מרופא?'), /שלומי יחזור אליכם/);
  assert.equal(lead().status, 'phone');
  assert.equal(await dm('אוקיי תודה על האימון'), '');
});

test('guide keyword works in the middle of the questionnaire', async () => {
  const { dm, lead, begin } = setup();
  await dm('פרטים'); await begin();
  assert.match(await dm('מדריך'), /התפרצויות/);
  assert.equal(lead().step, 0);
});

test('"no thanks" stops the questionnaire', async () => {
  const { dm, begin } = setup();
  await dm('פרטים'); await begin();
  assert.match(await dm('לא תודה'), /עוצרים כאן/);
});

test('comments: compliments ignored, questions answered, guide unchanged', async () => {
  const { comment } = setup();
  assert.equal(await comment('איזה אימון מהמם 🔥'), '');
  assert.equal(await comment('איפה קנית את החולצה?'), '');
  assert.match(await comment('כמה עולה האימון?'), /119₪[\s\S]*מאיפה אתם בארץ/);
  assert.match(await comment('מדריך'), /התפרצויות/);
});

test('the same event delivered twice gets one answer', async () => {
  const { dm } = setup();
  assert.ok(await dm('מה המחיר?', null, 'same'));
  assert.equal(await dm('מה המחיר?', null, 'same'), '');
});

test('routing decisions', () => {
  const kw = 'איפה, נמצאים, נתניה, אור עקיבא, אימון, אימונים, פרטים, הרשמה, מחיר, עולה, אונליין, ליווי';
  for (const [text, action] of [
    ['אימון', 'flow'], ['אפשר פרטים?', 'flow'], ['רוצה אימון לבן שלי', 'flow'], ['אפשר להצטרף לאימון?', 'flow'],
    ['נתניה', 'flow'], ['מחיר', 'answer'], ['איפה?', 'answer'], ['יש אונליין?', 'answer'], ['כמה אימונים יש לך', 'answer'],
    ['הבן שלי עולה במשקל', 'sensitive'], ['תודה על האימון היום', 'ignore'], ['האימון מתאים לאסתמה?', 'sensitive'], ['צריך אישור מרופא?', 'sensitive'], ['אפשר להגיע עם אח קטן?', 'answer'], ['הילד שלי עם עודף משקל, איך אתה יכול לעזור?', 'answer'], ['יש לו הפרעת קשב, זה מתאים?', 'sensitive'],
    ['מה אתה צריך לאימון', 'answer'], ['איזה אימון מדהים', 'ignore'], ['איזה ימים יש אימונים', 'answer'],
  ]) assert.equal(decide(text, kw).action, action, text);
  assert.ok(!isQuestion('נועם')); assert.ok(!isQuestion('ביטחון עצמי'));
  assert.deepEqual(findTopics('בן כמה צריך להיות?').map((x) => x.key), ['age']);
});

test("Maya's conversation: a detailed message goes to Shlomi, not to a questionnaire or payment", async () => {
  const { dm, lead, begin } = setup();
  const out = await dm('היי שלומי, שמי מאיה, אני מחפשת לווי כושר ותזונה לבת שלי בת ה9 . אני מחפשת לווי אישי ולא בקבוצה והגעתי אלייך דרך חיפוש שעשיתי באינטרנט. אנחנו גרים בנתניה ואשמח לקבל פרטים וכמובן עלויות 🙏🏻');
  assert.match(out, /יחזור אליכם[\s\S]*מספר טלפון/);
  assert.doesNotMatch(out, /מה השם|₪|תשלום/);
  assert.match(JSON.parse(lead().answers).note, /בת ה9/);
  assert.match(await dm('מאיה 0526771120'), /שלומי יחזור אליכם בהקדם/);
  assert.equal(JSON.parse(lead().answers).phone, '0526771120');
  assert.equal(lead().status, 'waiting');
  assert.equal(await dm('תודה'), '');
});

test('free text at the last step goes to Shlomi, never to payment', async () => {
  const { dm, lead, begin } = setup();
  await dm('פרטים'); await begin(); await dm('אריאל'); await dm('9'); await dm('כושר ומשקל', 'כושר ומשקל');
  await dm('נתניה והסביבה', 'נתניה והסביבה'); await dm('לא', 'לא');
  const out = await dm('לקבל פרטים. עלויות במה זה כרוך. לא ישר לשלם על אימון היכרות. מי המדריך וכו');
  assert.match(out, /שלומי יחזור אליכם בעצמו/);
  assert.doesNotMatch(out, /תשלום|119/);
  assert.equal(lead().status, 'phone');
  assert.match(JSON.parse(lead().answers).note, /לא ישר לשלם/);
});

test('each service: a short explanation, then a phone request, never payment', async () => {
  for (const [title, re] of [['אימון אישי', /אחד על אחד[\s\S]*שלישי וחמישי/], ['אימון אישי רגשי', /ביטחון עצמי, דימוי עצמי, אכילה רגשית והתפרצויות/],
    ['אימון בקבוצה', /קבוצות קטנות/]]) {
    const { dm, lead } = setup();
    await dm('פרטים'); await dm('כן', 'KNOW_YES');
    const out = await dm(title, `SERVICE:${{ 'אימון אישי': 'personal', 'אימון אישי רגשי': 'emotional', 'אימון בקבוצה': 'group', 'ליווי אונליין 90 יום': 'close' }[title]}`);
    assert.match(out, re); assert.match(out, /השאירו כאן מספר טלפון/); assert.doesNotMatch(out, /תשלום|₪/);
    assert.equal(JSON.parse(lead().answers).service, title);
    assert.match(await dm('0526771120 אריאל בת 9'), /יחזור אליכם בהקדם/);
    assert.equal(JSON.parse(lead().answers).phone, '0526771120');
  }
  const { dm } = setup();
  await dm('פרטים'); await dm('כן', 'KNOW_YES');
  assert.match(await dm('קורסים וסדנאות', 'SERVICE:courses'), /הקורסים והמדריכים/);
  assert.match(await dm('סדנת הורים 199₪', 'סדנת הורים 199₪'), /4 מפגשים/);
});

test('buttons arrive as postbacks: know, menu, service, and the offer after an answer', async () => {
  const { dm, postback, lead, sent } = setup();
  await dm('פרטים');
  assert.match(await postback('KNOW_YES', 'כן, מכירים'), /מה מעניין אתכם/);
  assert.match(await postback('SERVICE:emotional', 'אימון אישי רגשי'), /התפרצויות[\s\S]*מספר טלפון/);
  assert.equal(JSON.parse(lead().answers).service, 'אימון אישי רגשי');
  const t = setup();
  const out = await t.dm('כמה זמן האימון?');
  assert.match(out, /שעה[\s\S]*מאיפה אתם בארץ/);
  assert.match(await t.postback('ASK', 'יש לי שאלה'), /כתבו לי את השאלה/);
});

test('"where are you?" asks where they live and the age, then branches or online', async () => {
  const near = setup();
  assert.match(await near.dm('איפה אתם נמצאים?'), /מאיפה אתם בארץ/);
  assert.match(await near.dm('פרדס חנה'), /בן\/בת כמה/);
  const q = await near.dm('8');
  assert.match(q, /סניפים באור עקיבא, בנתניה ובקרוב בחדרה. איפה הכי קרוב לכם/);
  assert.deepEqual(near.sent.at(-1).attachment.payload.buttons.map((b) => b.title), ['אור עקיבא', 'נתניה', 'חדרה (בקרוב)']);
  assert.match(await near.postback('BRANCH:ntn', 'נתניה'), /מה מתאים לכם יותר/);
  assert.match(await near.postback('KIND:group', 'אימון בקבוצה'), /בבן או בבת/);
  const hours = await near.postback('GENDER:girl', 'בת');
  assert.match(hours, /לבנות יש לנו קבוצות קטנות בנתניה[\s\S]*שלישי וחמישי, 16:00 עד 17:00[\s\S]*ביטחון עצמי[\s\S]*מספר טלפון/);
  assert.doesNotMatch(hours, /בנים|אישי/);
  const a = JSON.parse(near.lead().answers);
  assert.equal(a.area, 'פרדס חנה'); assert.equal(a.age, '8'); assert.equal(a.branch, 'נתניה');
  assert.match(await near.dm('0521234567'), /יחזור אליכם בהקדם/);

  const far = setup();
  await far.dm('איפה האימונים?'); await far.dm('אנחנו מתל אביב');
  const o = await far.dm('בת 10');
  assert.match(o, /רחוקים מהסניפים[\s\S]*תהליך ה-90 יום[\s\S]*יותר מ-500 ילדים ומשפחות/);
  assert.deepEqual(far.sent.at(-1).attachment.payload.buttons.map((b) => b.title), ['כן, ספרו לי', 'לתאם שיחת וידאו']);
  const info = await far.postback('PROCESS_INFO', 'כן, ספרו לי');
  assert.match(info, /תזונה[\s\S]*דימוי עצמי[\s\S]*לא משהו שצריך לחשוש ממנו[\s\S]*רותם[\s\S]*במבצע לזמן מוגבל: בלי עלות/);
  assert.match(await far.postback('VIDEO_CALL', 'לתאם שיחת וידאו'), /שיחת הווידאו[\s\S]*מספר טלפון/);
  assert.equal(JSON.parse(far.lead().answers).service, 'ליווי אונליין 90 יום');

  const unk = setup();
  await unk.dm('איפה אתם?'); await unk.dm('מושב קטן'); await unk.dm('9');
  assert.deepEqual(unk.sent.at(-1).attachment.payload.buttons.map((b) => b.title), ['אור עקיבא', 'נתניה', 'ליווי אונליין']);

  const both = setup();
  const two = await both.dm('כמה עולה ואיפה אתם?');
  assert.match(two, /119₪[\s\S]*מאיפה אתם בארץ/);
});

test('area classification', async () => {
  const { classify } = await import('../src/area.js');
  for (const t of ['קדימה', 'אנחנו בפרדס חנה', 'מחדרה', 'זכרון יעקב', 'נתניה']) assert.equal(classify(t), 'near', t);
  for (const t of ['תל אביב', 'מחיפה', 'ירושלים', 'באר שבע', 'גרים בחו"ל']) assert.equal(classify(t), 'far', t);
  assert.equal(classify('כפר קטן'), 'unknown');
});

test('replies "1", "2" or "3" to the gift message get no answer from the bot', async () => {
  const { dm, lead } = setup();
  for (const t of ['1', '2', '3', '1 🙏', '2.']) assert.equal(await dm(t), '', t);
  const b = setup();
  await b.dm('פרטים'); await b.dm('כן מכירים');
  assert.equal(await b.dm('1'), '');
  const c = setup();
  await c.dm('איפה אתם?'); await c.dm('קדימה');
  assert.match(await c.dm('3'), /ליווי האונליין/); // תשובה לשאלת הגיל (מתחת לגיל 6: אונליין)
});

test('the area or the age already in the message are not asked again', async () => {
  const a = setup();
  assert.match(await a.dm('אנחנו מתל אביב, יש אימונים?'), /בן\/בת כמה/);
  assert.match(await a.dm('8'), /תהליך ה-90 יום/);
  const b = setup();
  await b.dm('איפה אתם?');
  assert.match(await b.dm('מקדימה, הבן שלי בן 8'), /איפה הכי קרוב לכם/);
  await b.postback('BRANCH:ntn', 'נתניה');
  assert.match(await b.postback('KIND:group', 'אימון בקבוצה'), /לבנים יש לנו קבוצות קטנות בנתניה[\s\S]*17:00 עד 18:00/); // בן: לא שואלים שוב
  assert.equal(JSON.parse(b.lead().answers).age, '8');
  const d = setup();
  assert.match(await d.dm('יש אימון לילד'), /בשמחה 🙂 יש אימונים[\s\S]*מאיפה אתם בארץ/);
  const c = setup();
  await c.dm('פרטים'); await c.dm('כן מכירים');
  assert.match(await c.postback('SERVICE:close', 'ליווי אונליין 90 יום'), /תהליך ה-90 יום/);
  assert.doesNotMatch(c.sent.at(-1).attachment.payload.text, /רחוקים/);
});

test('"באיזה ערים" is a location question', async () => {
  const { dm } = setup();
  assert.match(await dm('באיזה ערים'), /מאיפה אתם בארץ/);
});

test('asked for a phone, wrote something else: a gentle reminder, at most twice', async () => {
  const { dm, lead } = setup();
  await dm('איפה אתם מאמנים'); await dm('נתניה'); await dm('10');
  assert.match(await dm('אור עקיבא'), /מה מתאים לכם יותר/);
  assert.match(await dm('קבוצה'), /בבן או בבת/);
  assert.match(await dm('בן'), /לבנים[\s\S]*באור עקיבא[\s\S]*שני ורביעי[\s\S]*מספר טלפון/);
  assert.match(await dm('מה זה קבוצות אישיים תסביר לי'), /קבוצות קטנות[\s\S]*השאירו כאן מספר טלפון/);
  assert.match(await dm('אני רוצה קבוצה'), /מעולה! 🙂 כדי ששלומי יחזור אליכם/);
  assert.equal(JSON.parse(lead().answers).service, 'אימון בקבוצה');
  assert.equal(await dm('?'), '');
  assert.match(await dm('0521234567'), /יחזור אליכם בהקדם/);
});

test('what to bring, the Netanya address when asked, and sensitive topics go to Shlomi', async () => {
  const a = setup();
  assert.match(await a.dm('מה צריך להביא לאימון?'), /מגבת, בקבוק מים ותלבושת ספורטיבית/);
  const b = setup();
  const n = await b.dm('איפה אתם בנתניה?');
  assert.match(n, /בקריית השרון[\s\S]*אחרי ההרשמה[\s\S]*בן\/בת כמה/); assert.doesNotMatch(n, /קניון|אייקון|לנטוס/);
  const c = setup();
  assert.doesNotMatch(await c.dm('איפה אתם?'), /אייקון/);
  for (const t of ['הבת שלי בעודף משקל', 'יש לו הפרעת קשב, זה בסדר?', 'אני רוצה הנחה']) {
    const d = setup();
    assert.match(await d.dm(t), /שלומי חן רוצה להתייחס אליו בעצמו[\s\S]*מספר טלפון/, t);
    assert.equal(d.lead().status, 'phone');
    assert.match(await d.dm('0521234567'), /יחזור אליכם בהקדם/);
  }
  const e = setup();
  await e.dm('איפה אתם?'); await e.dm('קדימה');
  assert.match(await e.dm('הוא מתבייש מאוד'), /שלומי חן רוצה להתייחס/);
});

test('personal training: short explanation and a phone call offer', async () => {
  const { dm, postback, lead } = setup();
  await dm('איפה האימונים'); await dm('קדימה'); await dm('9'); await postback('BRANCH:ntn', 'נתניה');
  assert.match(await postback('KIND:personal', 'אימון אישי'), /אחד על אחד[\s\S]*שיחת היכרות טלפונית[\s\S]*מספר טלפון/);
  assert.equal(JSON.parse(lead().answers).service, 'אימון אישי');
});

test('"שלום" alone and "מחפשת מאמן לילד שלי" open a conversation', async () => {
  for (const m of ['מחפשת מאמן לילד שלי', 'אני מחפש אימון כושר לבת שלי']) {
    const { dm } = setup();
    assert.match(await dm(m), /מכירים את שלומי/, m);
  }
});

test('"שלום" asks how we can help: training, or a personal message for Shlomi', async () => {
  const a = setup();
  assert.match(await a.dm('שלום'), /איך אפשר לעזור/);
  assert.deepEqual(a.sent.at(-1).attachment.payload.buttons.map((b) => b.title), ['אימונים / ליווי', 'הודעה אישית לשלומי']);
  assert.match(await a.postback('GREET:train', 'אימונים / ליווי'), /מכירים את שלומי/);
  const b = setup();
  await b.dm('היי');
  assert.match(await b.postback('GREET:personal', 'הודעה אישית לשלומי'), /כתבו כאן את ההודעה/);
  assert.match(await b.dm('רציתי להגיד תודה על ההרצאה אתמול'), /שלומי יקרא ויענה/);
  assert.equal(b.lead().status, 'waiting');
  assert.equal(await b.dm('עוד משהו'), '');
  const c = setup();
  await c.dm('הי');
  assert.match(await c.dm('איפה האימונים?'), /מאיפה אתם בארץ/);
});

test('the choice after the intro: group -> area -> age -> branch -> gender -> hours; personal -> phone call; others', async () => {
  const t = setup();
  await t.dm('פרטים'); await t.dm('כן מכירים');
  assert.match(await t.dm('אימון קבוצתי', 'PICK:group'), /מאיפה אתם בארץ/);
  await t.dm('קדימה'); await t.dm('9');
  const g = await t.postback('BRANCH:ntn', 'נתניה');
  assert.match(g, /בבן או בבת/); assert.doesNotMatch(g, /מה מתאים לכם יותר/);
  const h = await t.postback('GENDER:girl', 'בת');
  assert.match(h, /16:00/); assert.doesNotMatch(h, /17:00–18:00|18:00/);

  const p = setup();
  await p.dm('פרטים'); await p.dm('כן מכירים');
  await p.dm('אימון אישי', 'PICK:personal'); await p.dm('נתניה'); await p.dm('10');
  const pp = await p.postback('BRANCH:ntn', 'נתניה');
  assert.match(pp, /טלפון/); assert.doesNotMatch(pp, /בבן או בבת|16:00/);

  const o = setup();
  await o.dm('פרטים'); await o.dm('כן מכירים');
  assert.match(await o.dm('ליווי אישי', 'PICK:close'), /90 יום/);

  const c = setup();
  await c.dm('פרטים'); await c.dm('כן מכירים');
  const cc = await c.dm('קורסים', 'PICK:courses');
  assert.ok(cc.length > 0); assert.equal(c.lead().status, 'active');
});

test("Shlomi's prepared answers: general questions get his answer, then the next step", async () => {
  const cases = [
    ['הבן שלי מתבייש, זה מתאים לו?', /ביטחון עצמי, חברים/],
    ['הילדה עם עודף משקל, איך אתה יכול לעזור?', /אתם לא לבד[\s\S]*בלי שיפוטיות/],
    ['כמה זמן לוקח לראות שינוי במשקל?', /לא מבטיח מספרים/],
    ['זה כולל תזונה?', /בלי דיאטות קיצוניות/],
    ['איך זה עובד?', /שיחת היכרות קצרה/],
    ['מה עושים באימון?', /העצמה וביטחון עצמי/],
    ['אפשר לבוא עם אח?', /אחים מתאמנים יחד/],
    ['כמה ילדים בקבוצה?', /הקבוצות קטנות/],
    ['איך נרשמים?', /מתחילים באימון היכרות/],
    ['כמה זמן התהליך?', /90 יום/],
  ];
  for (const [q, re] of cases) {
    const t = setup();
    const out = await t.dm(q);
    assert.match(out, re, q);
    assert.doesNotMatch(out, /שלומי חן רוצה להתייחס/, q);
  }
  assert.doesNotMatch(await setup().dm('כמה זמן התהליך?'), /כל אימון נמשך שעה/);
});

test('the photo of Shlomi is served as a JPEG', async () => {
  const worker = (await import('../src/index.js')).default;
  const res = await worker.fetch(new Request('https://x.dev/shlomi.jpg'), {}, {});
  assert.equal(res.headers.get('Content-Type'), 'image/jpeg');
  const b = new Uint8Array(await res.arrayBuffer());
  assert.equal(b[0], 0xff); assert.equal(b[1], 0xd8);
});

test('the choice buttons work as postbacks', async () => {
  const t = setup();
  await t.dm('פרטים'); await t.postback('KNOW_NO', 'עוד לא, ספרו לי');
  assert.match(await t.postback('PICK:group', 'אימון קבוצתי'), /מאיפה אתם בארץ/);
  assert.equal(JSON.parse(t.lead().answers).kind, 'group');
});

test('ages: group from 8, personal from 6, younger -> online', async () => {
  const a = setup();
  await a.dm('פרטים'); await a.dm('כן מכירים'); await a.postback('PICK:group', 'אימון קבוצתי');
  await a.dm('קדימה'); await a.dm('7');
  assert.match(await a.postback('BRANCH:ntn', 'נתניה'), /הקבוצות הן לגילאי 8 עד 12[\s\S]*טלפון/);
  const b = setup();
  await b.dm('פרטים'); await b.dm('כן מכירים'); await b.postback('PICK:personal', 'אימון אישי');
  await b.dm('נתניה');
  assert.match(await b.dm('4'), /ליווי האונליין[\s\S]*90 יום/);
  const c = setup();
  await c.dm('פרטים'); await c.dm('כן מכירים'); await c.postback('PICK:group', 'אימון קבוצתי');
  await c.dm('נתניה'); await c.dm('9');
  assert.match(await c.postback('BRANCH:ntn', 'נתניה'), /בבן או בבת/);
  assert.match(await setup().dm('מאיזה גיל אפשר להתחיל?'), /בקבוצה לגילאי 8 עד 12[\s\S]*מגיל 6/);
});

test("Shlomi's answers 20.12: price without the video call, group 8-12, place of the chosen branch", async () => {
  const p = await setup().dm('מה המחיר לאימון?');
  assert.match(p, /119₪/); assert.doesNotMatch(p, /וידאו/);
  assert.match(await setup().dm('כמה ילדים בקבוצה?'), /4 עד 10/);
  assert.match(await setup().dm('יש אונליין?'), /מגיל 5[\s\S]*בלי עלות/);
  const t = setup();
  await t.dm('פרטים'); await t.dm('כן מכירים'); await t.postback('PICK:group', 'אימון קבוצתי');
  await t.dm('קדימה'); await t.dm('9'); await t.postback('BRANCH:ntn', 'נתניה'); await t.postback('GENDER:boy', 'בן');
  const w = await t.dm('איפה זה מתקיים');
  assert.match(w, /קריית השרון/); assert.doesNotMatch(w, /אור עקיבא|עוד שאלה קטנה/);
  const o = setup();
  await o.dm('פרטים'); await o.dm('כן מכירים'); await o.postback('PICK:group', 'אימון קבוצתי');
  await o.dm('נתניה'); await o.dm('14');
  assert.match(await o.postback('BRANCH:ntn', 'נתניה'), /לגילאי 8 עד 12/);
});

test('no commitment', async () => {
  assert.match(await setup().dm('יש התחייבות?'), /אין התחייבות/);
  assert.match(await setup().dm('אפשר להפסיק מתי שרוצים?'), /אין התחייבות/);
});

test('"are you training kids" without a question mark gets an answer', async () => {
  for (const q of ['שלום אתם מאמנים ילדים', 'אתה מאמן ילדים', 'אתם עובדים עם נוער']) {
    assert.match(await setup().dm(q), /יש אימונים וליווי לילדים ולנוער[\s\S]*מאיפה אתם בארץ/, q);
  }
});

test('after the phone: thanks and free gifts, not a sale (and nothing extra after a sensitive topic)', async () => {
  const t = setup();
  await t.dm('מה המחיר?');
  const out = await t.dm('0521234567');
  assert.match(out, /שלומי יחזור אליכם בהקדם[\s\S]*בחינם/);
  assert.deepEqual(t.sent.at(-1).attachment.payload.buttons.map((b) => b.title), ['מתכונים לילדים', 'מדריך לחם בריא', 'שאלון להורים']);
  assert.doesNotMatch(out, /₪/);
  const s2 = setup();
  await s2.dm('הבת שלי בעודף משקל');
  assert.doesNotMatch(await s2.dm('0521234567'), /בחינם/);
});

test('AI (Gemini): every fixed question is understood by the rules', async () => {
  const { CANON } = await import('../src/ai.js');
  const faq = await import('../src/faq.js');
  for (const q of CANON) assert.ok(faq.answerText(q) || faq.asksLocation(q), q);
});

test('AI (Gemini): a free message is translated, the answer is Shlomi\'s text; failures fall back', async () => {
  const t = setup({ GEMINI_API_KEY: 'k' }, (url) => url.includes('generativelanguage')
    ? new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"q":["כמה זה עולה?"]}' }] } }] })) : null);
  const out = await t.dm('הקטנה שלי לא זזה מהמסך, כמה זה יוצא לנו בערך');
  assert.match(out, /119₪/);
  const f = setup({ GEMINI_API_KEY: 'k' }, (url) => url.includes('generativelanguage') ? new Response('err', { status: 500 }) : null);
  await f.dm('הקטנה שלי לא זזה מהמסך, כמה זה יוצא לנו בערך'); // לא נופל
  const n = setup({ GEMINI_API_KEY: 'k' }, (url) => url.includes('generativelanguage')
    ? new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"q":["משהו שהמצאתי"]}' }] } }] })) : null);
  assert.doesNotMatch(await n.dm('הקטנה שלי לא זזה מהמסך, כמה זה יוצא לנו בערך'), /119₪/);
});

test('AI is not asked while the bot waits for an answer (city, age...)', async () => {
  let calls = 0;
  const t = setup({ GEMINI_API_KEY: 'k' }, (url) => { if (url.includes('generativelanguage')) { calls++; return new Response('{}'); } return null; });
  await t.dm('איפה אתם?');
  await t.dm('אנחנו גרים ליד קדימה בערך');
  assert.equal(calls, 0);
});

test('the stuck conversation (21.12): program, how it works, wanting to pay', async () => {
  const t = setup();
  await t.dm('פרטים'); await t.dm('כן מכירים'); await t.postback('PICK:personal', 'אימון אישי');
  await t.dm('נתניה'); await t.dm('15');
  assert.match(await t.postback('BRANCH:ntn', 'נתניה'), /טלפון/);
  assert.match(await t.dm('אני רוצה לדעת אבל מה התוכנית בעצם'), /תוכנית אישית/);
  assert.match(await t.dm('איך זה עובד'), /שיחת היכרות/);
  assert.match(await t.dm('אני רוצה לשלם על אימון היכרות'), /imun-hekerut/);
  assert.match(await t.dm('איך אופן התשלום'), /imun-hekerut/);
  assert.match(await t.dm('מה עם החניה שם?'), /שלומי יחזור אליכם בעצמו/);
});

test('"#איפוס" resets only a test account', async () => {
  const t = setup({ TEST_USERNAMES: 'dana' }); // בבדיקות getUsername מחזיר dana
  await t.dm('מה המחיר?');
  assert.ok(t.lead());
  assert.match(await t.dm('#איפוס'), /אופס/);
  assert.equal(t.lead(), undefined);
  const p = setup({ TEST_USERNAMES: 'someone.else' });
  await p.dm('מה המחיר?');
  await p.dm('#איפוס');
  assert.ok(p.lead());
});

test('messages are logged for the summary, and unknown questions are collected for Shlomi', async () => {
  const t = setup();
  await t.dm('מה המחיר?'); await t.dm('אנחנו מקדימה');
  assert.deepEqual(JSON.parse(t.lead().answers).msgs, ['מה המחיר?', 'אנחנו מקדימה']);
  const u = setup();
  await u.dm('יש לכם חניה ליד המקום של האימונים?');
  await u.dm('אתם עובדים גם בשבת בבוקר?');
  const list = JSON.parse(u.sql.prepare("SELECT value FROM settings WHERE key = 'unanswered'").get().value);
  assert.ok(list.some((x) => /חניה/.test(x.q)));
});

test('every 5 minutes: a one-line summary for leads waiting for Shlomi (admin only)', async () => {
  let asked = '';
  const t = setup({ GEMINI_API_KEY: 'k' }, (url, init) => {
    if (!url.includes('generativelanguage')) return null;
    asked = init.body;
    const text = asked.includes('שורה אחת') ? 'אמא מנתניה, בת 9, רוצה קבוצה' : '{"q":["NONE"]}';
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }));
  });
  await t.dm('מה המחיר?'); await t.dm('נתניה'); await t.dm('9');
  await t.postback('BRANCH:ntn', 'נתניה'); await t.postback('KIND:group', 'אימון בקבוצה'); await t.postback('GENDER:girl', 'בת');
  await t.dm('0521234567');
  const worker = (await import('../src/index.js')).default;
  const jobs = [];
  await worker.scheduled({}, t.env, { waitUntil: (p) => jobs.push(p) });
  await Promise.all(jobs);
  assert.equal(JSON.parse(t.lead().answers).summary, 'אמא מנתניה, בת 9, רוצה קבוצה');
  assert.doesNotMatch(asked, /0521234567/); // הטלפון לא נשלח ל-AI
});

test('a rule from new-rules.js: added once by reel link, sent to earlier commenters, and "כל תגובה" catches the rest', async () => {
  const { NEW_RULES } = await import('../src/new-rules.js');
  const { findRule } = await import('../src/match.js');
  const r = NEW_RULES.find((x) => x.shortcode === 'DhQkslCoQBg'); const old = r.until; r.until = Infinity;
  const ts = new Date().toISOString();
  const t = setup({}, (url) => {
    if (url.includes('/me/media')) return new Response(JSON.stringify({ data: [{ id: 'other', permalink: 'https://www.instagram.com/reel/XXX/' }, { id: 'sch', permalink: `https://www.instagram.com/reel/${r.shortcode}/`, thumbnail_url: 't', timestamp: ts }] }));
    if (url.includes('/sch/comments')) return new Response(JSON.stringify({ data: [
      { id: 'a1', text: 'שניצל', username: 'one', timestamp: ts }, { id: 'a2', text: '❤️❤️', username: 'two', timestamp: ts },
      { id: 'a3', text: 'וואו', username: 'two', timestamp: ts }, { id: 'a4', text: 'הבת שלי עם הפרעת אכילה', username: 'three', timestamp: ts }] }));
    return null;
  });
  const worker = (await import('../src/index.js')).default;
  const tick = async () => { const jobs = []; await worker.scheduled({}, t.env, { waitUntil: (p) => jobs.push(p) }); await Promise.all(jobs); };
  await tick(); await tick();
  const rules = t.sql.prepare("SELECT * FROM rules WHERE media_id = 'sch'").all();
  assert.equal(rules.length, 1); assert.equal(rules[0].follow_gate, 2);
  const ids = t.sql.prepare('SELECT event_id FROM sends WHERE rule_id = ? ORDER BY event_id').all(rules[0].id).map((x) => x.event_id);
  assert.deepEqual(ids, ['a1', 'a2']); // פעם אחת לאדם, ונושא רגיש נשאר לשלומי
  const all = t.sql.prepare('SELECT * FROM rules').all();
  const id = rules[0].id;
  assert.equal(findRule(all, 'comment', 'sch', 'איזה יופי').id, id);
  assert.equal(findRule(all, 'comment', 'sch', 'מתכון').id, id);
  assert.notEqual(findRule(all, 'comment', 'other', 'איזה יופי')?.id, id);
  assert.notEqual(findRule(all, 'comment', 'sch', 'כמה עולה אימון? איפה אתם?').id, id); // שאלה על אימונים ממשיכה לבוט
  r.until = old;
});

test('the sushi rules: old reel found on a later page, last week\'s comments answered once even if another rule has the word or the first scan failed', async () => {
  const { NEW_RULES } = await import('../src/new-rules.js');
  const { findRule } = await import('../src/match.js');
  const rs = NEW_RULES.filter((x) => x.button_url.includes('sushi')); const old = rs.map((x) => x.until); rs.forEach((x) => { x.until = Infinity; });
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
  let fails = 1;
  const j = (o, status = 200) => new Response(JSON.stringify(o), { status });
  const t = setup({}, (url) => {
    if (url === 'https://next/') return j({ data: [{ id: 'su', permalink: 'https://www.instagram.com/reel/De7TyrrFp6q/', timestamp: day(56) }] });
    if (url.includes('/me/media')) return j({ data: [{ id: 'x', permalink: 'https://www.instagram.com/reel/X/', timestamp: day(20) }], paging: { next: 'https://next/' } });
    if (url.includes('/su/comments')) return fails-- > 0 ? j({ error: { message: 'temporary' } }, 500) : j({ data: [{ id: 'n1', text: 'סושי', username: 'new', timestamp: day(0) }, { id: 'n2', text: 'יאמי', username: 'n2', timestamp: day(0) }, { id: 'o1', text: 'סושי', username: 'oldone', timestamp: day(56) }] });
    return null;
  });
  t.sql.exec("INSERT INTO rules (source, keyword, media_id, message, active, created_at) VALUES ('comment', 'סושי', 'su', 'ישן', 1, 1)");
  const worker = (await import('../src/index.js')).default;
  for (let i = 0; i < 3; i++) { const jobs = []; await worker.scheduled({}, t.env, { waitUntil: (p) => jobs.push(p) }); await Promise.all(jobs); }
  const rules = t.sql.prepare("SELECT * FROM rules WHERE button_url LIKE '%sushi%' ORDER BY id").all();
  assert.deepEqual(rules.map((x) => x.media_id), [null, 'su']);
  assert.deepEqual(t.sql.prepare('SELECT event_id, status FROM sends').all().map((x) => `${x.event_id} ${x.status}`), ['n1 sent']);
  assert.equal(findRule(t.sql.prepare('SELECT * FROM rules').all(), 'comment', 'any', 'סושי!').id, rules[0].id);
  rs.forEach((x, i) => { x.until = old[i]; });
});
