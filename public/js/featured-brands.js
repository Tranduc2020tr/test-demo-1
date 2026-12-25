const items = document.querySelectorAll(".featured-brand-item");
const cards = document.querySelectorAll(".featured-text-right .collection-card");

items.forEach((item, index) => {
  item.addEventListener("mouseenter", () => {
    items.forEach((el) => el.classList.remove("active"));
    cards.forEach((el) => el.classList.remove("active"));
    item.classList.add("active");
    cards[index].classList.add("active");
  });
});