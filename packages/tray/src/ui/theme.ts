// Switches a page's theme. Only the user's own click fades; anything else is instant, since a hidden window would hold
// the fade back and play it when it's next opened
export function showTheme(theme: string, isFading: boolean): void {
    let root: HTMLElement = document.documentElement;
    let themeClass: string = `theme-${theme}`;

    if (isFading) {
        root.className = themeClass;
    }
    else {
        root.className = `${themeClass} is-instant`;

        // Reading a style makes the browser settle the new colors before fades are allowed again
        window.getComputedStyle(document.body).getPropertyValue("color");
        root.className = themeClass;
    }
}
