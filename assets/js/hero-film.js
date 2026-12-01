const trigger = document.querySelector("#hero-film-trigger");
const dialog = document.querySelector("#hero-film");
const player = dialog.querySelector(".hero-film__player");
const embed = document.querySelector("#hero-film-embed");

if (typeof dialog.showModal === "function") {
  trigger.setAttribute("aria-haspopup", "dialog");

  trigger.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    event.preventDefault();
    dialog.showModal();
    player.append(embed.content.cloneNode(true));
  });

  dialog.addEventListener("close", () => {
    player.replaceChildren();
    trigger.focus();
  });
}
