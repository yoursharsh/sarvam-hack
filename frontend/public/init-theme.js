try {
  var saved = localStorage.getItem("color-scheme");
  if (saved === "light" || saved === "dark") {
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute("content", saved);
  }
  var savedLang = localStorage.getItem("hisabvoice.language");
  var validLangs = [
    "hi-IN",
    "en-IN",
    "te-IN",
    "ta-IN",
    "kn-IN",
    "ml-IN",
    "bn-IN",
    "gu-IN",
    "mr-IN",
    "pa-IN",
    "od-IN",
  ];
  if (savedLang && validLangs.indexOf(savedLang) !== -1) {
    document.documentElement.lang = savedLang;
  }
  var rawPrefs = localStorage.getItem("hisabvoice.preferences.v1");
  if (rawPrefs) {
    var prefs = JSON.parse(rawPrefs);
    var validAccents = ["sage", "terracotta", "amber", "ocean", "plum"];
    if (prefs && validAccents.indexOf(prefs.accentTheme) !== -1) {
      document.documentElement.setAttribute("data-accent", prefs.accentTheme);
    }
    if (prefs && prefs.reducedAnimation === true) {
      document.documentElement.setAttribute("data-reduced-motion", "true");
    }
  }
} catch (_err) {
  // Ignore restricted storage environments
}
