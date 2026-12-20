// Runs before anything is drawn, so a window never shows the light theme first. The app puts the theme in the address
if (new URLSearchParams(window.location.search).get("theme") == "dark") {
    document.documentElement.className = "theme-dark";
}
