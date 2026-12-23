// חוקים שמוסיפים בלי להיכנס לדף הניהול: הבוט מוסיף כל אחד פעם אחת. אחר כך עורכים ומוחקים אותו בדף הניהול כרגיל.
const SUSHI = {
  until: Date.parse('2026-12-30T00:00:00Z') / 1000,
  keyword: 'סושי, סושים, סוושי, סושיי, סושי מאפינס, מאפינס סושי, sushi',
  message: 'הנה המתכון לסושי מאפינס בתבנית, בלי לגלגל ובלי מחצלת 🍣 בתיאבון!',
  button_text: 'למתכון 🍣',
  button_url: 'https://shlomichen.com/recipes/sushi-muffins/',
  pre_text: 'היי {username}! 👋 ראיתי שביקשת את המתכון לסושי מאפינס 🍣 לשלוח לך?',
  public_reply: 'בדקו את ההודעות 😉',
};

export const NEW_RULES = [
  { ...SUSHI, id: 'sushi' }, // לכל הפוסטים
  { ...SUSHI, shortcode: 'De7TyrrFp6q', label: 'סושי מאפינס בתבנית' }, // הריל עצמו, כולל מי שכבר הגיב
  {
    shortcode: 'DhQkslCoQBg',
    until: Date.parse('2026-12-29T00:00:00Z') / 1000,
    label: 'שניצל אפוי בלי טיגון',
    keyword: 'שניצל, שניצלים, שנצל, שניצלל, שינצל, שניצל אפוי, מתכון, המתכון, רוצה, אני רוצה, בבקשה, שלח לי, שלחו לי, כל תגובה',
    message: 'הנה המתכון לשניצל אפוי בלי טיגון, פריך כמו של סבתא, בנינג\'ה או בתנור 🍗 בתיאבון!',
    button_text: 'למתכון 🍗',
    button_url: 'https://shlomichen.com/recipes/shnitzel-afui/',
    pre_text: 'היי {username}! 👋 תודה על התגובה. לשלוח לך את המתכון לשניצל האפוי? 🍗',
    public_reply: 'בדקו את ההודעות 😉',
  },
];
