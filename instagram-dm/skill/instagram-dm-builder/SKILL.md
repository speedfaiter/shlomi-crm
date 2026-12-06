---
name: instagram-dm-builder
description: מדריך שלב אחרי שלב להקמת אוטומציה חינמית לאינסטגרם (כמו מניצ'אט): מי שמגיב מילה על ריל/פוסט, עונה לסטורי או שולח הודעה, מקבל הודעה פרטית עם לינק. כולל הודעה מקדימה עם כפתור, עוקבים בלבד, תשובה פומבית, שאלון לידים ודף ניהול. להשתמש כשמישהו רוצה להקים את זה מאפס בעצמו, בלי לשלם על כלי חיצוני.
---

# הקמת אוטומציית "תגובה ← הודעה" לאינסטגרם, מאפס

## איך לעבוד עם המשתמש
- הוא כנראה לא מתכנת. עברית פשוטה, **צעד אחד בכל פעם**, ואז לעצור ולחכות ל"המשך" או לצילום מסך.
- לכל צעד: למה הוא נחוץ, על מה בדיוק ללחוץ (שמות כפתורים כמו שהם במסך, באנגלית), ואיך יודעים שהצליח.
- **לעולם לא לבקש סיסמה, טוקן או secret בצ'אט.** סודות נכנסים רק בטרמינל של המשתמש. הכי בטוח: המשתמש מעתיק את הסוד, ואז מריץ `pbpaste | tr -d ' \n' | npx wrangler secret put NAME` (במק). כך אין רווחים מיותרים וזה לא מופיע על המסך.
- המסכים של מטא משתנים. אם הוא לא מוצא כפתור, לבקש צילום מסך ולהתאים.
- הוא מתחבר בעצמו למטא, לאינסטגרם ול-Cloudflare. אתה לא שולט בדפדפן שלו.
- **איפה רץ Claude?** אם Claude רץ בענן (claude.ai/code, אפליקציית הטלפון), אין לו גישה למחשב של המשתמש: המשתמש מדביק פקודות בטרמינל בעצמו, ושולח צילומי מסך. הכי נוח: להריץ את Claude Code **על המחשב שלו** (אפליקציית Claude ← Code ← Local), ואז Claude מריץ את הפקודות בעצמו.

## מה בונים
Cloudflare Worker (חינם) עם מסד D1:
- מקבל ממטא webhook על כל תגובה / הודעה, מזהה מילת מפתח, ושולח הודעה פרטית דרך ה-API הרשמי.
- דף ניהול עם סיסמה (`/admin`): חוקים, בחירת ריל, כפתור, תשובה פומבית, הודעה מקדימה, עוקבים בלבד, לידים.
- עמודי פרטיות ומחיקת נתונים (`/privacy`, `/data-deletion`) שמטא דורשת.
- עד 150 הודעות בשעה, והשאר בתור.

הקוד המלא נמצא בתיקייה `template/` שליד הקובץ הזה. מעתיקים אותה לתיקייה של המשתמש ועובדים ממנה. **לא כותבים את הקוד מחדש.**
- `src/flow.js` הוא שאלון לידים לדוגמה (שאלות, מחירים ולינקים של עסק מסוים). להתאים לעסק של המשתמש, או פשוט לא להפעיל חוקי שאלון.
- `src/schema.sql` כבר כולל הכול (שאלון, הודעה מקדימה, עוקבים בלבד). קבצי `migrate-*.sql` נחוצים רק למסד ישן.

## שלבים

**0. לפני שמתחילים.**
- חשבון אינסטגרם **מקצועי** (עסקי או יוצר): בפרופיל ← ☰ ← Account type and tools.
- Node.js על המחשב (nodejs.org, כפתור LTS). בדיקה: `node -v`.
- להעתיק את `template/` לתיקייה, ואז `npm install` ו-`npm test` (צריך `fail 0`).
- לשאול: שם המותג ומייל ליצירת קשר (לעמוד הפרטיות), ולמלא ב-`wrangler.toml`.

**1. Cloudflare.**
- `npx wrangler login` ← Allow בדפדפן. (אם הטרמינל נתקע אחרי "Successfully logged in", Control+C.)
- מסד הנתונים (פקודה אחת שגם מכניסה את ה-ID לקובץ):
  `npx wrangler d1 create instagram-dm | tee d1.txt; ID=$(grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' d1.txt | head -1); sed -i '' "s/REPLACE_WITH_D1_DATABASE_ID/$ID/" wrangler.toml; npx wrangler d1 execute instagram-dm --remote --file=src/schema.sql --yes`
- סיסמאות אקראיות + העלאה:
  `V=$(openssl rand -hex 16); P=$(openssl rand -hex 8); printf "VERIFY_TOKEN=%s\nADMIN_PASSWORD=%s\n" "$V" "$P" > secrets.local.txt; npx wrangler deploy && echo "$V" | npx wrangler secret put VERIFY_TOKEN && echo "$P" | npx wrangler secret put ADMIN_PASSWORD`
- בפעם הראשונה Cloudflare שואל על תת-דומיין workers.dev: `y`, ושם באנגלית קטנה.
- הכתובת: `https://instagram-dm.<שם>.workers.dev`. בדקות הראשונות ייתכן ERR_SSL בדפדפן. זה עובר לבד תוך 5–30 דקות.

**2. אפליקציה במטא (developers.facebook.com).**
- My Apps ← Create App ← שם ← Use case: **Manage messaging & content on Instagram** (תחת Business messaging) ← לשייך לתיק העסקי ← Create.
- ⚠️ **מלכודת חשובה:** באפליקציות חדשות מטא מציגה "API setup with Instagram login is not available for newer apps" ומאפשרת רק Unified login. הקוד הזה בנוי על **Instagram login**. אם יש למשתמש אפליקציה **ישנה** שבה עדיין מופיע "API setup with Instagram login", להשתמש בה. אחרת צריך להתאים את `src/meta.js` ל-Facebook Login / Unified (graph.facebook.com, טוקן של עמוד), ולהגיד את זה למשתמש בכנות.
- במסך API setup with Instagram login: **Add all required permissions**.

**3. מפתחות.** במסך הזה מופיעים Instagram app ID ו-Instagram app secret (לא ה-App ID הרגיל).
- `printf %s <INSTAGRAM_APP_ID> | npx wrangler secret put IG_APP_ID` (המספר לא סודי. `printf` ולא `echo`, כדי שלא ייכנס Enter).
- ה-secret דרך `pbpaste` (ראו למעלה): `IG_APP_SECRET`.
- ⚠️ **גם** `META_APP_SECRET` = ה-App secret שב-**App settings ← Basic**. מטא חותמת webhooks לפעמים עם הסוד הזה ולא עם ה-Instagram app secret. בלעדיו כל תגובה נדחית עם `bad signature`.

**4. Webhook.** Configure webhooks: Callback URL = הכתובת + `/webhook`, Verify token = מה-`secrets.local.txt` (פותחים עם `open -e secrets.local.txt`). Verify and save. לסמן Subscribe ל-**comments**, **messages**, **messaging_postbacks**. גרסת ה-API תואמת ל-`GRAPH_VERSION` ב-`wrangler.toml`. המתג "Attach a client certificate" נשאר **כבוי**.

**5. Business login ופרטיות.**
- Set up Instagram business login: Redirect URL = הכתובת + `/callback`.
- App settings ← Basic: Privacy Policy URL = `/privacy`, User data deletion (Instructions URL) = `/data-deletion`, קטגוריה, אייקון (כל תמונה ריבועית. במק אפשר לייצר: `sips -s format png /System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericApplicationIcon.icns --out ~/Downloads/app-icon.png`). Save changes.

**6. בודק.** App roles ← Roles ← Add People ← **Instagram Tester** ← שם המשתמש (לבחור מההצעה שנפתחת, אחרת "Form can't be saved"). לאשר בדפדפן במחשב: instagram.com/accounts/manage_access ← Tester invites ← Accept.
- אם יש אימות דו-שלבי וה-SMS לא מגיע: קודי גיבוי באפליקציית אינסטגרם (Accounts Center ← Password and security ← Two-factor ← Additional methods ← Backup codes). להתחבר לאינסטגרם בדפדפן עם **שם משתמש וסיסמה**, לא עם "Log in with Facebook".

**7. חיבור החשבון.** קודם לנסות `/admin` ← "חיבור אינסטגרם".
- אם מתקבל `Error validating verification code... redirect_uri` (קורה באפליקציות ישנות), דרך עוקפת שעובדת:
  1. במטא, שלב Generate access tokens: Add account, ולהדליק את המתג **"Webhook subscription"** ליד החשבון (בלי זה לא יגיעו webhooks).
  2. **Generate token** ← I understand ← Copy.
  3. בטרמינל (מדביקים את הפקודה **לפני** שמעתיקים את הטוקן, ולוחצים Enter **אחרי**, כי העתקת הפקודה מחליפה את מה שהועתק):
     `T=$(pbpaste | grep -oE 'IG[A-Za-z0-9_-]{100,}' | head -1); echo "אורך: ${#T}"; [ ${#T} -gt 100 ] && npx wrangler d1 execute instagram-dm --remote --yes --command "INSERT INTO settings (key,value) VALUES ('token','$T'),('token_at','$(date +%s)'),('ig_user_id','<IG_ACCOUNT_ID>'),('username','<USERNAME>'),('token_error','') ON CONFLICT(key) DO UPDATE SET value=excluded.value"`
     (את IG_ACCOUNT_ID רואים מתחת לשם החשבון באותו מסך.)
  4. אחרי זה לא ללחוץ "חיבור מחדש" בדף הניהול. הטוקן מתחדש לבד כל 20 יום.
- הצלחה: בדף הניהול "מחובר @username", ומופיעות תמונות הרילס.

**8. פרסום.** בתפריט האפליקציה: Publish (פרסום). בלי זה מגיעים webhooks רק מחשבונות עם תפקיד באפליקציה.

**9. חוק ראשון ובדיקה.** בדף הניהול: מילה, ריל (או כל הפוסטים), הודעה, כפתור + לינק, הודעה מקדימה / עוקבים בלבד, תשובה פומבית (כמה נוסחים, אחד בכל שורה). לבדוק עם תגובה **מחשבון אחר** (לעצמו המערכת לא עונה).
- לינק שהוא דף Claude (claude.ai/artifact) חייב להיות משותף לכולם. בודקים בחלון גלישה בסתר.

**10. סיכום למשתמש.** קובץ קצר בעברית: איך מוסיפים חוק, כמה מילים עם פסיקים, כפתור ותשובה פומבית, תור מעל 150 בשעה, ומה עושים כשמשהו מפסיק לעבוד. להזכיר לא להפעיל את אותה מילה גם במניצ'אט.

## כשמשהו לא עובד (לפי הסדר)
1. דף הניהול ← "פעילות אחרונה": נשלח / נכשל (הסיבה כתובה) / ריק.
2. ריק? `npx wrangler tail` (מתוך התיקייה) ותגובה חדשה מחשבון אחר:
   - אין `POST /webhook` בכלל: שדות ה-webhook, מתג Webhook subscription ליד החשבון, האפליקציה Published.
   - `bad signature`: להכניס מחדש IG_APP_SECRET ו-META_APP_SECRET עם `pbpaste`.
   - `comment ... no rule`: המילה לא תואמת (מילה שלמה, ו/ה/ל/ב/ש לפניה מותרת).
   - הודעה נכשלה עם שגיאת טוקן: Generate token מחדש (שלב 7).
3. "POST ... Ok" ב-tail אומר רק שהשרת לא קרס, ולא שהבקשה התקבלה. ה-`(log)` שמתחת מראה מה באמת קרה.

## עדכון קוד אחר כך
עורכים בתיקייה, ואז `npx wrangler deploy`. שינוי במבנה המסד: קובץ SQL ו-`npx wrangler d1 execute instagram-dm --remote --yes --file=...`. חשוב: לא להדביק פקודה בתוך `wrangler tail` שרץ (קודם Control+C).

## מגבלות שכדאי להגיד בכנות
- מטא יכולה לשנות כללים, לבקש App Review או להגביל. השימוש באחריות המשתמש.
- הודעה פרטית לתגובה: עד 7 ימים מהתגובה. הודעה רגילה: עד 24 שעות מההודעה של האדם.
- הזיהוי לפי מילים, לא לפי הבנת משפטים. לבחור מילים ייחודיות.
