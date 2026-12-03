/**
 * إعدادات صفحة التقديم
 * عدّل القيم هنا ثم ارفع الملف على GitHub.
 * قوائم الجنسيات والدول والمدن في ملف lists.js.
 */
window.APP_CONFIG = {
  // رابط Web App بعد نشر سكربت الـ API (ينتهي بـ /exec).
  // اتركه فارغاً لتجربة الصفحة محلياً بدون إرسال حقيقي.
  API_URL: 'https://script.google.com/macros/s/AKfycbw0hIzNr2tV9FY6l1vU8ikAkd7SKQczbZGKn8cS5MOV7gcB-JmSgqVCptDqRQ4FvjG8Vw/exec',

  // اسم الجهة في عنوان الصفحة (الاسم الكامل موجود داخل الشعار)
  COMPANY_NAME: 'SJC',

  // وسيلة تواصل تظهر بعد الإرسال، مثال: 'jobs@company.com أو 0500000000'
  CONTACT_TEXT: '',

  // يتغير عند تعديل نص الإقرار، ويُحفظ مع كل طلب
  CONSENT_VERSION: '2026-12-v2',

  // تُستخدم فقط إذا تعذّر تحميل قائمة الوظائف من ورقة "الإعدادات"
  DEFAULT_POSITIONS: ['منظم حشود', 'خدمة عملاء', 'كاشير', 'إداري', 'مشرف ميداني', 'سائق', 'عامل مستودع'],
};
