import type { AccentTheme, GullakFinish } from "./preferences.ts";
import type { LanguageCode } from "./types.ts";

export interface Phase10Copy {
  // Navigation & TopBar
  navOverview: string;
  navInsights: string;
  navActivity: string;
  personalizeLabel: string;
  hideAmounts: string;
  showAmounts: string;

  // Hero & 3D Gullak
  greetingWithName: (name: string) => string;
  gullakBudgetCaption: string;
  gullakDragHint: string;
  customizeGullak: string;
  scanSampleReceiptShortcut: string;
  askQuestionTrigger: string;

  // Personalization Panel
  personalizeTitle: string;
  personalizeSubtitle: string;
  gullakFinishLabel: string;
  gullakFinishes: Record<GullakFinish, string>;
  accentThemeLabel: string;
  accentThemes: Record<AccentTheme, string>;
  appearanceLabel: string;
  appearanceModes: { light: string; dark: string; system: string };
  displayNameLabel: string;
  displayNamePlaceholder: string;
  privacyModeLabel: string;
  privacyModeHint: string;
  reducedAnimationLabel: string;
  reducedAnimationHint: string;
  resetAppearance: string;

  // Affordability Simulator
  priceSliderLabel: string;
  livePreviewTag: string;
  beforePurchaseLabel: string;
  afterShortLabel: string;

  // Physical Paper Receipt Empty State
  sampleReceiptPreviewLabel: string;
  receiptMoreItems: (count: number) => string;

  // Privacy Mode Generic Confirmations & Shield
  privacyHiddenNote: string;
  privacyRevealOnce: string;
  privacyHideAgain: string;
  privacyExpenseSaved: string;
  privacyExpenseUpdated: string;
  privacyBudgetUpdated: string;

  // Activity Ledger Search, Filter & Date Grouping
  searchLedgerPlaceholder: string;
  allCategoriesFilter: string;
  noMatchingExpenses: string;
  clearFilters: string;
  earlierGroup: string;
}

export const PHASE10_COPY: Record<LanguageCode, Phase10Copy> = {
  "en-IN": {
    navOverview: "Overview",
    navInsights: "Insights",
    navActivity: "Activity",
    personalizeLabel: "Personalize",
    hideAmounts: "Hide amounts",
    showAmounts: "Show amounts",

    greetingWithName: (name) => `Namaste, ${name}`,
    gullakBudgetCaption: "Monthly budget left",
    gullakDragHint: "Drag to turn",
    customizeGullak: "Finish",
    scanSampleReceiptShortcut: "Sample receipt",
    askQuestionTrigger: "Ask a question",

    personalizeTitle: "Personalize HisabVoice",
    personalizeSubtitle: "Appearance preferences stay on this device only.",
    gullakFinishLabel: "Gullak finish",
    gullakFinishes: {
      terracotta: "Original Terracotta",
      midnight: "Midnight Ceramic",
      ivory: "Ivory Stoneware",
      forest: "Forest Glaze",
      brass: "Brushed Brass",
    },
    accentThemeLabel: "Accent color",
    accentThemes: {
      sage: "Forest Sage",
      terracotta: "Terracotta",
      amber: "Amber",
      ocean: "Ocean Blue",
      plum: "Plum",
    },
    appearanceLabel: "Appearance",
    appearanceModes: {
      light: "Light",
      dark: "Dark",
      system: "System",
    },
    displayNameLabel: "Your name",
    displayNamePlaceholder: "Optional, e.g. Aarav",
    privacyModeLabel: "Privacy mode",
    privacyModeHint: "Mask rupee figures on screen",
    reducedAnimationLabel: "Reduce motion",
    reducedAnimationHint: "Calm transitions and still Gullak",
    resetAppearance: "Reset appearance",

    priceSliderLabel: "Adjust purchase price",
    livePreviewTag: "Live preview",
    beforePurchaseLabel: "Now",
    afterShortLabel: "After",

    sampleReceiptPreviewLabel: "Sample invoice",
    receiptMoreItems: (count) => `+${count} more items`,

    privacyHiddenNote: "Details hidden while Privacy mode is on.",
    privacyRevealOnce: "Reveal",
    privacyHideAgain: "Hide",
    privacyExpenseSaved: "Expense recorded",
    privacyExpenseUpdated: "Expense updated",
    privacyBudgetUpdated: "Monthly budget updated",

    searchLedgerPlaceholder: "Search merchant or notes…",
    allCategoriesFilter: "All",
    noMatchingExpenses: "No matching expenses found.",
    clearFilters: "Clear filters",
    earlierGroup: "Earlier",
  },

  "hi-IN": {
    navOverview: "मुख्य",
    navInsights: "विश्लेषण",
    navActivity: "लेन-देन",
    personalizeLabel: "रूप-रंग",
    hideAmounts: "राशि छिपाएँ",
    showAmounts: "राशि दिखाएँ",

    greetingWithName: (name) => `नमस्ते, ${name}`,
    gullakBudgetCaption: "मासिक बजट शेष",
    gullakDragHint: "घुमाने के लिए खींचें",
    customizeGullak: "बदलें",
    scanSampleReceiptShortcut: "नमूना रसीद",
    askQuestionTrigger: "सवाल पूछें",

    personalizeTitle: "HisabVoice का रूप-रंग",
    personalizeSubtitle: "पसंद केवल इसी डिवाइस पर सहेजी जाती है।",
    gullakFinishLabel: "गुल्लक की बनावट",
    gullakFinishes: {
      terracotta: "असली टेराकोटा",
      midnight: "मिडनाइट सिरेमिक",
      ivory: "हाथीदाँत मिट्टी",
      forest: "वन ग्लेज़",
      brass: "पीतल फ़िनिश",
    },
    accentThemeLabel: "मुख्य रंग",
    accentThemes: {
      sage: "वन हरा",
      terracotta: "गेरुआ",
      amber: "अंबर पीला",
      ocean: "समुद्री नीला",
      plum: "जामुनी",
    },
    appearanceLabel: "थीम",
    appearanceModes: {
      light: "उजला",
      dark: "गहरा",
      system: "सिस्टम",
    },
    displayNameLabel: "आपका नाम",
    displayNamePlaceholder: "वैकल्पिक, जैसे आरव",
    privacyModeLabel: "प्राइवेसी मोड",
    privacyModeHint: "स्क्रीन पर रुपये की राशि छिपाएँ",
    reducedAnimationLabel: "कम एनीमेशन",
    reducedAnimationHint: "शांत बदलाव और स्थिर गुल्लक",
    resetAppearance: "डिफ़ॉल्ट पर लौटें",

    priceSliderLabel: "खरीद की कीमत चुनें",
    livePreviewTag: "तुरंत अनुमान",
    beforePurchaseLabel: "अभी",
    afterShortLabel: "खरीद के बाद",

    sampleReceiptPreviewLabel: "नमूना बिल",
    receiptMoreItems: (count) => `+${count} अन्य आइटम`,

    privacyHiddenNote: "प्राइवेसी मोड चालू होने के कारण विवरण छिपा है।",
    privacyRevealOnce: "दिखाएँ",
    privacyHideAgain: "छिपाएँ",
    privacyExpenseSaved: "खर्च दर्ज हो गया",
    privacyExpenseUpdated: "खर्च अपडेट हो गया",
    privacyBudgetUpdated: "मासिक बजट अपडेट हो गया",

    searchLedgerPlaceholder: "दुकान या नोट खोजें…",
    allCategoriesFilter: "सभी",
    noMatchingExpenses: "कोई मिलता-जुलता खर्च नहीं मिला।",
    clearFilters: "फ़िल्टर हटाएँ",
    earlierGroup: "पहले के",
  },

  "te-IN": {
    navOverview: "అవలోకనం",
    navInsights: "విశ్లేషణ",
    navActivity: "లావాదేవీలు",
    personalizeLabel: "రూపకల్పన",
    hideAmounts: "మొత్తాలు దాచు",
    showAmounts: "మొత్తాలు చూపు",

    greetingWithName: (name) => `నమస్కారం, ${name}`,
    gullakBudgetCaption: "మిగిలిన నెలవారీ బడ్జెట్",
    gullakDragHint: "తిప్పడానికి లాగండి",
    customizeGullak: "మార్చు",
    scanSampleReceiptShortcut: "నమూనా రసీదు",
    askQuestionTrigger: "ప్రశ్న అడగండి",

    personalizeTitle: "HisabVoice రూపకల్పన",
    personalizeSubtitle: "మీ ప్రాధాన్యతలు ఈ పరికరంలో మాత్రమే నిల్వ ఉంటాయి.",
    gullakFinishLabel: "గుల్లక్ శైలి",
    gullakFinishes: {
      terracotta: "అసలు మట్టి",
      midnight: "మిడ్‌నైట్ సిరామిక్",
      ivory: "దంతపు మృణ్మయం",
      forest: "అటవీ గ్లేజ్",
      brass: "ఇత్తడి శైలి",
    },
    accentThemeLabel: "ప్రధాన రంగు",
    accentThemes: {
      sage: "అటవీ ఆకుపచ్చ",
      terracotta: "మట్టి ఎరుపు",
      amber: "పసుపు బంగారం",
      ocean: "సముద్ర నీలం",
      plum: "నేరేడు",
    },
    appearanceLabel: "థీమ్",
    appearanceModes: {
      light: "వెలుగు",
      dark: "చీకటి",
      system: "సిస్టమ్",
    },
    displayNameLabel: "మీ పేరు",
    displayNamePlaceholder: "ఐచ్ఛికం, ఉదా. ఆరవ్",
    privacyModeLabel: "గోప్యతా మోడ్",
    privacyModeHint: "తెరపై రూపాయల మొత్తాలను దాచండి",
    reducedAnimationLabel: "తక్కువ కదలిక",
    reducedAnimationHint: "నిశ్శబ్ద మార్పులు మరియు స్థిర గుల్లక్",
    resetAppearance: "ముందు రూపానికి మార్చు",

    priceSliderLabel: "కొనుగోలు ధరను సర్దుబాటు చేయండి",
    livePreviewTag: "తక్షణ అంచనా",
    beforePurchaseLabel: "ఇప్పుడు",
    afterShortLabel: "తర్వాత",

    sampleReceiptPreviewLabel: "నమూనా బిల్లు",
    receiptMoreItems: (count) => `+${count} మరిన్ని అంశాలు`,

    privacyHiddenNote: "గోప్యతా మోడ్ ఆన్‌లో ఉన్నందున వివరాలు దాచబడ్డాయి.",
    privacyRevealOnce: "చూపించు",
    privacyHideAgain: "దాచు",
    privacyExpenseSaved: "ఖర్చు నమోదైంది",
    privacyExpenseUpdated: "ఖర్చు నవీకరించబడింది",
    privacyBudgetUpdated: "నెలవారీ బడ్జెట్ నవీకరించబడింది",

    searchLedgerPlaceholder: "వ్యాపారి లేదా నోట్ వెతకండి…",
    allCategoriesFilter: "అన్నీ",
    noMatchingExpenses: "సరిపోయే ఖర్చులు ఏవీ లేవు.",
    clearFilters: "ఫిల్టర్లు తీసివేయి",
    earlierGroup: "మునుపటివి",
  },

  "ta-IN": {
    navOverview: "முகப்பு",
    navInsights: "பகுப்பாய்வு",
    navActivity: "பரிவர்த்தனை",
    personalizeLabel: "வடிவமைப்பு",
    hideAmounts: "தொகை மறை",
    showAmounts: "தொகை காட்டு",

    greetingWithName: (name) => `வணக்கம், ${name}`,
    gullakBudgetCaption: "மாதாந்திர பட்ஜெட் மீதி",
    gullakDragHint: "சுழற்ற இழுக்கவும்",
    customizeGullak: "மாற்று",
    scanSampleReceiptShortcut: "மாதிரி ரசீது",
    askQuestionTrigger: "கேள்வி கேளுங்கள்",

    personalizeTitle: "HisabVoice தனிப்பயனாக்கம்",
    personalizeSubtitle: "தோற்ற விருப்பங்கள் இந்த சாதனத்தில் மட்டுமே சேமிக்கப்படும்.",
    gullakFinishLabel: "உண்டியல் வடிவம்",
    gullakFinishes: {
      terracotta: "மண் சுடுமண்",
      midnight: "நள்ளிரவு பீங்கான்",
      ivory: "தந்தக் களிமண்",
      forest: "வன மெருகேற்றம்",
      brass: "பித்தளை மெருகு",
    },
    accentThemeLabel: "முதன்மை நிறம்",
    accentThemes: {
      sage: "வனப் பச்சை",
      terracotta: "செம்மண்",
      amber: "பொன் மஞ்சள்",
      ocean: "கடல் நீலம்",
      plum: "நாவல் நிறம்",
    },
    appearanceLabel: "தோற்றம்",
    appearanceModes: {
      light: "ஒளி",
      dark: "இருள்",
      system: "கணினி",
    },
    displayNameLabel: "உங்கள் பெயர்",
    displayNamePlaceholder: "விருப்பம், எ.கா. ஆரவ்",
    privacyModeLabel: "தனியுரிமை நிலை",
    privacyModeHint: "திரையில் ரூபாய் தொகைகளை மறைக்கவும்",
    reducedAnimationLabel: "குறைந்த இயக்கம்",
    reducedAnimationHint: "அமைதியான மாற்றங்கள் மற்றும் நிலையான உண்டியல்",
    resetAppearance: "இயல்பு நிலைக்கு மாற்று",

    priceSliderLabel: "வாங்கும் விலையை மாற்றுங்கள்",
    livePreviewTag: "உடனடி கணிப்பு",
    beforePurchaseLabel: "இப்போது",
    afterShortLabel: "பிறகு",

    sampleReceiptPreviewLabel: "மாதிரி பில்",
    receiptMoreItems: (count) => `+${count} கூடுதல் பொருட்கள்`,

    privacyHiddenNote: "தனியுரிமை நிலை இயங்குவதால் விவரம் மறைக்கப்பட்டுள்ளது.",
    privacyRevealOnce: "காட்டு",
    privacyHideAgain: "மறை",
    privacyExpenseSaved: "செலவு பதிவு செய்யப்பட்டது",
    privacyExpenseUpdated: "செலவு புதுப்பிக்கப்பட்டது",
    privacyBudgetUpdated: "மாதாந்திர பட்ஜெட் புதுப்பிக்கப்பட்டது",

    searchLedgerPlaceholder: "கடை அல்லது குறிப்பைத் தேடு…",
    allCategoriesFilter: "அனைத்தும்",
    noMatchingExpenses: "பொருந்தும் செலவுகள் எதுவும் இல்லை.",
    clearFilters: "வடிகட்டிகளை நீக்கு",
    earlierGroup: "முந்தையவை",
  },

  "kn-IN": {
    navOverview: "ಅವಲೋಕನ",
    navInsights: "ವಿಶ್ಲೇಷಣೆ",
    navActivity: "ವಹಿವಾಟು",
    personalizeLabel: "ವಿನ್ಯಾಸ",
    hideAmounts: "ಮೊತ್ತ ಮರೆಮಾಡಿ",
    showAmounts: "ಮೊತ್ತ ತೋರಿಸಿ",

    greetingWithName: (name) => `ನಮಸ್ಕಾರ, ${name}`,
    gullakBudgetCaption: "ಉಳಿದ ತಿಂಗಳ ಬಜೆಟ್",
    gullakDragHint: "ತಿರುಗಿಸಲು ಎಳೆಯಿರಿ",
    customizeGullak: "ಬದಲಿಸಿ",
    scanSampleReceiptShortcut: "ಮಾದರಿ ರಸೀದಿ",
    askQuestionTrigger: "ಪ್ರಶ್ನೆ ಕೇಳಿ",

    personalizeTitle: "HisabVoice ವಿನ್ಯಾಸ",
    personalizeSubtitle: "ಆಯ್ಕೆಗಳು ಈ ಸಾಧನದಲ್ಲಿ ಮಾತ್ರ ಉಳಿಸಲ್ಪಡುತ್ತವೆ.",
    gullakFinishLabel: "ಹುಂಡಿ ಶೈಲಿ",
    gullakFinishes: {
      terracotta: "ಅಸಲಿ ಮಣ್ಣು",
      midnight: "ಮಿಡ್‌ನೈಟ್ ಸೆರಾಮಿಕ್",
      ivory: "ದಂತದ ಕಲ್ಲುಮಣ್ಣು",
      forest: "ಅರಣ್ಯ ಗ್ಲೇಜ್",
      brass: "ಹಿತ್ತಾಳೆ ಶೈಲಿ",
    },
    accentThemeLabel: "ಪ್ರಮುಖ ಬಣ್ಣ",
    accentThemes: {
      sage: "ಅರಣ್ಯ ಹಸಿರು",
      terracotta: "ಕೆಂಪು ಮಣ್ಣು",
      amber: "ಅಂಬರ್ ಚಿನ್ನ",
      ocean: "ಸಾಗರ ನೀಲಿ",
      plum: "ನೇರಳೆ",
    },
    appearanceLabel: "ಥೀಮ್",
    appearanceModes: {
      light: "ಬೆಳಕು",
      dark: "ಕತ್ತಲು",
      system: "ಸಿಸ್ಟಮ್",
    },
    displayNameLabel: "ನಿಮ್ಮ ಹೆಸರು",
    displayNamePlaceholder: "ಐಚ್ಛಿಕ, ಉದಾ. ಆರವ್",
    privacyModeLabel: "ಗೌಪ್ಯತೆ ಮೋಡ್",
    privacyModeHint: "ಪರದೆಯಲ್ಲಿ ರೂಪಾಯಿ ಮೊತ್ತಗಳನ್ನು ಮರೆಮಾಡಿ",
    reducedAnimationLabel: "ಕಡಿಮೆ ಚಲನೆ",
    reducedAnimationHint: "ಶಾಂತ ಬದಲಾವಣೆ ಮತ್ತು ಸ್ಥಿರ ಹುಂಡಿ",
    resetAppearance: "ಮೂಲ ವಿನ್ಯಾಸಕ್ಕೆ ಮರಳಿ",

    priceSliderLabel: "ಖರೀದಿ ಬೆಲೆ ಹೊಂದಿಸಿ",
    livePreviewTag: "ತಕ್ಷಣದ ಅಂದಾಜು",
    beforePurchaseLabel: "ಈಗ",
    afterShortLabel: "ನಂತರ",

    sampleReceiptPreviewLabel: "ಮಾದರಿ ಬಿಲ್",
    receiptMoreItems: (count) => `+${count} ಇತರೆ ವಸ್ತುಗಳು`,

    privacyHiddenNote: "ಗೌಪ್ಯತೆ ಮೋಡ್ ಚಾಲನೆಯಲ್ಲಿರುವುದರಿಂದ ವಿವರ ಮರೆಮಾಡಲಾಗಿದೆ.",
    privacyRevealOnce: "ತೋರಿಸಿ",
    privacyHideAgain: "ಮರೆಮಾಡಿ",
    privacyExpenseSaved: "ಖರ್ಚು ದಾಖಲಾಗಿದೆ",
    privacyExpenseUpdated: "ಖರ್ಚು ನವೀಕರಿಸಲಾಗಿದೆ",
    privacyBudgetUpdated: "ತಿಂಗಳ ಬಜೆಟ್ ನವೀಕರಿಸಲಾಗಿದೆ",

    searchLedgerPlaceholder: "ಅಂಗಡಿ ಅಥವಾ ಟಿಪ್ಪಣಿ ಹುಡುಕಿ…",
    allCategoriesFilter: "ಎಲ್ಲಾ",
    noMatchingExpenses: "ಹೊಂದಿಕೆಯಾಗುವ ಖರ್ಚುಗಳು ಕಂಡುಬಂದಿಲ್ಲ.",
    clearFilters: "ಫಿಲ್ಟರ್ ತೆರವುಗೊಳಿಸಿ",
    earlierGroup: "ಹಿಂದಿನವು",
  },

  "ml-IN": {
    navOverview: "അവലോകനം",
    navInsights: "വിശകലനം",
    navActivity: "ഇടപാടുകൾ",
    personalizeLabel: "രൂപകൽപ്പന",
    hideAmounts: "തുക മറയ്ക്കുക",
    showAmounts: "തുക കാണിക്കുക",

    greetingWithName: (name) => `നമസ്കാരം, ${name}`,
    gullakBudgetCaption: "ബാക്കിയുള്ള മാസ ബജറ്റ്",
    gullakDragHint: "തിരിക്കാൻ വലിക്കുക",
    customizeGullak: "മാറ്റുക",
    scanSampleReceiptShortcut: "മാതൃക രസീത്",
    askQuestionTrigger: "ചോദ്യം ചോദിക്കുക",

    personalizeTitle: "HisabVoice രൂപകൽപ്പന",
    personalizeSubtitle: "ക്രമീകരണങ്ങൾ ഈ ഉപകരണത്തിൽ മാത്രം സൂക്ഷിക്കുന്നു.",
    gullakFinishLabel: "കുടുക്ക ശൈലി",
    gullakFinishes: {
      terracotta: "തനത് കളിമൺ",
      midnight: "മിഡ്‌നൈറ്റ് സെറാമിക്",
      ivory: "ദന്ത ശില",
      forest: "വന ഗ്ലേസ്",
      brass: "പിച്ചള ഫിനിഷ്",
    },
    accentThemeLabel: "പ്രധാന നിറം",
    accentThemes: {
      sage: "വന പച്ച",
      terracotta: "ചെമ്മൺ",
      amber: "സ്വർണ്ണ മഞ്ഞ",
      ocean: "സമുദ്ര നീല",
      plum: "പ്ലം",
    },
    appearanceLabel: "തീം",
    appearanceModes: {
      light: "വെളിച്ചം",
      dark: "ഇരുട്ട്",
      system: "സിസ്റ്റം",
    },
    displayNameLabel: "നിങ്ങളുടെ പേര്",
    displayNamePlaceholder: "ഐച്ഛികം, ഉദാ. ആരവ്",
    privacyModeLabel: "സ്വകാര്യതാ മോഡ്",
    privacyModeHint: "സ്ക്രീനിലെ രൂപ തുകകൾ മറയ്ക്കുക",
    reducedAnimationLabel: "ചലനം കുറയ്ക്കുക",
    reducedAnimationHint: "ശാന്തമായ മാറ്റങ്ങളും നിശ്ചല കുടുക്കയും",
    resetAppearance: "പഴയ രൂപത്തിലേക്ക്",

    priceSliderLabel: "വാങ്ങൽ വില ക്രമീകരിക്കുക",
    livePreviewTag: "തൽക്ഷണ കാഴ്ച",
    beforePurchaseLabel: "ഇപ്പോൾ",
    afterShortLabel: "ശേഷം",

    sampleReceiptPreviewLabel: "മാതൃക ബിൽ",
    receiptMoreItems: (count) => `+${count} കൂടുതൽ ഇനങ്ങൾ`,

    privacyHiddenNote: "സ്വകാര്യതാ മോഡ് ഓണായതിനാൽ വിവരങ്ങൾ മറച്ചിരിക്കുന്നു.",
    privacyRevealOnce: "കാണിക്കുക",
    privacyHideAgain: "മറയ്ക്കുക",
    privacyExpenseSaved: "ചെലവ് രേഖപ്പെടുത്തി",
    privacyExpenseUpdated: "ചെലവ് പുതുക്കി",
    privacyBudgetUpdated: "മാസ ബജറ്റ് പുതുക്കി",

    searchLedgerPlaceholder: "കടയോ കുറിപ്പോ തിരയുക…",
    allCategoriesFilter: "എല്ലാം",
    noMatchingExpenses: "യോജിക്കുന്ന ചെലവുകൾ കണ്ടെത്തിയില്ല.",
    clearFilters: "ഫിൽട്ടറുകൾ നീക്കുക",
    earlierGroup: "മുമ്പത്തേത്",
  },

  "bn-IN": {
    navOverview: "সারসংক্ষেপ",
    navInsights: "বিশ্লেষণ",
    navActivity: "লেনদেন",
    personalizeLabel: "সাজসজ্জা",
    hideAmounts: "টাকা লুকান",
    showAmounts: "টাকা দেখান",

    greetingWithName: (name) => `নমস্কার, ${name}`,
    gullakBudgetCaption: "মাসিক বাজেট বাকি",
    gullakDragHint: "ঘোরাতে টানুন",
    customizeGullak: "বদলান",
    scanSampleReceiptShortcut: "নমুনা রসিদ",
    askQuestionTrigger: "প্রশ্ন করুন",

    personalizeTitle: "HisabVoice সাজান",
    personalizeSubtitle: "পছন্দগুলো শুধু এই ডিভাইসেই সংরক্ষিত থাকে।",
    gullakFinishLabel: "মাটির ভাঁড়ের ধরন",
    gullakFinishes: {
      terracotta: "আসল টেরাকোটা",
      midnight: "মিডনাইট সিরামিক",
      ivory: "হাতিরদাঁত পাথর",
      forest: "বন গ্লেজ",
      brass: "পিতলের ছোঁয়া",
    },
    accentThemeLabel: "মূল রঙ",
    accentThemes: {
      sage: "বন সবুজ",
      terracotta: "পোড়ামাটি",
      amber: "সোনালি অ্যাম্বার",
      ocean: "সমুদ্র নীল",
      plum: "জাম রঙ",
    },
    appearanceLabel: "থিম",
    appearanceModes: {
      light: "আলো",
      dark: "অন্ধকার",
      system: "সিস্টেম",
    },
    displayNameLabel: "আপনার নাম",
    displayNamePlaceholder: "ঐচ্ছিক, যেমন আরভ",
    privacyModeLabel: "গোপনীয়তা মোড",
    privacyModeHint: "স্ক্রিনে টাকার অঙ্ক ঢেকে রাখুন",
    reducedAnimationLabel: "কম অ্যানিমেশন",
    reducedAnimationHint: "শান্ত পরিবর্তন ও স্থির ভাঁড়",
    resetAppearance: "আগের অবস্থায় ফিরুন",

    priceSliderLabel: "কেনার দাম ঠিক করুন",
    livePreviewTag: "তাৎক্ষণিক হিসাব",
    beforePurchaseLabel: "এখন",
    afterShortLabel: "কেনার পর",

    sampleReceiptPreviewLabel: "নমুনা বিল",
    receiptMoreItems: (count) => `+${count}টি আরও আইটেম`,

    privacyHiddenNote: "গোপনীয়তা মোড চালু থাকায় বিবরণ লুকানো আছে।",
    privacyRevealOnce: "দেখুন",
    privacyHideAgain: "লুকান",
    privacyExpenseSaved: "খরচ নথিভুক্ত হয়েছে",
    privacyExpenseUpdated: "খরচ হালনাগাদ হয়েছে",
    privacyBudgetUpdated: "মাসিক বাজেট হালনাগাদ হয়েছে",

    searchLedgerPlaceholder: "দোকান বা নোট খুঁজুন…",
    allCategoriesFilter: "সব",
    noMatchingExpenses: "কোনো মানানসই খরচ পাওয়া যায়নি।",
    clearFilters: "ফিল্টার সরান",
    earlierGroup: "আগের",
  },

  "gu-IN": {
    navOverview: "ઝાંખી",
    navInsights: "વિશ્લેષણ",
    navActivity: "વ્યવહાર",
    personalizeLabel: "રૂપ-રંગ",
    hideAmounts: "રકમ છુપાવો",
    showAmounts: "રકમ બતાવો",

    greetingWithName: (name) => `નમસ્તે, ${name}`,
    gullakBudgetCaption: "બાકી માસિક બજેટ",
    gullakDragHint: "ફેરવવા માટે ખેંચો",
    customizeGullak: "બદલો",
    scanSampleReceiptShortcut: "નમૂના રસીદ",
    askQuestionTrigger: "સવાલ પૂછો",

    personalizeTitle: "HisabVoice પસંદગી",
    personalizeSubtitle: "આ પસંદગીઓ ફક્ત આ ઉપકરણમાં જ સાચવવામાં આવે છે.",
    gullakFinishLabel: "ગુલ્લકની બનાવટ",
    gullakFinishes: {
      terracotta: "અસલ ટેરાકોટા",
      midnight: "મિડનાઇટ સિરામિક",
      ivory: "હાથીદાંત માટી",
      forest: "વન ગ્લેઝ",
      brass: "પિત્તળ ફિનિશ",
    },
    accentThemeLabel: "મુખ્ય રંગ",
    accentThemes: {
      sage: "વન લીલો",
      terracotta: "ગેરુઓ",
      amber: "સોનેરી અંબર",
      ocean: "દરિયાઈ વાદળી",
      plum: "જાંબુડિયો",
    },
    appearanceLabel: "થીમ",
    appearanceModes: {
      light: "પ્રકાશ",
      dark: "ઘેરો",
      system: "સિસ્ટમ",
    },
    displayNameLabel: "તમારું નામ",
    displayNamePlaceholder: "વૈકલ્પિક, દા.ત. આરવ",
    privacyModeLabel: "પ્રાઇવસી મોડ",
    privacyModeHint: "સ્ક્રીન પર રૂપિયાની રકમ છુપાવો",
    reducedAnimationLabel: "ઓછું એનિમેશન",
    reducedAnimationHint: "શાંત ફેરફાર અને સ્થિર ગુલ્લક",
    resetAppearance: "મૂળ રૂપ પર જાઓ",

    priceSliderLabel: "ખરીદીની કિંમત પસંદ કરો",
    livePreviewTag: "તાત્કાલિક અંદાજ",
    beforePurchaseLabel: "અત્યારે",
    afterShortLabel: "ખરીદી પછી",

    sampleReceiptPreviewLabel: "નમૂના બિલ",
    receiptMoreItems: (count) => `+${count} વધુ આઇટમ`,

    privacyHiddenNote: "પ્રાઇવસી મોડ ચાલુ હોવાથી વિગત છુપાયેલી છે.",
    privacyRevealOnce: "બતાવો",
    privacyHideAgain: "છુપાવો",
    privacyExpenseSaved: "ખર્ચ નોંધાયો છે",
    privacyExpenseUpdated: "ખર્ચ અપડેટ થયો છે",
    privacyBudgetUpdated: "માસિક બજેટ અપડેટ થયું છે",

    searchLedgerPlaceholder: "દુકાન અથવા નોંધ શોધો…",
    allCategoriesFilter: "બધા",
    noMatchingExpenses: "કોઈ મેળ ખાતો ખર્ચ મળ્યો નથી.",
    clearFilters: "ફિલ્ટર હટાવો",
    earlierGroup: "અગાઉના",
  },

  "mr-IN": {
    navOverview: "आढावा",
    navInsights: "विश्लेषण",
    navActivity: "व्यवहार",
    personalizeLabel: "रूप-रंग",
    hideAmounts: "रक्कम लपवा",
    showAmounts: "रक्कम दाखवा",

    greetingWithName: (name) => `नमस्कार, ${name}`,
    gullakBudgetCaption: "शिल्लक मासिक बजेट",
    gullakDragHint: "फिरवण्यासाठी ओढा",
    customizeGullak: "बदला",
    scanSampleReceiptShortcut: "नमुना पावती",
    askQuestionTrigger: "प्रश्न विचारा",

    personalizeTitle: "HisabVoice रूप-रंग",
    personalizeSubtitle: "पसंती फक्त या उपकरणावरच जतन केली जाते.",
    gullakFinishLabel: "गुल्लकची रचना",
    gullakFinishes: {
      terracotta: "अस्सल टेराकोटा",
      midnight: "मिडनाइट सिरॅमिक",
      ivory: "हस्तिदंती माती",
      forest: "वन ग्लेझ",
      brass: "पितळी फिनिश",
    },
    accentThemeLabel: "मुख्य रंग",
    accentThemes: {
      sage: "वन हिरवा",
      terracotta: "गेरू",
      amber: "सोनेरी अंबर",
      ocean: "सागरी निळा",
      plum: "जांभळा",
    },
    appearanceLabel: "थीम",
    appearanceModes: {
      light: "उजळ",
      dark: "गडद",
      system: "सिस्टम",
    },
    displayNameLabel: "तुमचे नाव",
    displayNamePlaceholder: "ऐच्छिक, उदा. आरव",
    privacyModeLabel: "गोपनीयता मोड",
    privacyModeHint: "स्क्रीनवर रुपयांची रक्कम लपवा",
    reducedAnimationLabel: "कमी अ‍ॅनिमेशन",
    reducedAnimationHint: "शांत बदल आणि स्थिर गुल्लक",
    resetAppearance: "मूळ रूपावर जा",

    priceSliderLabel: "खरेदीची किंमत निवडा",
    livePreviewTag: "त्वरित अंदाज",
    beforePurchaseLabel: "आता",
    afterShortLabel: "खरेदीनंतर",

    sampleReceiptPreviewLabel: "नमुना बिल",
    receiptMoreItems: (count) => `+${count} आणखी वस्तू`,

    privacyHiddenNote: "गोपनीयता मोड सुरू असल्याने तपशील लपवला आहे.",
    privacyRevealOnce: "दाखवा",
    privacyHideAgain: "लपवा",
    privacyExpenseSaved: "खर्च नोंदवला गेला",
    privacyExpenseUpdated: "खर्च अपडेट झाला",
    privacyBudgetUpdated: "मासिक बजेट अपडेट झाले",

    searchLedgerPlaceholder: "दुकान किंवा नोंद शोधा…",
    allCategoriesFilter: "सर्व",
    noMatchingExpenses: "जुळणारा कोणताही खर्च सापडला नाही.",
    clearFilters: "फिल्टर काढा",
    earlierGroup: "आधीचे",
  },

  "pa-IN": {
    navOverview: "ਸਾਰ",
    navInsights: "ਵਿਸ਼ਲੇਸ਼ਣ",
    navActivity: "ਲੈਣ-ਦੇਣ",
    personalizeLabel: "ਰੂਪ-ਰੰਗ",
    hideAmounts: "ਰਕਮ ਲੁਕਾਓ",
    showAmounts: "ਰਕਮ ਦਿਖਾਓ",

    greetingWithName: (name) => `ਸਤ ਸ੍ਰੀ ਅਕਾਲ, ${name}`,
    gullakBudgetCaption: "ਬਾਕੀ ਮਹੀਨਾਵਾਰ ਬਜਟ",
    gullakDragHint: "ਘੁਮਾਉਣ ਲਈ ਖਿੱਚੋ",
    customizeGullak: "ਬਦਲੋ",
    scanSampleReceiptShortcut: "ਨਮੂਨਾ ਰਸੀਦ",
    askQuestionTrigger: "ਸਵਾਲ ਪੁੱਛੋ",

    personalizeTitle: "HisabVoice ਰੂਪ-ਰੰਗ",
    personalizeSubtitle: "ਇਹ ਪਸੰਦਾਂ ਸਿਰਫ਼ ਇਸ ਡਿਵਾਈਸ ਤੇ ਸੇਵ ਰਹਿੰਦੀਆਂ ਹਨ।",
    gullakFinishLabel: "ਗੁੱਲਕ ਦੀ ਬਣਤਰ",
    gullakFinishes: {
      terracotta: "ਅਸਲੀ ਟੈਰਾਕੋਟਾ",
      midnight: "ਮਿਡਨਾਈਟ ਸਿਰਾਮਿਕ",
      ivory: "ਹਾਥੀਦੰਤ ਮਿੱਟੀ",
      forest: "ਜੰਗਲ ਗਲੇਜ਼",
      brass: "ਪਿੱਤਲ ਫਿਨਿਸ਼",
    },
    accentThemeLabel: "ਮੁੱਖ ਰੰਗ",
    accentThemes: {
      sage: "ਜੰਗਲ ਹਰਾ",
      terracotta: "ਗੇਰੂਆ",
      amber: "ਸੁਨਹਿਰੀ ਅੰਬਰ",
      ocean: "ਸਮੁੰਦਰੀ ਨੀਲਾ",
      plum: "ਜਾਮਣੀ",
    },
    appearanceLabel: "ਥੀਮ",
    appearanceModes: {
      light: "ਰੋਸ਼ਨੀ",
      dark: "ਗੂੜ੍ਹਾ",
      system: "ਸਿਸਟਮ",
    },
    displayNameLabel: "ਤੁਹਾਡਾ ਨਾਮ",
    displayNamePlaceholder: "ਵਿਕਲਪਿਕ, ਜਿਵੇਂ ਆਰਵ",
    privacyModeLabel: "ਪ੍ਰਾਈਵੇਸੀ ਮੋਡ",
    privacyModeHint: "ਸਕ੍ਰੀਨ ਤੇ ਰੁਪਏ ਦੀ ਰਕਮ ਲੁਕਾਓ",
    reducedAnimationLabel: "ਘੱਟ ਐਨੀਮੇਸ਼ਨ",
    reducedAnimationHint: "ਸ਼ਾਂਤ ਬਦਲਾਅ ਅਤੇ ਸਥਿਰ ਗੁੱਲਕ",
    resetAppearance: "ਮੂਲ ਰੂਪ ਤੇ ਜਾਓ",

    priceSliderLabel: "ਖਰੀਦ ਦੀ ਕੀਮਤ ਚੁਣੋ",
    livePreviewTag: "ਤੁਰੰਤ ਅੰਦਾਜ਼ਾ",
    beforePurchaseLabel: "ਹੁਣ",
    afterShortLabel: "ਖਰੀਦ ਤੋਂ ਬਾਅਦ",

    sampleReceiptPreviewLabel: "ਨਮੂਨਾ ਬਿੱਲ",
    receiptMoreItems: (count) => `+${count} ਹੋਰ ਚੀਜ਼ਾਂ`,

    privacyHiddenNote: "ਪ੍ਰਾਈਵੇਸੀ ਮੋਡ ਚਾਲੂ ਹੋਣ ਕਰਕੇ ਵੇਰਵਾ ਲੁਕਿਆ ਹੋਇਆ ਹੈ।",
    privacyRevealOnce: "ਦਿਖਾਓ",
    privacyHideAgain: "ਲੁਕਾਓ",
    privacyExpenseSaved: "ਖਰਚ ਦਰਜ ਹੋ ਗਿਆ",
    privacyExpenseUpdated: "ਖਰਚ ਅਪਡੇਟ ਹੋ ਗਿਆ",
    privacyBudgetUpdated: "ਮਹੀਨਾਵਾਰ ਬਜਟ ਅਪਡੇਟ ਹੋ ਗਿਆ",

    searchLedgerPlaceholder: "ਦੁਕਾਨ ਜਾਂ ਨੋਟ ਲੱਭੋ…",
    allCategoriesFilter: "ਸਭ",
    noMatchingExpenses: "ਕੋਈ ਮਿਲਦਾ ਖਰਚ ਨਹੀਂ ਮਿਲਿਆ।",
    clearFilters: "ਫਿਲਟਰ ਹਟਾਓ",
    earlierGroup: "ਪਹਿਲਾਂ ਦੇ",
  },

  "od-IN": {
    navOverview: "ସାରାଂଶ",
    navInsights: "ବିଶ୍ଳେଷଣ",
    navActivity: "କାରବାର",
    personalizeLabel: "ରୂପରେଖ",
    hideAmounts: "ରାଶି ଲୁଚାନ୍ତୁ",
    showAmounts: "ରାଶି ଦେଖାନ୍ତୁ",

    greetingWithName: (name) => `ନମସ୍କାର, ${name}`,
    gullakBudgetCaption: "ବାକି ମାସିକ ବଜେଟ୍",
    gullakDragHint: "ଘୂରାଇବାକୁ ଟାଣନ୍ତୁ",
    customizeGullak: "ବଦଳାନ୍ତୁ",
    scanSampleReceiptShortcut: "ନମୁନା ରସିଦ୍",
    askQuestionTrigger: "ପ୍ରଶ୍ନ ପଚାରନ୍ତୁ",

    personalizeTitle: "HisabVoice ରୂପରେଖ",
    personalizeSubtitle: "ପସନ୍ଦଗୁଡ଼ିକ କେବଳ ଏହି ଡିଭାଇସ୍‌ରେ ସଞ୍ଚିତ ହୁଏ।",
    gullakFinishLabel: "ମାଟିପାତ୍ର ଶୈଳୀ",
    gullakFinishes: {
      terracotta: "ଅସଲ ଟେରାକୋଟା",
      midnight: "ମିଡନାଇଟ୍ ସିରାମିକ୍",
      ivory: "ହାତୀଦାନ୍ତ ମାଟି",
      forest: "ଅରଣ୍ୟ ଗ୍ଲେଜ୍",
      brass: "ପିତ୍ତଳ ଫିନିଶ୍",
    },
    accentThemeLabel: "ମୁଖ୍ୟ ରଙ୍ଗ",
    accentThemes: {
      sage: "ଅରଣ୍ୟ ସବୁଜ",
      terracotta: "ଗେରୁଆ",
      amber: "ସୁନେଲି ଅମ୍ବର",
      ocean: "ସମୁଦ୍ର ନୀଳ",
      plum: "ଜାମୁ ରଙ୍ଗ",
    },
    appearanceLabel: "ଥିମ୍",
    appearanceModes: {
      light: "ଆଲୋକ",
      dark: "ଗାଢ଼",
      system: "ସିଷ୍ଟମ୍",
    },
    displayNameLabel: "ଆପଣଙ୍କ ନାମ",
    displayNamePlaceholder: "ବୈକଳ୍ପିକ, ଯଥା ଆରଭ",
    privacyModeLabel: "ଗୋପନୀୟତା ମୋଡ୍",
    privacyModeHint: "ସ୍କ୍ରିନ୍‌ରେ ଟଙ୍କା ରାଶି ଲୁଚାନ୍ତୁ",
    reducedAnimationLabel: "କମ୍ ଆନିମେସନ୍",
    reducedAnimationHint: "ଶାନ୍ତ ପରିବର୍ତ୍ତନ ଓ ସ୍ଥିର ମାଟିପାତ୍ର",
    resetAppearance: "ମୂଳ ରୂପକୁ ଫେରନ୍ତୁ",

    priceSliderLabel: "କିଣିବା ମୂଲ୍ୟ ବାଛନ୍ତୁ",
    livePreviewTag: "ତୁରନ୍ତ ଅନୁମାନ",
    beforePurchaseLabel: "ବର୍ତ୍ତମାନ",
    afterShortLabel: "କିଣିବା ପରେ",

    sampleReceiptPreviewLabel: "ନମୁନା ବିଲ୍",
    receiptMoreItems: (count) => `+${count} ଅଧିକ ଆଇଟମ୍`,

    privacyHiddenNote: "ଗୋପନୀୟତା ମୋଡ୍ ଚାଲୁ ଥିବାରୁ ବିବରଣୀ ଲୁଚାଯାଇଛି।",
    privacyRevealOnce: "ଦେଖାନ୍ତୁ",
    privacyHideAgain: "ଲୁଚାନ୍ତୁ",
    privacyExpenseSaved: "ଖର୍ଚ୍ଚ ଲେଖାଗଲା",
    privacyExpenseUpdated: "ଖର୍ଚ୍ଚ ଅପଡେଟ୍ ହେଲା",
    privacyBudgetUpdated: "ମାସିକ ବଜେଟ୍ ଅପଡେଟ୍ ହେଲା",

    searchLedgerPlaceholder: "ଦୋକାନ ବା ନୋଟ୍ ଖୋଜନ୍ତୁ…",
    allCategoriesFilter: "ସବୁ",
    noMatchingExpenses: "କୌଣସି ସମାନ ଖର୍ଚ୍ଚ ମିଳିଲା ନାହିଁ।",
    clearFilters: "ଫିଲ୍ଟର୍ ହଟାନ୍ତୁ",
    earlierGroup: "ପୂର୍ବର",
  },
};
