// תשובות לשאלות נפוצות. שאלה מקבלת תשובה, ולא את שאלון הלידים.
// העובדות כאן לקוחות מהאתר shlomichen.com וממה ששלומי מסר. מה שלא ידוע נאמר ביושר, ולא מנחשים.
import { normalize, matches, keywords } from './match.js';

// ימים ושעות, כפי ששלומי מסר (דצמבר 2026). משתנה? מעדכנים רק כאן
const SCHEDULE = 'ימי האימונים תלויים במקום:\n📍 נתניה: שלישי וחמישי. בנות 16:00 עד 17:00, בנים 17:00 עד 18:00\n📍 אור עקיבא: שני ורביעי\nאימון אישי? את השעה קובעים בנפרד.';

export const TOPICS = [
  // "יש אימונים?", "יש אימון לילד": כן, ואז ההכוונה (מאיפה אתם)
  { key: 'exists', re: /(^| )יש (לכם |לך |גם )?(אימון|אימונים|חוג|חוגים|קבוצה|קבוצות|ליווי|מקום)( |$)/,
    text: 'כן! 🙂 יש אימונים לילדים ולנוער מגיל 5 עד 18.' },
  { key: 'count', re: /כמה (אימונים|אימון|פעמים|מפגשים|שיעורים)|(פעמים|אימונים|ימים) בשבוע/,
    text: SCHEDULE },
  { key: 'duration', re: /כמה (זמן|דקות)|(משך|אורך) (ה)?(אימון|מפגש|שיעור)/,
    text: 'כל אימון נמשך שעה.' },
  { key: 'age', re: /(מאיזה|מאיזו|איזה|באיזה|לאיזה|לאיזו|עד איזה|מה ה?)\s?גיל|גילאי|גילאים|טווח גיל|(בן|בת|בני|בנות) כמה (ה|צריך|מתאמנ|אפשר|מתחיל|מקבל|יכול)|(בן|בת|בני|בנות) כמה$|מתאים ל(גיל|בן|בת|בני|בנות) /,
    text: 'האימונים לילדים ולנוער מגיל 5 עד 18, וכל תוכנית נבנית לפי הגיל.' },
  { key: 'bring', re: /מה (צריך|צריכים|אני צריך|אני צריכה|אתה צריך|אתם צריכים|כדאי) ?(להביא|ללבוש|לקחת)|מה (להביא|ללבוש|מביאים|לובשים)|איזה (ציוד|בגדים|נעליים)|(צריך|צריכים|יש) ציוד|מה (אתה |אתם |אני )?(צריך|צריכים|צריכה)( ל?ה?אימון| בשביל האימון)?$/,
    text: 'מה להביא לאימון הראשון שלומי כותב לכם כשקובעים מועד.' },
  { key: 'price', re: /מחיר|מחירון|עלות|עלויות|כמה (זה |האימון |האימונים |הליווי |יוצא |ה)?(עולה|עולים|יוצא)|(^| )(עולה|עולים)$|כמה כסף/,
    text: 'אימון היכרות עולה 119₪, ושיחת וידאו עם שלומי במבצע לזמן מוגבל: בלי עלות. את המחיר של ההמשך מקבלים בטלפון עם שלומי: 055-4606511.' },
  { key: 'location', re: /כתובת|מיקום|(^| )ה?סניפ|(^| )ה?סניף|איפה (אתם|אתה|זה|ה?אימו|מתאמנים|נמצא|ממוקמ|מתקיימ|הסטודיו|המקום)|(אתם|אתה) נמצאים|איפה$|(באיזה|באילו|איזה|אילו) (ערים|עיר|מקומות|מקום|אזור|אזורים|יישובים|סניפים)|איפה (יש|זה|אפשר)|יש (לכם |אימונים )?ב(נתניה|אור עקיבא)/,
    text: 'מתאמנים פנים אל פנים בנתניה ובאור עקיבא, ויש ליווי אונליין מכל מקום בארץ. את הכתובת המדויקת מקבלים בתיאום.' },
  { key: 'hours', re: /(באיזה|באילו|איזה|אילו) (שעות|ימים|יום|שעה)|מתי (ה?אימו|מתאמנים|יש|זה|אתם)|מה ה?(שעות|ימים)|שעות ה?(פעילות|אימו)/,
    text: SCHEDULE },
  { key: 'kupa', re: /קופת חולים|קופות ה?חולים|קופה|קופת|סבסוד|החזר מה/,
    text: 'יש סבסוד מקופות החולים. בשיחת ההיכרות בודקים יחד מה מגיע לכם לפי הקופה והביטוח.' },
  { key: 'online', re: /אונליין|(^| )ב?זום|מרחוק|(גרים|גרה|גר) (רחוק|ב)/,
    text: 'כן, יש ליווי אישי אונליין בזום, לילדים ולמשפחות מכל הארץ.' },
  { key: 'group', re: /קבוצה|קבוצות|קבוצתי|אימונים אישיים|אימון אישי|אחד על אחד/,
    text: 'יש גם קבוצות קטנות וגם אימון אישי אחד על אחד. קבוצה מתאימה למי שנהנה מחברים, ואישי למי שצריך התאמה מדויקת.' },
];

const OFFER_DM = 'אם תרצו, אספר לכם בקצרה איך שלומי מלווה ילדים ומשפחות 🙂';
const OFFER_COMMENT = 'אם תרצו, אספר לכם בקצרה איך שלומי מלווה ילדים ומשפחות. כתבו לי כאן "כן" 🙂';
export const YES_TITLE = 'כן, ספרו לי';
export const YES_PAYLOAD = 'START_FLOW';
export const ASK_TITLE = 'יש לי שאלה';
export const ASK_PAYLOAD = 'ASK';
export const ASK_TEXT = 'בשמחה 🙂 כתבו לי את השאלה.';
export const HUMAN_TEXT = 'שאלה טובה 🙏 אני העוזר האוטומטי של שלומי, ולא רוצה לענות לכם סתם. שלומי יחזור אליכם בעצמו. אם נוח, השאירו כאן מספר טלפון ושלומי יתקשר.';
// מי שכתב הודעה אישית ומפורטת רוצה בן אדם, לא שאלון
export const PERSONAL_TEXT = 'תודה שכתבתם ושיתפתם 🙏 כאן העוזר של שלומי. ההודעה שלכם עוברת לשלומי, והוא יחזור אליכם בעצמו.\n\nאם נוח, השאירו כאן מספר טלפון ושלומי יתקשר 🙂';
export const HANDOFF_TEXT = 'הבנתי 🙏 שלומי יחזור אליכם בעצמו עם כל הפרטים, בלי שום התחייבות. אם נוח, השאירו כאן מספר טלפון ושלומי יתקשר.';
export const PHONE_THANKS = 'תודה! 🙏 שלומי יחזור אליכם בהקדם.';

const PHONE = /(?:\+?972[-\s]?|0)(?:[23489]|5\d|7\d)[-\s]?\d{3}[-\s]?\d{4}/;
export function findPhone(text) {
  const m = (text || '').match(PHONE);
  return m ? m[0].replace(/[-\s]/g, '') : null;
}
export const isPersonal = (text) => normalize(text).split(' ').filter(Boolean).length >= 12;
export const STOP_TEXT = 'סבבה, עוצרים כאן 🙏 אם תרצו משהו, פשוט כתבו.';

const GREETING = /^(היי|הי|שלום|אהלן|בוקר טוב|ערב טוב|צהריים טובים|סליחה|תגיד|תגידי|תגידו|רציתי לשאול|רציתי לדעת|שאלה)\s+/;
const QUESTION_START = /^ו?(כמה|איפה|היכן|מתי|איך|מה|מהו|מהי|מהם|האם|למה|מדוע|מי|אילו|(?:איזה|איזו) (?:גיל|גילאים|שעות|שעה|ימים|יום|ציוד|בגדים|נעליים)|מאיזה|באיזה|לאיזה|אפשר|יש לכם|יש לך|יש אימונים|יש אימון|יש חוג|יש קבוצה|יש קבוצות|בן כמה|בת כמה|בני כמה)( |$)/;
const ASKING = /לדעת|מחיר|עלות|כמה עולה|כמה זה עולה/;

function strip(text) {
  let t = normalize(text);
  for (let i = 0; i < 3 && GREETING.test(t); i++) t = t.replace(GREETING, '');
  return t;
}

export function isQuestion(text) {
  const t = strip(text);
  if (t === 'מתי' && !/[?؟]/.test(text)) return false; // מתי הוא גם שם של ילד
  return /[?؟]/.test(text || '') || QUESTION_START.test(t) || ASKING.test(t);
}

// "אשמח": כן. "לא תודה": לעצור
export const isYes = (text) => /^(כן|אשמח|בטח|ברור|יאללה|סבבה|מעולה|אוקיי?|yes|ok)( |$)/.test(strip(text));
export const isStop = (text) => /^(לא תודה|לא רוצה|לא מעוניינ|לא מעוניין|לא רלוונטי|עזוב|עזבי|עזבו|די$|תפסיק|תפסיקו|stop$)/.test(strip(text));

export function findTopics(text) {
  const t = strip(text)
    // "הוא עולה במשקל" זה לא מחיר
    .replace(/עולה (ב)?משקל/g, '');
  return TOPICS.filter((x) => x.re.test(t)).slice(0, 3);
}

// שאלו איפה אנחנו נמצאים: את זה עונים אחרי שיודעים מאיפה הם (area.js)
export const asksLocation = (text) => findTopics(text).some((x) => ['location', 'exists'].includes(x.key));

// התשובה עצמה (עד 3 נושאים בהודעה אחת), או null אם אין לנו תשובה
export function answerText(text, { skipLocation = false } = {}) {
  const found = findTopics(text).filter((x) => !(skipLocation && x.key === 'location'));
  // "כן, יש אימונים" מיותר כשכבר עונים על גיל או מחיר
  if (found.length > 1) found.splice(found.findIndex((x) => x.key === 'exists') >>> 0, found.some((x) => x.key === 'exists') ? 1 : 0);
  // שני נושאים יכולים לחלוק תשובה אחת (כמה אימונים + באילו ימים), ואז היא מופיעה פעם אחת
  return found.length ? [...new Set(found.map((x) => x.text))].join('\n\n') : null;
}

export function answerMessage(body, { source, offer }) {
  if (!offer) return { text: body };
  if (source === 'comment') return { text: `${body}\n\n${OFFER_COMMENT}` };
  return {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text: `${body}\n\n${OFFER_DM}`.slice(0, 640),
        buttons: [
          { type: 'postback', title: YES_TITLE, payload: YES_PAYLOAD },
          { type: 'postback', title: 'יש לי עוד שאלה', payload: ASK_PAYLOAD },
        ],
      },
    },
  };
}

// מילים שמופיעות גם בשיחה רגילה ("איזה אימון מהמם"). לבדן הן לא סיבה לפתוח שאלון
const WEAK = new Set(['איפה', 'נמצאים', 'מיקום', 'כתובת', 'סניף', 'נתניה', 'אור עקיבא', 'אימון', 'אימונים', 'עולה', 'אונליין', 'ליווי', 'הכרות', 'היכרות']);
const JOIN = /להירשם|להרשם|להצטרף|לתאם|לקבוע|להתחיל/;
const INTENT = /(^| )(רוצה|רוצים|אשמח|נשמח|מעוניינ\S*|מעוניין|מחפש\S*|צריך|צריכה|להירשם|להרשם|להצטרף|לתאם|להתחיל|אפשר|בבקשה)( |$)/;

// מה עושים כשמילה של השאלון הופיעה: answer / flow / human / ignore
export function decide(text, ruleKeyword) {
  const question = isQuestion(text);
  const body = answerText(text);
  const hit = keywords(ruleKeyword).filter((k) => matches(text, k));
  const onlyKeyword = hit.some((k) => normalize(k) === normalize(text));
  const strong = hit.some((k) => !WEAK.has(normalize(k)));
  if (body && (question || onlyKeyword)) return { action: 'answer', body };
  const t = strip(text);
  if (onlyKeyword || strong || JOIN.test(t) || (INTENT.test(t) && !question)) return { action: 'flow' };
  return { action: question ? 'human' : 'ignore' };
}
