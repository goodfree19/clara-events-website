const menu = document.querySelector(".menu-toggle");
const nav = document.querySelector("#site-navigation");
const desktop = matchMedia("(min-width: 60rem)");

function setMenu(open, returnFocus = false) {
  menu.setAttribute("aria-expanded", String(open));
  nav.hidden = !desktop.matches && !open;
  if (returnFocus) menu.focus();
}

function syncLayout() {
  const moveFocusToToggle = !desktop.matches && nav.contains(document.activeElement);
  const moveFocusToNav = desktop.matches && document.activeElement === menu;
  menu.hidden = desktop.matches;
  setMenu(false, moveFocusToToggle);
  if (moveFocusToNav) nav.querySelector("a").focus();
}

menu.addEventListener("click", () => setMenu(nav.hidden));
nav.addEventListener("click", (event) => {
  if (!desktop.matches && event.target.closest("a")) setMenu(false);
});
document.querySelector(".site-header").addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !desktop.matches && !nav.hidden) setMenu(false, true);
});
desktop.addEventListener("change", syncLayout);
syncLayout();
