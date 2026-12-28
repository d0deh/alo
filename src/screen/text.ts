import type {Language, Trouble} from '../conversation/conversation.ts';
import type {Service, Settings, SoundProblem} from '../app/contract.ts';

export type Stop = Trouble | 'interrupted' | 'away';
/** What happened, and the one next step for each reader. The button is on the near side. */
type Message = {what: string; near: string; far: string};

export type Text = {
  dir: 'rtl' | 'ltr';
  name: string;
  /** The name of this language, for someone who reads it. */
  own: string;
  notice: Record<Service, string>; privacy: string; start: string; starting: string;
  silent: string;
  /** Around someone's own words, so they aren't taken for a translation. */
  quotes: [string, string];
  talk: string; coming: string; translation: string; original: string; backup: string;
  end: string; turn: string; report: string;
  settings: {title: string; done: string; rules: string; colour: string; colours: Record<Settings['colour'], string>; light: string; lights: Record<Settings['light'], string>;
    voice: string; voices: Record<Settings['voice'], string>; pace: string; paces: Record<Settings['pace'], string>};
  passcode: string; enter: string; wrong: string;
  /** Followed by the time left, as 0:45. */
  wait: string;
  again: string; carryOn: string; hear: string;
  /** The microphone is still on, though the translation has stopped. */
  listening: string;
  stopped: Record<Stop, Message>;
  problem: Record<SoundProblem, Message>;
};

/** Arabic speaks to both people at once (plural), in simple standard Arabic. Everyday Saudi is for what ALO says aloud. */
const ar: Text = {
  dir: 'rtl',
  name: 'ألو',
  own: 'العربية',
  notice: {
    cloudflare: 'يترجم ألو كلامكم وينطقه. يُرسل صوتكم إلى Cloudflare للترجمة. للبالغين فقط. تجنّبوا ذكر أي شيء خاص.',
    google: 'يترجم ألو كلامكم وينطقه. قد تستخدم Google ما تقولونه، وقد يقرؤه أو يسمعه موظفون فيها. للبالغين فقط. تجنّبوا ذكر أي شيء خاص. غير متاح في المنطقة الاقتصادية الأوروبية وسويسرا وبريطانيا.',
  },
  privacy: 'الخصوصية',
  silent: 'بدون صوت', quotes: ['«', '»'],
  start: 'ابدؤوا الترجمة', starting: 'لحظة…',
  talk: 'تفضّلوا بالكلام', coming: 'تجري الترجمة', translation: 'الترجمة', original: 'الكلام الأصلي', backup: 'ترجمة أقل دقة',
  end: 'إنهاء', turn: 'اقلبوا الجهة الأخرى', report: 'الإبلاغ عن مشكلة',
  settings: {title: 'الإعدادات', done: 'تم', rules: 'الخصوصية والشروط',
    colour: 'اللون', colours: {blue: 'أزرق', red: 'أحمر', yellow: 'أصفر', green: 'أخضر'},
    light: 'المظهر', lights: {auto: 'تلقائي', light: 'فاتح', dark: 'داكن'},
    voice: 'صوت الترجمة', voices: {woman: 'امرأة', man: 'رجل'},
    pace: 'الانتظار بعد توقّف المتحدث', paces: {quick: 'قصير', normal: 'عادي', patient: 'طويل'}},
  passcode: 'رمز الدخول', enter: 'دخول', wrong: 'الرمز غير صحيح. حاولوا مرة أخرى.', wait: 'محاولات كثيرة. حاولوا بعد',
  again: 'حاولوا مرة أخرى', carryOn: 'متابعة', hear: 'استمعوا مرة أخرى', listening: 'الميكروفون ما زال يعمل.',
  stopped: {
    limit: {what: 'وصلنا إلى الحد المجاني مؤقتًا', near: 'حاولوا بعد قليل من فضلكم.', far: 'حاولوا بعد قليل من فضلكم.'},
    offline: {what: 'انقطع الإنترنت', near: 'تحقّقوا من الاتصال، ثم حاولوا مرة أخرى.', far: 'لحظة من فضلكم.'},
    unheard: {what: 'لم نسمعكم جيدًا', near: 'أعيدوا كلامكم من فضلكم.', far: 'أعيدوا كلامكم من فضلكم.'},
    failed: {what: 'توقّفت الترجمة', near: 'حاولوا مرة أخرى من فضلكم.', far: 'لحظة من فضلكم.'},
    away: {what: 'ألو غير متاح في هذا البلد', near: 'إذا كنتم تستخدمون VPN فأوقفوه، وإذا كنتم على التجوال فاستخدموا شبكة Wi-Fi.', far: 'لحظة من فضلكم.'},
    interrupted: {what: 'توقّف الميكروفون', near: 'اضغطوا «متابعة».', far: 'لحظة من فضلكم.'},
  },
  problem: {
    refused: {what: 'الميكروفون محظور', near: 'اسمحوا به من إعدادات المتصفح، ثم حاولوا مرة أخرى.', far: 'لحظة من فضلكم.'},
    'no-microphone': {what: 'لم يعمل الميكروفون', near: 'أغلقوا أي تطبيق يستخدمه، ثم حاولوا مرة أخرى.', far: 'لحظة من فضلكم.'},
    unsupported: {what: 'ألو لا يعمل على هذا المتصفح', near: 'افتحوا الصفحة بأحدث إصدار من Safari أو Chrome.', far: 'افتحوا الصفحة بأحدث إصدار من Safari أو Chrome.'},
  },
};

const en: Text = {
  dir: 'ltr',
  name: 'ALO',
  own: 'English',
  notice: {
    cloudflare: 'ALO translates your speech aloud. Your voice is sent to Cloudflare to be translated. Adults only. Leave out anything private.',
    google: 'ALO translates your speech aloud. Google may use what you say, and people there may read or hear it. Adults only. Leave out anything private. Not available in the EEA, Switzerland or the UK.',
  },
  privacy: 'Privacy',
  silent: 'No sound', quotes: ['“', '”'],
  start: 'Start translating', starting: 'One moment…',
  talk: 'Go ahead, talk', coming: 'Translating', translation: 'Translation', original: 'What was said', backup: 'Less accurate translation',
  end: 'End', turn: 'Turn the other side around', report: 'Report a problem',
  settings: {title: 'Settings', done: 'Done', rules: 'Privacy and terms',
    colour: 'Color', colours: {blue: 'Blue', red: 'Red', yellow: 'Yellow', green: 'Green'},
    light: 'Appearance', lights: {auto: 'Automatic', light: 'Light', dark: 'Dark'},
    voice: 'Voice', voices: {woman: 'Woman', man: 'Man'},
    pace: 'Wait after someone stops talking', paces: {quick: 'Short', normal: 'Normal', patient: 'Long'}},
  passcode: 'Passcode', enter: 'Enter', wrong: 'Wrong passcode. Please try again.', wait: 'Too many tries. Try again in',
  again: 'Try again', carryOn: 'Continue', hear: 'Hear it again', listening: 'The microphone is still on.',
  stopped: {
    limit: {what: 'Free limit reached for now', near: 'Please try again in a while.', far: 'Please try again in a while.'},
    offline: {what: 'No internet', near: 'Check the connection, then try again.', far: 'One moment, please.'},
    unheard: {what: 'We didn’t catch that', near: 'Please say it again.', far: 'Please say it again.'},
    failed: {what: 'Translation stopped', near: 'Please try again.', far: 'One moment, please.'},
    away: {what: 'ALO isn’t available in this country', near: 'If you use a VPN, turn it off. If you are roaming, use Wi-Fi.', far: 'One moment, please.'},
    interrupted: {what: 'The microphone stopped', near: 'Tap “Continue”.', far: 'One moment, please.'},
  },
  problem: {
    refused: {what: 'The microphone is blocked', near: 'Allow it in the browser settings, then try again.', far: 'One moment, please.'},
    'no-microphone': {what: 'The microphone didn’t start', near: 'Close any app that is using it, then try again.', far: 'One moment, please.'},
    unsupported: {what: 'ALO doesn’t work in this browser', near: 'Open this page in the latest Safari or Chrome.', far: 'Open this page in the latest Safari or Chrome.'},
  },
};

const TEXTS: Partial<Record<Language, Text>> = {ar, en};

/** ALO only offers languages it has been tested in, so an unknown one is a mistake in the app. */
export function textIn(language: Language): Text {
  const text = TEXTS[language];
  if (!text) throw new Error(`No screen text in “${language}”`);
  return text;
}

export function clock(seconds: number): string {
  const left = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}
