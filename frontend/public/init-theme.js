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
} catch (_err) {
  // Ignore restricted storage environments
}
