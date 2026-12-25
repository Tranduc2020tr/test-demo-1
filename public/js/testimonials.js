const section = document.querySelector(".testimonials");
const counter = section.querySelector(".testimonial-counter");
const pauseBtn = section.querySelector('.testimonial-nav button[aria-label="Pause"]');
const dots = section.querySelectorAll(".testimonial-dots button");

let isPaused = false;

function updateUI(swiper) {
  counter.textContent = `${swiper.realIndex + 1} of ${dots.length}`;
  dots.forEach((dot, i) => {
    dot.classList.remove("active");
    if (i === swiper.realIndex) {
      void dot.offsetWidth;
      dot.classList.add("active");
    }
  });
}

const swiper = new Swiper(section.querySelector(".testimonial-slides"), {
  effect: "fade",
  fadeEffect: {
    crossFade: true,
  },
  speed: 300,
  slidesPerView: 1,
  loop: true,
  grabCursor: true,
  autoHeight: true,
  autoplay: {
    delay: 7000,
    disableOnInteraction: false,
    pauseOnMouseEnter: true,
  },
  navigation: {
    prevEl: section.querySelector('.testimonial-nav button[aria-label="Previous"]'),
    nextEl: section.querySelector('.testimonial-nav button[aria-label="Next"]'),
  },
  on: {
    init: updateUI,
    slideChange: updateUI,
  },
});

dots.forEach((dot, i) => {
  dot.addEventListener("click", () => swiper.slideToLoop(i));
});

pauseBtn.addEventListener("click", () => {
  isPaused = !isPaused;
  isPaused ? swiper.autoplay.stop() : swiper.autoplay.start();
  section.classList.toggle("is-paused", isPaused);
});
