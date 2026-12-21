// הבנת הודעות חופשיות בעזרת Gemini (רק אם הוגדר מפתח GEMINI_API_KEY).
// ה-AI לא כותב להורים כלום: הוא רק מתרגם את ההודעה לאחת מהשאלות הקבועות שלמטה,
// והבוט עונה עליה בנוסח המאושר של שלומי. בכל תקלה ממשיכים בלי AI.

// שאלה קבועה לכל נושא (כל אחת מזוהה ע"י הכללים ב-faq.js)
export const CANON = [
  'כמה זה עולה?',
  'איך משלמים על אימון היכרות?',
  'מה התוכנית באימון האישי?',
  'איפה אתם נמצאים?',
  'באיזה ימים ושעות?',
  'מאיזה גיל?',
  'כמה פעמים בשבוע?',
  'כמה זמן כל אימון?',
  'מה צריך להביא לאימון?',
  'יש החזר מקופת חולים?',
  'יש אונליין?',
  'זה אימון אישי או קבוצתי?',
  'כמה ילדים בקבוצה?',
  'יש ליווי אישי?',
  'אפשר אימון ניסיון?',
  'יש התחייבות?',
  'איך נרשמים?',
  'איך זה עובד?',
  'כמה זמן התהליך?',
  'מה עושים באימון?',
  'אפשר לבוא עם אח?',
  'הילד עם עודף משקל, איך אתה יכול לעזור?',
  'כמה זמן לוקח לראות שינוי במשקל?',
  'זה כולל תזונה?',
  'מתאים לילד ביישן עם ביטחון עצמי נמוך?',
  'אתם מאמנים ילדים?',
];
// בלי שאלה מוכרת
const SPECIAL = {
  SENSITIVE: null, // נושא רגיש או אישי: נשאר כמו שהוא, והכללים מעבירים לשלומי
  INTEREST: 'מחפשת אימונים לילד שלי',
  NONE: null,
};

const PROMPT = `אתה עוזר לבוט של שלומי חן, מאמן כושר לילדים ונוער (נתניה, אור עקיבא, ליווי אונליין).
הורה שלח הודעה באינסטגרם. בחר את השאלות מהרשימה שההודעה שואלת (עד 3), בדיוק כפי שהן כתובות.
אם ההודעה רגישה (רפואה, הפרעת אכילה, קשב, מצוקה, תלונה, תשלום, הנחה, סיפור אישי) החזר ["SENSITIVE"].
אם ההורה רק מתעניין באימונים בלי שאלה ספציפית החזר ["INTEREST"].
אם אין התאמה, או שזו תשובה לשאלה של הבוט (עיר, גיל, שם), החזר ["NONE"].
אל תמציא שאלות. החזר JSON בלבד: {"q": [...]}
השאלות:
${CANON.map((q) => `- ${q}`).join('\n')}`;

// האם כדאי לשאול את ה-AI: הודעה של 3 מילים ומעלה שהכללים לא הבינו
export function worthAsking(text) {
  const t = (text || '').trim();
  return t.split(/\s+/).length >= 3 && t.length <= 600 && !/\d{7,}/.test(t.replace(/\D/g, ''));
}

// מחזיר טקסט חלופי (שאלה קבועה אחת או יותר) או null
export async function understand(env, text) {
  if (!env.GEMINI_API_KEY || !worthAsking(text)) return null;
  const model = env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: text.slice(0, 600) }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 120, responseMimeType: 'application/json' },
      }),
    });
    if (!res.ok) { console.error('ai', res.status, (await res.text()).slice(0, 200)); return null; }
    const data = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
    const q = JSON.parse(raw.replace(/^```(json)?|```$/g, '').trim()).q;
    const picked = (Array.isArray(q) ? q : [q]).filter((x) => typeof x === 'string');
    if (picked.some((x) => x in SPECIAL)) return SPECIAL[picked.find((x) => x in SPECIAL)];
    const valid = picked.filter((x) => CANON.includes(x)).slice(0, 3);
    return valid.length ? valid.join(' ') : null;
  } catch (e) {
    console.error('ai', e.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
