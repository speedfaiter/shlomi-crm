# אוטומציה לחשבון האנגלי (@shlomichen.global)

## למה Worker שני ולא מהתחלה
- אותה אפליקציית מטא (MBTM Message Assistant) כבר מאושרת לשליחת הודעות. אפליקציה חדשה = בדיקת מטא מחדש (ימים עד שבועות).
- לאפליקציה יש כתובת webhook אחת. לכן ה-Worker העברי מקבל הכל ומעביר עותק (עם אותה חתימה) ל-Worker האנגלי (`FORWARD_URL`).
- ל-Worker האנגלי מסד נתונים משלו, חוקים משלו, טוקן משלו וטקסטים באנגלית (`LANG=en`). הוא מטפל רק באירועים של החשבון שלו (`FILTER_BY_ACCOUNT=1`).

## שלבים (מתוך התיקייה instagram-dm במק)
1. החשבון האנגלי חייב להיות חשבון מקצועי (Business/Creator). באפליקציה ← "API setup with Instagram login" ← Add account ← מתחברים ל-@shlomichen.global ← Generate token. מדליקים את "Webhook subscription" ליד החשבון.
2. מסד נתונים: `npx wrangler d1 create instagram-dm-global` ← מעתיקים את ה-id ל-`wrangler-global.toml`.
3. טבלאות + חוקים:
   ```
   npx wrangler d1 execute instagram-dm-global --remote --file src/schema.sql -c wrangler-global.toml
   npx wrangler d1 execute instagram-dm-global --remote --file src/seed-rules-global.sql -c wrangler-global.toml
   ```
4. סודות (כל אחד: מעתיקים, ואז הפקודה): `IG_APP_SECRET`, `META_APP_SECRET`, `VERIFY_TOKEN`, `IG_APP_ID`, `ADMIN_PASSWORD`
   `pbpaste | tr -d ' \n' | npx wrangler secret put IG_APP_SECRET -c wrangler-global.toml`
5. פריסה: `npx wrangler deploy -c wrangler-global.toml`
6. טוקן: נכנסים ל-`https://instagram-dm-global.shlomichen.workers.dev/admin` ומדביקים את הטוקן משלב 1 (כמו שנעשה בחשבון העברי).
7. ב-Worker העברי מוסיפים ב-`wrangler.toml` תחת `[vars]`:
   `FORWARD_URL = "https://instagram-dm-global.shlomichen.workers.dev/webhook"` ופורסים `npx wrangler deploy`.
8. בדיקה: `npx wrangler tail -c wrangler-global.toml`, ומחשבון אחר שעוקב מגיבים HOODIE על פוסט בחשבון האנגלי.

## לפני שמפעילים
- להחליף `GUIDE_URL` בקישור לדף המדריך (בדף הניהול, או לפני שלב 3 בקובץ).
