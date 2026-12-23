export default {
  LANG: 'ar',
  TEXT: {
    ERROR_TYPES: {
      network: {
        code: 1,
        msg: 'خطأ في تنزيل الفيديو'
      },
      mse: {
        code: 2,
        msg: 'خطأ في إضافة بيانات الفيديو'
      },
      parse: {
        code: 3,
        msg: 'خطأ في التحليل'
      },
      format: {
        code: 4,
        msg: 'صيغة خاطئة'
      },
      decoder: {
        code: 5,
        msg: 'خطأ في فك الترميز'
      },
      runtime: {
        code: 6,
        msg: 'خطأ في الصياغة البرمجية'
      },
      timeout: {
        code: 7,
        msg: 'انتهت مهلة التشغيل'
      },
      other: {
        code: 8,
        msg: 'أخطاء أخرى'
      }
    },
    HAVE_NOTHING: 'لا توجد معلومات عن جاهزية الصوت/الفيديو',
    HAVE_METADATA: 'البيانات الوصفية للصوت/الفيديو جاهزة',
    HAVE_CURRENT_DATA: 'بيانات موضع التشغيل الحالي متاحة، لكن لا توجد بيانات كافية لتشغيل الإطار التالي/الملّي ثانية التالية',
    HAVE_FUTURE_DATA: 'تتوفر بيانات الموضع الحالي وإطار واحد تالٍ على الأقل',
    HAVE_ENOUGH_DATA: 'البيانات المتاحة كافية لبدء التشغيل',
    NETWORK_EMPTY: 'لم تتم تهيئة الصوت/الفيديو بعد',
    NETWORK_IDLE: 'الصوت/الفيديو نشط وتم اختيار مصدره، لكن الشبكة غير مستخدمة حاليًا',
    NETWORK_LOADING: 'جارٍ تنزيل البيانات في المتصفح',
    NETWORK_NO_SOURCE: 'لم يُعثر على مصدر للصوت/الفيديو',
    MEDIA_ERR_ABORTED: 'ألغى المستخدم عملية الجلب',
    MEDIA_ERR_NETWORK: 'حدث خطأ أثناء التنزيل',
    MEDIA_ERR_DECODE: 'حدث خطأ أثناء فك الترميز',
    MEDIA_ERR_SRC_NOT_SUPPORTED: 'الصوت/الفيديو غير مدعوم',
    REPLAY: 'إعادة التشغيل',
    ERROR: 'لا يوجد اتصال بالشبكة',
    PLAY_TIPS: 'تشغيل',
    PAUSE_TIPS: 'إيقاف مؤقت',
    PLAYNEXT_TIPS: 'تشغيل التالي',
    DOWNLOAD_TIPS: 'تنزيل',
    ROTATE_TIPS: 'تدوير',
    RELOAD_TIPS: 'إعادة التحميل',
    FULLSCREEN_TIPS: 'ملء الشاشة',
    EXITFULLSCREEN_TIPS: 'الخروج من ملء الشاشة',
    CSSFULLSCREEN_TIPS: 'ملء الصفحة',
    EXITCSSFULLSCREEN_TIPS: 'الخروج من ملء الصفحة',
    TEXTTRACK: 'الترجمة',
    TEXTTRACK_OFF: 'إيقاف',
    PIP: 'صورة داخل صورة PIP',
    SCREENSHOT: 'التقاط صورة',
    LIVE: 'مباشر',
    OFF: 'إيقاف',
    OPEN: 'تفعيل',
    MINI_DRAG: 'انقر مع الاستمرار للسحب',
    MINISCREEN: 'شاشة مصغرة',
    REFRESH_TIPS: 'يرجى',
    REFRESH: 'التحديث',
    FORWARD: 'تسريع',
    LIVE_TIP: 'مباشر'
  }
}
