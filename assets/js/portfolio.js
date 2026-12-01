const filters = document.querySelector("[data-filters]");
const gallery = document.querySelector("[data-gallery]");
const lightbox = document.querySelector("[data-lightbox]");

if (filters) {
  const buttons = [...filters.querySelectorAll("button")];
  const results = document.querySelector("#portfolio-results");
  const cards = [...results.querySelectorAll("[data-event-category]")];
  const photos = results.querySelector("[data-portfolio-photos]");
  const status = filters.querySelector('[role="status"]');
  filters.hidden = false;
  for (const button of buttons) {
    button.addEventListener("click", () => {
      const category = button.dataset.filter;
      for (const control of buttons) control.setAttribute("aria-pressed", String(control === button));
      for (const card of cards) card.hidden = Boolean(category && category !== card.dataset.eventCategory);
      photos.hidden = !photos.querySelector("[data-event-category]:not([hidden])");
      const visible = cards.filter(card => !card.hidden).length;
      status.textContent = `${visible} ${visible === 1 ? "item" : "items"} shown`;
    });
  }
}

if (gallery && typeof lightbox?.showModal === "function") {
  const links = [...gallery.querySelectorAll("[data-gallery-link]")];
  const image = lightbox.querySelector("img");
  const caption = lightbox.querySelector("figcaption");
  const close = lightbox.querySelector(".lightbox__close");
  const controls = lightbox.querySelector(".lightbox__controls");
  const [previous, next] = controls.querySelectorAll("button");
  const count = controls.querySelector(".lightbox__count");
  let current = 0;

  function show(index) {
    current = (index + links.length) % links.length;
    const link = links[current];
    const thumbnail = link.querySelector("img");
    image.src = link.href;
    image.alt = thumbnail.alt;
    caption.textContent = link.closest("figure").querySelector("figcaption").textContent;
    count.textContent = `${current + 1} / ${links.length}`;
  }

  controls.hidden = links.length < 2;
  for (const [index, link] of links.entries()) {
    link.setAttribute("aria-haspopup", "dialog");
    link.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      link.focus();
      show(index);
      lightbox.showModal();
    });
  }
  close.addEventListener("click", () => lightbox.close());
  previous.addEventListener("click", () => show(current - 1));
  next.addEventListener("click", () => show(current + 1));
  lightbox.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft" && !controls.hidden) show(current - 1);
    if (event.key === "ArrowRight" && !controls.hidden) show(current + 1);
  });
}
