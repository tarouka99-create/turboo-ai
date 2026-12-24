/**
 * TuRbOoO AI — interface translations (Arabic · English · French).
 *
 * Two layers:
 *   1. `data-i18n` markup for static text (fast, explicit).
 *   2. A DOM text-node pass (`translateTree`) that translates *any* text node
 *      whose trimmed content matches a dictionary key — this covers every string
 *      the app builds at runtime (toasts, errors, empty states, counters), plus a
 *      MutationObserver so newly rendered nodes are translated immediately.
 *
 * Originals are remembered per text node, so switching back to Arabic restores
 * the exact original text.
 */
(function () {
  const DICT = {
    'اللغة': { en: 'Language', fr: 'Langue' },
    'نسخة': { en: 'Build', fr: 'Version' },
    'تغيير كلمة المرور': { en: 'Change password', fr: 'Changer le mot de passe' },
    'كلمة المرور الحالية': { en: 'Current password', fr: 'Mot de passe actuel' },
    'تأكيد كلمة المرور': { en: 'Confirm password', fr: 'Confirmer le mot de passe' },
    'حفظ كلمة المرور': { en: 'Save password', fr: 'Enregistrer le mot de passe' },
    'أعد كتابتها': { en: 'Type it again', fr: 'Saisissez-le à nouveau' },
    'أدخل كلمة المرور الحالية': { en: 'Enter your current password', fr: 'Saisissez votre mot de passe actuel' },
    'تأكيد كلمة المرور غير مطابق': { en: 'Passwords do not match', fr: 'Les mots de passe ne correspondent pas' },
    'تم تغيير كلمة المرور': { en: 'Password changed', fr: 'Mot de passe modifié' },
    'كلمة المرور الحالية غير صحيحة': { en: 'Current password is wrong', fr: 'Mot de passe actuel incorrect' },
    'الكلمة الجديدة مطابقة للحالية': { en: 'The new password matches the current one', fr: 'Le nouveau mot de passe est identique' },
    'الوضع': { en: 'Mode', fr: 'Mode' },
    'إنشاء': { en: 'Create', fr: 'Créer' },
    'لوحة الإنشاء': { en: 'Create panel', fr: 'Panneau Créer' },
    'نسخ': { en: 'Copy', fr: 'Copier' },
    'تنزيل': { en: 'Download', fr: 'Télécharger' },
    'معاينة': { en: 'Preview', fr: 'Aperçu' },
    'تم النسخ': { en: 'Copied', fr: 'Copié' },
    'تعذّر النسخ': { en: 'Could not copy', fr: 'Copie impossible' },
    'صفحة HTML': { en: 'HTML page', fr: 'Page HTML' },
    'رسم SVG': { en: 'SVG drawing', fr: 'Dessin SVG' },
    'مستند': { en: 'Document', fr: 'Document' },
    'موقعي': { en: 'My location', fr: 'Ma position' },
    'ملف أو صورة': { en: 'File or image', fr: 'Fichier ou image' },
    'ملف أو صورة أو فيديو': { en: 'File, image or video', fr: 'Fichier, image ou vidéo' },
    'الميكروفون يحتاج اتصالاً آمناً (https أو localhost)': {
      en: 'The microphone needs a secure context (https or localhost)',
      fr: 'Le micro nécessite un contexte sécurisé (https ou localhost)',
    },
    'الميكروفون محجوب داخل الإطار — افتح الرابط في تبويب مستقل': {
      en: 'The microphone is blocked inside the frame — open the link in its own tab',
      fr: 'Le micro est bloqué dans le cadre — ouvrez le lien dans un onglet',
    },
    'تم رفض إذن الميكروفون — اسمح به من إعدادات المتصفح، أو أرفق ملفاً صوتياً بدلاً من التسجيل': {
      en: 'Microphone permission denied — allow it in the browser settings, or attach an audio file instead',
      fr: 'Permission micro refusée — autorisez-la dans le navigateur, ou joignez un fichier audio',
    },
    'لا يوجد ميكروفون متاح على هذا الجهاز': { en: 'No microphone available on this device', fr: 'Aucun micro disponible sur cet appareil' },
    'الميكروفون مشغول بتطبيق آخر': { en: 'The microphone is used by another app', fr: 'Le micro est utilisé par une autre application' },
    'الحد الأقصى 6 مرفقات للرسالة': { en: 'At most 6 attachments per message', fr: '6 pièces jointes maximum par message' },
    'حجم الملف كبير جداً (الحد 20 ميجابايت)': { en: 'File too large (limit 20 MB)', fr: 'Fichier trop volumineux (max 20 Mo)' },
    'جارٍ التسجيل… اضغط لإيقاف': { en: 'Recording… tap to stop', fr: 'Enregistrement… appuyez pour arrêter' },
    'المتصفح لا يدعم التسجيل الصوتي': { en: 'This browser cannot record audio', fr: 'Ce navigateur ne peut pas enregistrer l’audio' },
    'تعذّر الوصول إلى الميكروفون': { en: 'Microphone access denied', fr: 'Accès au micro refusé' },
    'المتصفح لا يدعم تحديد الموقع': { en: 'This browser cannot get your location', fr: 'Ce navigateur ne peut pas obtenir votre position' },
    'تعذّر تحديد الموقع — تحقق من الإذن': { en: 'Could not get your location — check permission', fr: 'Position introuvable — vérifiez l’autorisation' },
    'نسيت كلمة المرور؟': { en: 'Forgot your password?', fr: 'Mot de passe oublié ?' },
    'أرسلنا رمزاً من 6 أرقام إلى بريدك. أدخله لتأكيد الحساب.': {
      en: 'We sent a 6-digit code to your email. Enter it to confirm your account.',
      fr: 'Nous avons envoyé un code à 6 chiffres à votre e-mail. Saisissez-le pour confirmer votre compte.',
    },
    'رمز التحقق': { en: 'Verification code', fr: 'Code de vérification' },
    'تأكيد الحساب': { en: 'Confirm account', fr: 'Confirmer le compte' },
    'إعادة إرسال الرمز': { en: 'Resend the code', fr: 'Renvoyer le code' },
    'رجوع': { en: 'Back', fr: 'Retour' },
    'أدخل إيميلك وسنرسل رمزاً لإعادة تعيين كلمة المرور.': {
      en: 'Enter your email and we will send a password reset code.',
      fr: 'Saisissez votre e-mail et nous vous enverrons un code de réinitialisation.',
    },
    'إرسال الرمز': { en: 'Send the code', fr: 'Envoyer le code' },
    'أدخل الرمز المُرسل إلى بريدك ثم كلمة المرور الجديدة.': {
      en: 'Enter the code sent to your email, then your new password.',
      fr: 'Saisissez le code reçu par e-mail, puis votre nouveau mot de passe.',
    },
    'كلمة المرور الجديدة': { en: 'New password', fr: 'Nouveau mot de passe' },
    'تغيير كلمة المرور': { en: 'Change password', fr: 'Changer le mot de passe' },
    'أكّد إيميلك أولاً — أدخل الرمز المُرسل إلى بريدك.': {
      en: 'Confirm your email first — enter the code we sent you.',
      fr: 'Confirmez d’abord votre e-mail — saisissez le code reçu.',
    },
    'البريد غير مهيّأ — رمز التجربة:': { en: 'Email is not configured — test code:', fr: 'E-mail non configuré — code de test :' },
    'أدخل الرمز المكوّن من 6 أرقام': { en: 'Enter the 6-digit code', fr: 'Saisissez le code à 6 chiffres' },
    'أُرسل رمز جديد إلى بريدك.': { en: 'A new code was sent to your email.', fr: 'Un nouveau code a été envoyé à votre e-mail.' },
    'إن كان الإيميل مسجّلاً فسيصلك رمز لإعادة التعيين.': {
      en: 'If the email is registered you will receive a reset code.',
      fr: 'Si l’e-mail est enregistré, vous recevrez un code de réinitialisation.',
    },
    '{t} رمز': { en: '{t} tokens', fr: '{t} tokens' },
    '{p}% من الحصة': { en: '{p}% of quota', fr: '{p}% du quota' },
    '{h} ساعة': { en: '{h} h', fr: '{h} h' },
    '{t} رمز من أصل {q}': { en: '{t} tokens out of {q}', fr: '{t} tokens sur {q}' },
    'الاستخدام': { en: 'Usage', fr: 'Utilisation' },
    'رمز': { en: 'tokens', fr: 'tokens' },
    'ساعة': { en: 'h', fr: 'h' },
    'من الحصة': { en: 'of quota', fr: 'du quota' },
    'العربية': { en: 'Arabic', fr: 'Arabe' },
    'الإنجليزية': { en: 'English', fr: 'Anglais' },
    'الفرنسية': { en: 'French', fr: 'Français' },
    '(معطّل)': { en: '(disabled)', fr: '(désactivé)' },
    '+ إضافة يدوية': { en: '+ Add manually', fr: '+ Ajouter manuellement' },
    '0 محدد': { en: '0 selected', fr: '0 sélectionné' },
    '0 من 6': { en: '0 of 6', fr: '0 sur 6' },
    '@claude الفرق بين REST و GraphQL': { en: '@claude the difference between REST and GraphQL', fr: '@claude la différence entre REST et GraphQL' },
    '@claude …': { en: '@claude …', fr: '@claude …' },
    'OpenAI متوافق': { en: 'OpenAI compatible', fr: 'Compatible OpenAI' },
    '· معطّل': { en: '· disabled', fr: '· désactivé' },
    '· وصلت للحد الأقصى': { en: '· limit reached', fr: '· limite atteinte' },
    '؟': { en: '?', fr: '?' },
    'أدخل الإيميل وكلمة المرور': { en: 'Enter your email and password', fr: 'Saisissez votre e-mail et votre mot de passe' },
    'أدخل عنوان الـ API (Base URL) أولاً': { en: 'Enter the API base URL first', fr: 'Saisissez d’abord l’URL de base de l’API' },
    'أدخل مفتاح الـ API أولاً لجلب الموديلات': { en: 'Enter the API key first to fetch models', fr: 'Saisissez d’abord la clé API pour récupérer les modèles' },
    'أساسي ★': { en: 'Primary ★', fr: 'Principal ★' },
    'أضف مزوّداً أولاً': { en: 'Add a provider first', fr: 'Ajoutez d’abord un fournisseur' },
    'أضف مزوّدك الأول': { en: 'Add your first provider', fr: 'Ajoutez votre premier fournisseur' },
    'أضف معرّف الموديل كما يطلبه المزوّد، والاسم الظاهر، وأقصى عدد توكنات.': {
      en: 'Add the model id exactly as the provider expects, a display name, and the max tokens.',
      fr: 'Ajoutez l’identifiant du modèle tel qu’attendu, un nom affiché et le nombre max de tokens.',
    },
    'أضف موديلاً واحداً على الأقل (معرّف الموديل مطلوب)': { en: 'Add at least one model (model id required)', fr: 'Ajoutez au moins un modèle (identifiant requis)' },
    'أقصى عدد توكنات': { en: 'Max tokens', fr: 'Tokens max' },
    'أنت': { en: 'You', fr: 'Vous' },
    'أُضيف': { en: 'Added', fr: 'Ajouté' },
    'إتاحة الموقع': { en: 'Site availability', fr: 'Disponibilité du site' },
    'إجراءات': { en: 'Actions', fr: 'Actions' },
    'إدارة المزوّدين': { en: 'Manage providers', fr: 'Gérer les fournisseurs' },
    'إضافة': { en: 'Add', fr: 'Ajouter' },
    'إضافة المحدد': { en: 'Add selected', fr: 'Ajouter la sélection' },
    'إضافة مزوّد': { en: 'Add provider', fr: 'Ajouter un fournisseur' },
    'إعادة المحاولة': { en: 'Retry', fr: 'Réessayer' },
    'إغلاق الموقع': { en: 'Close the site', fr: 'Fermer le site' },
    'إلغاء': { en: 'Cancel', fr: 'Annuler' },
    'إلغاء التحديد': { en: 'Clear selection', fr: 'Tout désélectionner' },
    'إنشاء الحساب': { en: 'Create account', fr: 'Créer un compte' },
    'اتركه فارغاً للإبقاء على المفتاح الحالي': { en: 'Leave empty to keep the current key', fr: 'Laissez vide pour conserver la clé actuelle' },
    'اجعله المزوّد الأساسي': { en: 'Make it the primary provider', fr: 'En faire le fournisseur principal' },
    'اختبار': { en: 'Test', fr: 'Tester' },
    'اختر الوكيل': { en: 'Choose agent', fr: 'Choisir l’agent' },
    'اختر مزوّداً من الأعلى، أو فعّل «مجموعة» وخلّ الفريق كله يشارك في نفس المحادثة.': {
      en: 'Pick a provider above, or enable «Group» and let the whole team join the same chat.',
      fr: 'Choisissez un fournisseur ci-dessus, ou activez « Groupe » pour que toute l’équipe participe au même chat.',
    },
    'اختر وكيلاً': { en: 'Choose an agent', fr: 'Choisir un agent' },
    'اختر وكيلاً أولاً': { en: 'Choose an agent first', fr: 'Choisissez d’abord un agent' },
    'استُدعي بالاسم': { en: 'called by name', fr: 'appelé par nom' },
    'اسم الموديل': { en: 'Model name', fr: 'Nom du modèle' },
    'افتراضي': { en: 'Default', fr: 'Par défaut' },
    'افتراضي (بدون)': { en: 'Default (none)', fr: 'Par défaut (aucun)' },
    'اكتب إيميل ترحيب لعميل جديد': { en: 'Write a welcome email for a new client', fr: 'Rédiger un e-mail de bienvenue pour un nouveau client' },
    'اكتب إيميل صحيح': { en: 'Enter a valid email', fr: 'Saisissez un e-mail valide' },
    'اكتب اسم المزوّد': { en: 'Enter the provider name', fr: 'Saisissez le nom du fournisseur' },
    'الإدارة': { en: 'Admin', fr: 'Administration' },
    'الإعدادات': { en: 'Settings', fr: 'Paramètres' },
    'الإيميل': { en: 'Email', fr: 'E-mail' },
    'الإيميل أو كلمة المرور غير صحيحة': { en: 'Wrong email or password', fr: 'E-mail ou mot de passe incorrect' },
    'الإيميل غير صالح': { en: 'Invalid email', fr: 'E-mail invalide' },
    'الاتصال ناجح': { en: 'Connection succeeded', fr: 'Connexion réussie' },
    'الاسم': { en: 'Name', fr: 'Nom' },
    'الاسم الظاهر': { en: 'Display name', fr: 'Nom affiché' },
    'التسجيل مغلق حالياً': { en: 'Sign-up is closed', fr: 'Inscription fermée' },
    'التفضيلات': { en: 'Preferences', fr: 'Préférences' },
    'الجميع': { en: 'Everyone', fr: 'Tous' },
    'الجميع (كل الفريق)': { en: 'Everyone (whole team)', fr: 'Tous (toute l’équipe)' },
    'الحالة': { en: 'Status', fr: 'Statut' },
    'الحد الأقصى': { en: 'Maximum', fr: 'Maximum' },
    'الحد الأقصى 6 مزوّدين في هذه المرحلة': { en: 'Maximum of 6 providers at this stage', fr: 'Maximum de 6 fournisseurs pour cette étape' },
    'الحساب': { en: 'Account', fr: 'Compte' },
    'الحصة منتهية': { en: 'Quota exhausted', fr: 'Quota épuisé' },
    'الدور': { en: 'Role', fr: 'Rôle' },
    'السماح بإنشاء حسابات جديدة.': { en: 'Allow creating new accounts.', fr: 'Autoriser la création de comptes.' },
    'العمل كمجموعة': { en: 'Work as a group', fr: 'Travailler en groupe' },
    'العنصر غير موجود': { en: 'Item not found', fr: 'Élément introuvable' },
    'القائمة': { en: 'Menu', fr: 'Menu' },
    'المحادثة': { en: 'Chat', fr: 'Discussion' },
    'المزوّد': { en: 'Provider', fr: 'Fournisseur' },
    'المزوّد ما رجّع أي موديل': { en: 'The provider returned no models', fr: 'Le fournisseur n’a renvoyé aucun modèle' },
    'المزوّدون': { en: 'Providers', fr: 'Fournisseurs' },
    'المستخدمون': { en: 'Users', fr: 'Utilisateurs' },
    'المفتاح غير صالح': { en: 'Invalid key', fr: 'Clé invalide' },
    'المفتاح يُخزَّن مشفّراً ولا يظهر بعد الحفظ.': { en: 'The key is stored encrypted and never shown after saving.', fr: 'La clé est chiffrée et n’est plus affichée après enregistrement.' },
    'المفتاح يُخزَّن مشفّراً ولا يظهر في الواجهة.': { en: 'The key is stored encrypted and never shown in the interface.', fr: 'La clé est chiffrée et n’apparaît jamais dans l’interface.' },
    'الموديل': { en: 'Model', fr: 'Modèle' },
    'الموديل غير متاح': { en: 'Model unavailable', fr: 'Modèle indisponible' },
    'الموديلات': { en: 'Models', fr: 'Modèles' },
    'الموديلات المتاحة': { en: 'Available models', fr: 'Modèles disponibles' },
    'الموديلات المتاحة (': { en: 'Available models (', fr: 'Modèles disponibles (' },
    'الموقع مغلق مؤقتاً': { en: 'Site temporarily closed', fr: 'Site temporairement fermé' },
    'انتهت الجلسة، سجّل الدخول من جديد': { en: 'Session expired, please sign in again', fr: 'Session expirée, reconnectez-vous' },
    'بدون موديلات': { en: 'No models', fr: 'Aucun modèle' },
    'بيانات المزوّد غير مكتملة أو غير صالحة': { en: 'Provider data is incomplete or invalid', fr: 'Données du fournisseur incomplètes ou invalides' },
    'تأكيد': { en: 'Confirm', fr: 'Confirmer' },
    'تجاوز الحد': { en: 'Rate limited', fr: 'Limite dépassée' },
    'تحديث': { en: 'Refresh', fr: 'Actualiser' },
    'تحديد الكل': { en: 'Select all', fr: 'Tout sélectionner' },
    'تحكّم في إتاحة الموقع والتسجيل، وأدر المستخدمين.': { en: 'Control site availability and sign-up, and manage users.', fr: 'Contrôlez l’accès au site et l’inscription, gérez les utilisateurs.' },
    'تحويل تلقائي': { en: 'auto failover', fr: 'bascule auto' },
    'تسجيل الخروج': { en: 'Sign out', fr: 'Déconnexion' },
    'تسجيل الدخول': { en: 'Sign in', fr: 'Connexion' },
    'تعديل': { en: 'Edit', fr: 'Modifier' },
    'تعديل المزوّد': { en: 'Edit provider', fr: 'Modifier le fournisseur' },
    'تعذّر الاتصال بالخادم': { en: 'Could not reach the server', fr: 'Serveur injoignable' },
    'تعذّر التحقق من الطلب — أعد المحاولة': { en: 'Could not verify the request — try again', fr: 'Impossible de vérifier la requête — réessayez' },
    'تعذّر الوصول': { en: 'Access denied', fr: 'Accès refusé' },
    'تعذّر جلب قائمة الموديلات من المزوّد': { en: 'Could not fetch the model list from the provider', fr: 'Impossible de récupérer la liste des modèles' },
    'تعطيل': { en: 'Disable', fr: 'Désactiver' },
    'تعيين كأساسي': { en: 'Set as primary', fr: 'Définir comme principal' },
    'تفعيل': { en: 'Enable', fr: 'Activer' },
    'تقدر تفعّل أي مزوّد أو تعدّله من الإعدادات.': { en: 'You can enable or edit any provider from Settings.', fr: 'Vous pouvez activer ou modifier un fournisseur depuis les paramètres.' },
    'تلقائي': { en: 'Automatic', fr: 'Automatique' },
    'تلقائي (حسب المزوّد)': { en: 'Automatic (by provider)', fr: 'Automatique (par fournisseur)' },
    'تم الحفظ': { en: 'Saved', fr: 'Enregistré' },
    'تم تحديث المزوّد': { en: 'Provider updated', fr: 'Fournisseur mis à jour' },
    'تم تسجيل الخروج': { en: 'Signed out', fr: 'Déconnecté' },
    'تم تعطيل الحساب': { en: 'Account disabled', fr: 'Compte désactivé' },
    'تم تفعيل الحساب': { en: 'Account enabled', fr: 'Compte activé' },
    'تم جلب': { en: 'Fetched', fr: 'Récupéré' },
    'تم حذف المزوّد': { en: 'Provider deleted', fr: 'Fournisseur supprimé' },
    'تم حذف المستخدم': { en: 'User deleted', fr: 'Utilisateur supprimé' },
    'تمت إضافة المزوّد': { en: 'Provider added', fr: 'Fournisseur ajouté' },
    'جارٍ الإنشاء…': { en: 'Creating…', fr: 'Création…' },
    'جارٍ الاختبار…': { en: 'Testing…', fr: 'Test en cours…' },
    'جارٍ التحديث…': { en: 'Refreshing…', fr: 'Actualisation…' },
    'جارٍ التحميل…': { en: 'Loading…', fr: 'Chargement…' },
    'جارٍ الجلب…': { en: 'Fetching…', fr: 'Récupération…' },
    'جارٍ الحفظ…': { en: 'Saving…', fr: 'Enregistrement…' },
    'جارٍ الخروج…': { en: 'Signing out…', fr: 'Déconnexion…' },
    'جارٍ الدخول…': { en: 'Signing in…', fr: 'Connexion…' },
    'جلب كل الموديلات': { en: 'Fetch all models', fr: 'Récupérer tous les modèles' },
    'جلسة': { en: 'Session', fr: 'Session' },
    'جلسة جديدة': { en: 'New session', fr: 'Nouvelle session' },
    'حدث خطأ غير متوقع': { en: 'Unexpected error', fr: 'Erreur inattendue' },
    'حدث خطأ غير متوقع، حاول مرة أخرى': { en: 'Unexpected error, please try again', fr: 'Erreur inattendue, réessayez' },
    'حذف': { en: 'Delete', fr: 'Supprimer' },
    'حذف المزوّد': { en: 'Delete provider', fr: 'Supprimer le fournisseur' },
    'حذف المستخدم': { en: 'Delete user', fr: 'Supprimer l’utilisateur' },
    'حذف الموديل': { en: 'Delete model', fr: 'Supprimer le modèle' },
    'حساب جديد': { en: 'New account', fr: 'Nouveau compte' },
    'حفظ المزوّد': { en: 'Save provider', fr: 'Enregistrer le fournisseur' },
    'خروج': { en: 'Sign out', fr: 'Quitter' },
    'خطأ غير معروف': { en: 'Unknown error', fr: 'Erreur inconnue' },
    'خطأ من الخادم': { en: 'Server error', fr: 'Erreur du serveur' },
    'دخول': { en: 'Sign in', fr: 'Se connecter' },
    'رد فارغ': { en: 'Empty reply', fr: 'Réponse vide' },
    'رسالة': { en: 'Message', fr: 'Message' },
    'سيتم حذف «': { en: 'Delete “', fr: 'Supprimer « ' },
    'سيتم حذف حساب «': { en: 'Delete account “', fr: 'Supprimer le compte « ' },
    'صار «': { en: '“', fr: '« ' },
    'طلب غير صالح': { en: 'Invalid request', fr: 'Requête invalide' },
    'عند التعديل، اتركه فارغاً للإبقاء على المفتاح الحالي.': { en: 'When editing, leave it empty to keep the current key.', fr: 'Lors de la modification, laissez vide pour conserver la clé actuelle.' },
    'عنوان الـ API (Base URL)': { en: 'API base URL', fr: 'URL de base de l’API' },
    'عنوان الـ API لازم يبدأ بـ http:// أو https://': { en: 'The API URL must start with http:// or https://', fr: 'L’URL de l’API doit commencer par http:// ou https://' },
    'غير مصرّح لك بهذا الإجراء': { en: 'You are not allowed to do this', fr: 'Action non autorisée' },
    'فتح التسجيل': { en: 'Open sign-up', fr: 'Ouvrir l’inscription' },
    'فشل الاختبار:': { en: 'Test failed:', fr: 'Échec du test :' },
    'فشلت كل المزوّدات — جرّب مزوّداً آخر أو تحقق من مفاتيحك': { en: 'All providers failed — try another provider or check your keys', fr: 'Tous les fournisseurs ont échoué — essayez-en un autre ou vérifiez vos clés' },
    'فعّل مزوّداً واحداً على الأقل، أو أضف مزوّداً جديداً، لتبدأ المحادثة.': { en: 'Enable at least one provider, or add a new one, to start chatting.', fr: 'Activez au moins un fournisseur, ou ajoutez-en un, pour commencer.' },
    'كل الفريق': { en: 'Whole team', fr: 'Toute l’équipe' },
    'كل الفريق في محادثة': { en: 'The whole team in one chat', fr: 'Toute l’équipe dans un chat' },
    'كل المزوّدين معطّلين': { en: 'All providers are disabled', fr: 'Tous les fournisseurs sont désactivés' },
    'كل الوكلاء · مجموعة': { en: 'All agents · group', fr: 'Tous les agents · groupe' },
    'كل رسالة تروح لكل المزوّدين المفعّلين، ويجيبون مع بعض.': { en: 'Every message goes to all enabled providers and they answer together.', fr: 'Chaque message part vers tous les fournisseurs activés et ils répondent ensemble.' },
    'كلمة المرور': { en: 'Password', fr: 'Mot de passe' },
    'كلمة المرور 8 أحرف على الأقل': { en: 'Password must be at least 8 characters', fr: 'Le mot de passe doit compter au moins 8 caractères' },
    'لا يمكنك حذف حسابك': { en: 'You cannot delete your account', fr: 'Vous ne pouvez pas supprimer votre compte' },
    'لا يوجد مستخدمون بعد.': { en: 'No users yet.', fr: 'Aucun utilisateur pour l’instant.' },
    'لا يوجد موديل مطابق.': { en: 'No matching model.', fr: 'Aucun modèle correspondant.' },
    'لا يوجد وكيل مطابق — أضف مزوّداً من القائمة أعلى اليمين.': { en: 'No matching agent — add a provider from the menu at the top right.', fr: 'Aucun agent correspondant — ajoutez un fournisseur via le menu en haut à droite.' },
    'لم تختر أي موديل': { en: 'You did not select any model', fr: 'Aucun modèle sélectionné' },
    'لوحة الإدارة': { en: 'Admin panel', fr: 'Panneau d’administration' },
    'ما أضفت مزوّداً بعد — أضف أول مزوّد لتظهر هنا.': { en: 'No providers yet — add your first one to see it here.', fr: 'Aucun fournisseur — ajoutez le premier pour le voir ici.' },
    'ما أضفت موديلات بعد — أضف موديلاً واحداً على الأقل.': { en: 'No models yet — add at least one.', fr: 'Aucun modèle — ajoutez-en au moins un.' },
    'ما تقدر تحذف حسابك من هنا': { en: 'You cannot delete your account here', fr: 'Vous ne pouvez pas supprimer votre compte ici' },
    'ما تقدر تعدّل حسابك من هنا': { en: 'You cannot edit your account here', fr: 'Vous ne pouvez pas modifier votre compte ici' },
    'ما عندك مزوّد مفعّل — أضف مزوّداً أولاً': { en: 'No enabled provider — add one first', fr: 'Aucun fournisseur actif — ajoutez-en un' },
    'ما عندك مزوّدين بعد. أضف أول مزوّد وابدأ المحادثة.': { en: 'No providers yet. Add your first one and start chatting.', fr: 'Aucun fournisseur. Ajoutez le premier et commencez à discuter.' },
    'ما فيه مزوّد بعد': { en: 'No provider yet', fr: 'Aucun fournisseur' },
    'متاح': { en: 'available', fr: 'disponible' },
    'متوسط': { en: 'Medium', fr: 'Moyen' },
    'متوسط — medium': { en: 'Medium', fr: 'Moyen' },
    'محادثة': { en: 'Chat', fr: 'Discussion' },
    'محاولات كثيرة، انتظر قليلاً': { en: 'Too many attempts, wait a moment', fr: 'Trop de tentatives, patientez un peu' },
    'محاولات:': { en: 'Attempts:', fr: 'Tentatives :' },
    'محدد من': { en: 'selected of', fr: 'sélectionné sur' },
    'مدير': { en: 'Admin', fr: 'Administrateur' },
    'مرتفع': { en: 'High', fr: 'Élevé' },
    'مرتفع — high': { en: 'High', fr: 'Élevé' },
    'مزوّد': { en: 'Provider', fr: 'Fournisseur' },
    'مزوّدين في هذه المرحلة': { en: 'providers at this stage', fr: 'fournisseurs pour cette étape' },
    'مساحة واحدة تجمع كل مزوّدات الذكاء الاصطناعي التي تستخدمها.': { en: 'One workspace for every AI provider you use.', fr: 'Un espace unique pour tous vos fournisseurs d’IA.' },
    'مستخدم': { en: 'User', fr: 'Utilisateur' },
    'مستوى التفكير': { en: 'Thinking level', fr: 'Niveau de réflexion' },
    'مستوى التفكير:': { en: 'Thinking level:', fr: 'Niveau de réflexion :' },
    'مضاف': { en: 'added', fr: 'ajouté' },
    'معرّف الموديل': { en: 'Model id', fr: 'Identifiant du modèle' },
    'معطّل': { en: 'Disabled', fr: 'Désactivé' },
    'مفتاح الـ API': { en: 'API key', fr: 'Clé API' },
    'مفتاح الـ API مطلوب': { en: 'API key required', fr: 'Clé API requise' },
    'مفعّل': { en: 'Enabled', fr: 'Activé' },
    'من': { en: 'of', fr: 'sur' },
    'منخفض': { en: 'Low', fr: 'Faible' },
    'منخفض — low': { en: 'Low', fr: 'Faible' },
    'موديل': { en: 'model', fr: 'modèle' },
    'موديل واحد': { en: '1 model', fr: '1 modèle' },
    'موديل — احفظ المزوّد': { en: 'models — save the provider', fr: 'modèles — enregistrez le fournisseur' },
    'موديل — اختر ما تريد': { en: 'models — pick what you need', fr: 'modèles — choisissez' },
    'موديلات': { en: 'models', fr: 'modèles' },
    'موديلان': { en: '2 models', fr: '2 modèles' },
    'نشط': { en: 'Active', fr: 'Actif' },
    'نوع الـ API': { en: 'API type', fr: 'Type d’API' },
    'نُجري بعض التحديثات ونعود قريباً. شكراً لتفهّمك.': { en: 'We are making some updates and will be back soon. Thanks for your patience.', fr: 'Nous effectuons des mises à jour, retour très bientôt. Merci de votre patience.' },
    'هذا الإيميل مسجّل مسبقاً': { en: 'This email is already registered', fr: 'Cet e-mail est déjà enregistré' },
    'هذا التطبيق يحتاج JavaScript. فعّله في المتصفح ثم أعد تحميل الصفحة.': { en: 'This app needs JavaScript. Enable it and reload the page.', fr: 'Cette application nécessite JavaScript. Activez-le puis rechargez la page.' },
    'هذا الحساب معطّل': { en: 'This account is disabled', fr: 'Ce compte est désactivé' },
    'هذا المزوّد معطّل — فعّله من الإعدادات': { en: 'This provider is disabled — enable it in Settings', fr: 'Ce fournisseur est désactivé — activez-le dans les paramètres' },
    'هنا تجتمع كل مزوّداتك في محادثة واحدة — OpenAI، Anthropic، Gemini أو أي API متوافق. أضف مزوّدك الأول وابدأ.': {
      en: 'All your providers meet in one chat — OpenAI, Anthropic, Gemini or any compatible API. Add your first provider and start.',
      fr: 'Tous vos fournisseurs réunis dans un seul chat — OpenAI, Anthropic, Gemini ou toute API compatible. Ajoutez votre premier fournisseur et commencez.',
    },
    'وش تحب نبدأ فيه؟': { en: 'What shall we start with?', fr: 'Par quoi commencer ?' },
    'وضع المجموعة': { en: 'Group mode', fr: 'Mode groupe' },
    'وضع المجموعة متوقف': { en: 'Group mode disabled', fr: 'Mode groupe désactivé' },
    'وضع المجموعة مفعّل': { en: 'Group mode enabled', fr: 'Mode groupe activé' },
    'وضع المجموعة مفعّل — كل المزوّدين يشاركون': { en: 'Group mode on — all providers take part', fr: 'Mode groupe activé — tous les fournisseurs participent' },
    'يرسل لكل المزوّدين': { en: 'Sends to every provider', fr: 'Envoie à tous les fournisseurs' },
    'يمنع الجميع من استخدام الموقع عدا حسابك.': { en: 'Blocks everyone except your account.', fr: 'Bloque tout le monde sauf votre compte.' },
    'يوجد مزوّد آخر بنفس الاسم': { en: 'Another provider already has this name', fr: 'Un autre fournisseur porte déjà ce nom' },
    'اذكر اسم المزوّد في بداية الرسالة ليُجيب هو تحديداً — مثل:': {
      en: 'Mention a provider at the start of the message so it answers — e.g.',
      fr: 'Mentionnez un fournisseur au début du message pour qu’il réponde — ex.',
    },
    '٥ أفكار لمشروع صغير': { en: '5 ideas for a small project', fr: '5 idées pour un petit projet' },

    // --- templates (rendered with variables, see TurbooI18n.t(text, vars)) ---
    'سيتم حذف «{name}» نهائياً مع موديلاته. ما يمكن التراجع عن هذا الإجراء.': {
      en: 'Delete “{name}” permanently together with its models. This cannot be undone.',
      fr: 'Supprimer « {name} » définitivement avec ses modèles. Action irréversible.',
    },
    'سيتم حذف حساب «{email}» وكل مزوّداته وجلساته نهائياً.': {
      en: 'Delete the account “{email}” with all its providers and sessions permanently.',
      fr: 'Supprimer le compte « {email} » ainsi que tous ses fournisseurs et sessions.',
    },
    'صار «{name}» هو الأساسي': { en: '“{name}” is now the primary provider.', fr: '« {name} » est désormais le fournisseur principal.' },
    'تم جلب {n} موديل — اختر ما تريد': { en: 'Fetched {n} models — pick what you need.', fr: '{n} modèles récupérés — choisissez.' },
    'الموديلات المتاحة ({n})': { en: 'Available models ({n})', fr: 'Modèles disponibles ({n})' },
    '{sel} محدد من {n} متاح': { en: '{sel} selected of {n} available', fr: '{sel} sélectionné(s) sur {n}' },
    '{n} من {max}': { en: '{n} of {max}', fr: '{n} sur {max}' },
    'محاولات: {n}': { en: 'Attempts: {n}', fr: 'Tentatives : {n}' },
    '{n} موديلات': { en: '{n} models', fr: '{n} modèles' },
    'الحد الأقصى {n} مزوّدين في هذه المرحلة': { en: 'Maximum of {n} providers at this stage', fr: 'Maximum de {n} fournisseurs pour cette étape' },
  };

  const PLACEHOLDERS = {
    'اكتب رسالتك هنا…': { en: 'Type your message…', fr: 'Écrivez votre message…' },
    'ابحث باسم المزوّد أو الموديل…': { en: 'Search provider or model…', fr: 'Rechercher un fournisseur ou un modèle…' },
    'ابحث في الموديلات…': { en: 'Search models…', fr: 'Rechercher des modèles…' },
    'مثال: Claude الأساسي': { en: 'e.g. My Claude', fr: 'ex. Mon Claude' },
    'الاسم الظاهر': { en: 'Display name', fr: 'Nom affiché' },
    'الاسم الظاهر2': { en: 'Display name', fr: 'Nom affiché' },
  };

  const RTL = { ar: true };
  const LS_KEY = 'turboo.lang';
  const ARABIC = /[\u0600-\u06FF]/;
  const SKIP = 'script, style, textarea, [data-no-i18n]';

  let lang = 'ar';
  const originals = new WeakMap(); // text node -> original arabic text
  const phOriginals = new WeakMap(); // element -> original placeholder

  function translate(text, code) {
    if (!text) return text;
    const entry = DICT[text] || PLACEHOLDERS[text];
    if (!entry) return text;
    return (code === 'ar' ? null : entry[code]) || text;
  }

  // Longest first, so 'موديلات' never wins over 'موديل واحد' etc.
  const PARTIAL_KEYS = null; // filled lazily below

  function partialTranslate(text, code) {
    if (code === 'ar') return text;
    const keys = PARTIAL_KEYS || (function () {
      const list = Object.keys(DICT).sort((a, b) => b.length - a.length);
      return list;
    })();
    let out = text;
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (out.indexOf(key) === -1) continue;
      const value = DICT[key][code];
      if (value) out = out.split(key).join(value);
    }
    return out;
  }

  function translateTextNodes(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || parent.closest(SKIP)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let node = walker.nextNode();
    while (node) {
      let original = originals.get(node);
      if (original === undefined) {
        if (!ARABIC.test(node.nodeValue)) { node = walker.nextNode(); continue; }
        original = node.nodeValue;
        originals.set(node, original);
      }
      const key = original.trim();
      let desired = original;
      if (lang !== 'ar') {
        const exact = DICT[key] && DICT[key][lang];
        desired = exact ? original.replace(key, exact) : partialTranslate(original, lang);
      }
      if (node.nodeValue !== desired) node.nodeValue = desired;
      node = walker.nextNode();
    }
  }

  function translatePlaceholders(root) {
    root.querySelectorAll('[placeholder]').forEach((el) => {
      let original = phOriginals.get(el);
      if (original === undefined) {
        original = el.getAttribute('placeholder');
        if (!original || !ARABIC.test(original)) return;
        phOriginals.set(el, original);
      }
      const translated = lang === 'ar' ? null : translate(original, lang);
      const desired = translated || original;
      if (el.getAttribute('placeholder') !== desired) el.setAttribute('placeholder', desired);
    });
  }

  function apply(root) {
    const scope = root || document.body;
    document.documentElement.setAttribute('lang', lang);
    document.documentElement.setAttribute('dir', RTL[lang] ? 'rtl' : 'ltr');

    document.querySelectorAll('[data-i18n]').forEach((node) => {
      const key = node.getAttribute('data-i18n');
      const value = lang === 'ar' ? key : translate(key, lang);
      if (node.textContent !== value) node.textContent = value;
    });

    document.querySelectorAll('[data-i18n-ph]').forEach((node) => {
      const key = node.getAttribute('data-i18n-ph');
      node.setAttribute('placeholder', lang === 'ar' ? key : translate(key, lang));
    });

    translateTextNodes(scope);
    translatePlaceholders(scope);

    document.dispatchEvent(new CustomEvent('turboo:lang', { detail: { lang: lang } }));
  }

  function set(code) {
    lang = ['ar', 'en', 'fr'].includes(code) ? code : 'ar';
    try { localStorage.setItem(LS_KEY, lang); } catch (e) { /* storage may be blocked */ }
    apply(document.body);
  }

  function read() {
    try { return localStorage.getItem(LS_KEY) || 'ar'; } catch (e) { return 'ar'; }
  }

  window.TurbooI18n = {
    get lang() { return lang; },
    set: set,
    apply: apply,
    read: read,
    t: function (text, vars) {
      const out = lang === 'ar' ? text : translate(text, lang);
      if (!vars) return out;
      return out.replace(/\{(\w+)\}/g, (m, key) => (vars[key] === undefined ? m : String(vars[key])));
    },
  };

  lang = read();

  // Translate whatever the app renders later (toasts, messages, lists…).
  function watch() {
    let scheduled = false;
    const observer = new MutationObserver(() => {
      if (scheduled || lang === 'ar') return;
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        translateTextNodes(document.body);
        translatePlaceholders(document.body);
      }, 20);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { apply(document.body); watch(); });
  } else {
    apply(document.body);
    watch();
  }
})();
