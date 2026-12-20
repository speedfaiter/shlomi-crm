// שאלון לידים בתוך ההודעות הפרטיות: שאלה אחת בכל פעם, חלקן עם כפתורי בחירה מהירה.

// ההודעה הראשונה: קודם היכרות, בלי שאלות ובלי מחירים. השאלון מתחיל רק אם רוצים
// שואלים קודם אם מכירים את שלומי. מי שלא, מקבל רקע, את האתר וכתבות מהטלוויזיה
// "שלום" / "היי" לבד: קודם שואלים במה אפשר לעזור, כי לא כל מי שכותב מתעניין באימונים
export const GREET_Q = 'היי 👋 כאן העוזר של שלומי חן. איך אפשר לעזור?';
export const GREET_Q_COMMENT = 'היי 👋 כאן העוזר של שלומי חן. איך אפשר לעזור? מתעניינים באימונים או בליווי, או שזו הודעה אישית לשלומי?';
export const GREET_TRAIN = ['אימונים / ליווי', 'GREET:train'];
export const GREET_PERSONAL = ['הודעה אישית לשלומי', 'GREET:personal'];
export const PERSONAL_MSG = 'בשמחה 🙂 כתבו כאן את ההודעה, ושלומי יענה לכם בעצמו.';
export const PERSONAL_THANKS = 'תודה! 🙏 שלומי יקרא ויענה לכם בעצמו.';
export const KNOW_Q = 'היי 👋 תודה שכתבתם! כאן העוזר של שלומי חן.\n\nלפני הכול, אתם כבר מכירים את שלומי ואת השיטה שלו?';
// אחרי "שלום" כבר הצגנו את עצמנו: בלי ברכה שנייה
export const KNOW_Q_SHORT = 'בשמחה 🙂 לפני הכול, אתם כבר מכירים את שלומי ואת השיטה שלו?';
export const KNOW_Q_COMMENT = `${KNOW_Q}\nכתבו לי כאן "כן" או "עוד לא" 🙂`;
export const KNOW_YES = { title: 'כן, מכירים', payload: 'KNOW_YES' };
export const KNOW_NO = { title: 'עוד לא, ספרו לי', payload: 'KNOW_NO' };
export const KNOWN_TEXT = 'כיף לשמוע 🙂';

// אחרי ההיכרות: מה מעניין אתכם? הודעה אחת עם חמש אפשרויות
export const PICK_Q = 'מה מעניין אתכם? בחרו 👇';
export const PICKS = [
  { key: 'group', title: 'אימון קבוצתי', re: /קבוצ/ },
  { key: 'personal', title: 'אימון אישי', re: /אימון אישי|אחד על אחד|1 על 1/ },
  { key: 'close', title: 'ליווי אישי', re: /ליווי|צמוד|אונליין|90/ },
  { key: 'digital', title: 'תוכניות דיגיטליות', re: /דיגיטל|תוכני/ },
  { key: 'courses', title: 'קורסים', re: /קורס|סדנ|מדריך/ },
];
// כפתורים אחד מתחת לשני (עד 3 בהודעה): אימונים וליווי, ואז תוכניות וקורסים
export const PICK_MORE = 'ויש גם:';
export function pickMessages(prefix = '') {
  const item = (k) => { const p = PICKS.find((x) => x.key === k); return [p.title, `PICK:${p.key}`]; };
  return [
    buttons(prefix ? `${prefix}\n\n${PICK_Q}` : PICK_Q, [item('group'), item('personal'), item('close')]),
    buttons(PICK_MORE, [item('digital'), item('courses')]),
  ];
}
export function pickChoice(text, payload) {
  if (payload?.startsWith('PICK:')) return payload.slice(5);
  if (payload) return null;
  return PICKS.find((p) => p.re.test(text || ''))?.key || null;
}
// קצר: שני משפטים ושני קישורים, ובאותה הודעה שאלה אחת שממשיכה את השיחה
export const ABOUT = 'שלומי חן, "מוביל ילדים להצלחה", מלווה ילדים ונוער בגילאי 5–18 בשיטת MBTM: תנועה, רגש והרגלים טובים בבית. יותר מ-990 משפחות כבר עברו איתו את הדרך 💪';
// תמונה של שלומי, מהשרת של הבוט עצמו (src/photo.js), נשלחת לפני הרקע
export const ABOUT_IMAGE = 'https://instagram-dm.shlomichen.workers.dev/shlomi.jpg';
export const INVITE_DM = 'רוצים לספר לי קצת על הילד/ה, כדי שנבין במה אפשר לעזור? בלי שום התחייבות 🙂';
export const INVITE_COMMENT = 'רוצים לספר לי קצת על הילד/ה, כדי שנבין במה אפשר לעזור? כתבו לי כאן "כן", או פשוט שאלו כל שאלה. בלי שום התחייבות 🙂';
export const INTRO = 'תודה! 🙏 כמה שאלות קצרות, כדי ששלומי יבין איך הכי נכון לעזור.';

export const QUESTIONS = [
  { key: 'child', label: 'שם הילד/ה', text: 'מה השם של הילד/ה? 😊' },
  { key: 'age', label: 'גיל', text: 'בן/בת כמה?', options: ['4-6', '7-9', '10-13', '14+'] },
  { key: 'goal', label: 'מטרה', text: 'מה הכי חשוב לכם להשיג?', options: ['ביטחון עצמי', 'כושר ומשקל', 'משמעת וריכוז', 'אחר'] },
  { key: 'area', label: 'אזור', text: 'מאיפה אתם בארץ?', options: ['נתניה והסביבה', 'אור עקיבא והסביבה', 'אזור אחר'] },
  { key: 'tried', label: 'ניסו לפני', text: 'ניסיתם משהו לפני?', options: ['כן', 'לא'] },
];

// המסלולים שמוצעים אחרי ההיכרות. העובדות מהאתר וממה ששלומי מסר
const SCHEDULE_SHORT = 'בנתניה (שלישי וחמישי) או באור עקיבא (שני ורביעי)';
export const SERVICES = [
  { key: 'close', title: 'ליווי אונליין 90 יום', re: /צמוד|אונליין|מרחוק|זום|90 יום/,
    text: 'ליווי אישי אונליין צמוד, 90 יום, מכל מקום בארץ 💻' },
  // לפני "אימון אישי", כדי ש"אימון אישי רגשי" לא ייתפס כאימון אישי רגיל
  { key: 'emotional', title: 'אימון אישי רגשי', re: /רגש/,
    text: 'אימון אישי רגשי: ביטחון עצמי, דימוי עצמי, אכילה רגשית והתפרצויות 💛' },
  { key: 'personal', title: 'אימון אישי', re: /אישי|אחד על אחד|1 על 1/,
    text: `אימון אישי, אחד על אחד עם שלומי, ${SCHEDULE_SHORT}. כל אימון שעה, ואת השעה קובעים בנפרד. התוכנית נבנית לגוף, לגיל ולאופי של הילד/ה, וזה מתאים במיוחד לילד מתבייש, לילד בעודף משקל או לילד שלא מוצא את עצמו בחוגים 💪` },
  { key: 'group', title: 'אימון בקבוצה', re: /קבוצ/,
    text: `קבוצות קטנות, כל אימון שעה. בנתניה בימי שלישי וחמישי: בנות 16:00–17:00, בנים 17:00–18:00. באור עקיבא בימי שני ורביעי. מתאים לילדים שנהנים מחברים ומאווירה 🤸` },
  { key: 'courses', title: 'קורסים וסדנאות', re: /קורס|סדנ|מדריך/ },
];
export const MENU_TEXT = 'במה שלומי יכול לעזור לכם? בחרו את מה שהכי מתאים 👇';
export const MENU_MORE = 'ויש גם:';
export const PHONE_ASK = 'רוצים ששלומי יחזור אליכם עם כל הפרטים? השאירו כאן מספר טלפון, ואם תרצו גם שם וגיל של הילד/ה 🙂';

// הודעה עם כפתורים אחד מתחת לשני, כמו בבוטים בוואטסאפ (עד 3 כפתורים בהודעה)
export function buttons(text, items) {
  return {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text: text.slice(0, 640),
        buttons: items.map(([title, payload]) => ({ type: 'postback', title: title.slice(0, 20), payload })),
      },
    },
  };
}

// התפריט בשתי הודעות: שלושה אימונים, ואחר כך אונליין, קורסים ושאלה
export function menuMessages(prefix = '') {
  const by = (k) => SERVICES.find((x) => x.key === k);
  const item = (k) => [by(k).title, `SERVICE:${k}`];
  return [
    buttons(prefix ? `${prefix} ${MENU_TEXT}` : MENU_TEXT, [item('personal'), item('emotional'), item('group')]),
    buttons(MENU_MORE, [item('close'), item('courses'), ['יש לי שאלה', 'ASK']]),
  ];
}

// כפתור, או מילה מוכרת בטקסט ("אימון אישי לבת שלי")
export function pickService(text, payload) {
  if (payload?.startsWith('SERVICE:')) return SERVICES.find((x) => `SERVICE:${x.key}` === payload) || null;
  if (payload) return null;
  return SERVICES.find((x) => x.re.test(text || '')) || null;
}

const CHOICES = {
  talk: { title: 'שיחה עם שלומי', link: 'talk_url', button: 'לוואטסאפ של שלומי',
    text: 'מעולה! שלומי ישמח להכיר אתכם ואת הילד/ה. כתבו לו בוואטסאפ, בלי שום התחייבות 🙂' },
  intro: { title: 'אימון היכרות 119₪', link: 'pay_intro', button: 'לפרטים ותיאום',
    text: 'אימון היכרות (119₪) בנתניה או באור עקיבא: שלומי מכיר את הילד/ה ואת המשפחה, ומשם בונים יחד תוכנית. לפרטים ותיאום:' },
  consult: { title: 'שיחת וידאו בחינם', link: 'pay_consult', button: 'לפרטים ותיאום',
    text: 'שיחת וידאו עם שלומי, במבצע לזמן מוגבל בלי עלות: היכרות, אבחון ושיחה עם ההורים והילד. לתיאום:' },
  online: { title: 'ליווי אונליין', link: 'online_url', button: 'לפרטים',
    text: 'מעולה! 💻 ליווי אונליין צמוד, מכל מקום בארץ. הנה כל הפרטים:' },
  courses: { title: '📚 קורסים ומדריכים' },
};
const NO_LINK = 'ניצור איתכם קשר בקרוב לתיאום 🙏';

// כשאין קישור תשלום בהגדרות: שולחים לוואטסאפ לתיאום
const WHATSAPP = 'https://wa.me/message/5ZJASLFLUQJUO1';
const DEFAULT_LINKS = { talk_url: WHATSAPP, pay_intro: WHATSAPP, pay_consult: WHATSAPP, online_url: 'https://shlomichen-mbtm.netlify.app/coaching.html' };

export const COURSES_TEXT = 'הקורסים והמדריכים שלנו כבר עזרו לאלפי הורים וילדים 💪 מה מעניין אתכם?';
export const COURSES = [
  { title: 'סדנת הורים 199₪', button: 'להרשמה', url: 'https://my.schooler.biz/s/113906/sadnakids',
    text: 'סדנה מקוונת להורים לילדים בעודף משקל ואכילה רגשית (גילאי 5–14): 4 מפגשים עם כלים להתמודד עם נשנושים, אכילה מול מסכים, ואיך לדבר עם הילד על אוכל ומשקל. במבצע: 199₪ במקום 350₪ 🙌' },
  { title: 'הסופר של אמא 99₪', button: 'לתוכנית', url: 'https://my.schooler.biz/s/83678/1730061485262',
    text: '"הכוח אצלך": תוכנית דיגיטלית להורים שרוצים לשנות את הרגלי התזונה ואורח החיים של הילדים ושל כל המשפחה. במבצע: 99₪ במקום 149₪ 🛒' },
  { title: 'ליווי אישי אונליין', button: 'לפרטים', url: 'https://shlomichen-mbtm.netlify.app/coaching.html',
    text: 'ליווי אישי 1:1 אונליין בשיטת MBTM: תהליך אישי או משפחתי שבונה אמון, צמיחה רגשית וביטחון חברתי אצל הילד 💻' },
  { title: 'הרצאה לבית ספר', button: 'לתיאום בוואטסאפ', url: WHATSAPP,
    text: 'הרצאות לילדים ונוער ("מה שלומי?", "תופעת הקפוצ\'ון") לבתי ספר ומוסדות, פרונטלי או בזום. בואו נתאם 🎤' },
  { title: '🍞 מדריך לחם חינם', button: 'להורדה', url: 'https://mbtm.ravpage.co.il/lehem%20bari',
    text: 'מדריך "לחם בריא לילדים": מתכון בסיס, וריאציות וטיפים שעובדים גם עם ילדים בררנים. חינם, הורדה מיידית 🎁' },
  { title: '📝 שאלון הורות חינם', button: 'לשאלון', url: 'https://mbtmisrael.my.canva.site/c98mvvt1f0myjve4',
    text: 'שאלון "אמונות הורה": מזהה דפוסים שמשפיעים על ההורות, ובסופו ניתוח אישי. חינם 🎁' },
  { title: '🍳 מתכונים חינם', button: 'למתכונים', url: 'https://shlomichen-mbtm.netlify.app/recipes/',
    text: '"במטבח של שלומי וזינגי": מתכונים בריאים לילדים, בלי טיגון ובלי חומרים משמרים. חינם 🍳' },
];

export const CHOICE_STEP = QUESTIONS.length;
export const COURSES_STEP = CHOICE_STEP + 1;

function choicesFor(answers) {
  const local = /נתניה|אור עקיבא/.test(answers.area || '');
  // שיחה עם שלומי ראשונה: הצעד הכי רך, בלי תשלום
  return local ? ['talk', 'intro', 'consult', 'courses'] : ['talk', 'consult', 'online', 'courses'];
}

const pickBy = (items, text) => items.find((i) => text.includes(i.title) || i.title.includes(text));

// ההודעה של שלב מסוים: שאלה (עם כפתורי בחירה אם יש) או בחירת המסלול בסוף
export function stepMessage(step, answers) {
  if (step < QUESTIONS.length) {
    const q = QUESTIONS[step];
    return { text: q.text, options: q.options || null };
  }
  if (step === CHOICE_STEP) {
    return { text: 'תודה ששיתפתם 🙏 מה הצעד הבא שהכי מתאים לכם?', options: choicesFor(answers).map((k) => CHOICES[k].title) };
  }
  return { text: COURSES_TEXT, options: COURSES.map((c) => c.title) };
}

// האם הטקסט הוא אחת מהאפשרויות שהוצעו בשלב הזה (גם אם הקלידו אותה)
export function isOption(step, answers, text) {
  return (stepMessage(step, answers).options || []).includes(text.trim());
}

// מקבלים תשובה ומחזירים את השלב הבא, או את ההודעה האחרונה כשהשאלון נגמר
export function answer(step, answers, text, settings) {
  const next = { ...answers };
  // בחירה נקלטת רק מכפתור או מתשובה קצרה. משפט כמו "לא ישר לשלם על אימון היכרות" הוא לא בחירה
  const short = text.trim().split(/\s+/).length <= 4;
  if (step < QUESTIONS.length) {
    next[QUESTIONS[step].key] = text.slice(0, 200);
    return { step: step + 1, answers: next, done: false };
  }
  if (step === COURSES_STEP) {
    const c = short ? pickBy(COURSES, text) : null;
    // כתבו משהו שהוא לא אחת האפשרויות: שלומי עונה בעצמו
    if (!c) return { handoff: true, step, answers: { ...next, note: text.slice(0, 500) } };
    next.choice = c.title;
    return { step: step + 1, answers: next, done: true, final: { text: c.text, button: { url: c.url, title: c.button } } };
  }
  const keys = choicesFor(answers);
  const key = short && keys.find((k) => text.includes(CHOICES[k].title) || /קורס|מדריך/.test(text) && k === 'courses'
    || text.includes(CHOICES[k].title.split(' ')[0]));
  // לא בוחרים בשבילם, ובטח לא תשלום: מי שכתב משהו אחר מקבל את שלומי
  if (!key) return { handoff: true, step, answers: { ...next, note: text.slice(0, 500) } };
  if (key === 'courses') return { step: COURSES_STEP, answers: next, done: false };
  const c = CHOICES[key];
  next.choice = c.title;
  const url = settings[c.link] || DEFAULT_LINKS[c.link];
  const title = url === WHATSAPP && key !== 'talk' ? 'לתיאום בוואטסאפ' : c.button;
  const final = url ? { text: c.text, button: { url, title } } : { text: `${c.text.replace(/:$/, '.')} ${NO_LINK}` };
  return { step: step + 1, answers: next, done: true, final };
}

export function quickReplyMessage({ text, options }) {
  if (!options) return { text };
  return {
    text,
    quick_replies: options.map((title) => ({ content_type: 'text', title: title.slice(0, 20), payload: title })),
  };
}
