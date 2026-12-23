// Apply the saved theme before the first paint, so dark mode doesn't
// flash light while the app loads. Mirrors ThemeProvider (default: dark).
(function () {
  var theme = "dark";
  try {
    theme = localStorage.getItem("fkmtime-theme") || theme;
  } catch (e) {}
  if (theme === "system") {
    theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  document.documentElement.classList.add(theme);
  if (theme === "light") {
    document.querySelector('meta[name="theme-color"]').setAttribute("content", "#f5f6f8");
  }
})();
