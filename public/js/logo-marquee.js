new Swiper(".logo-marquee-swiper", {
  slidesPerView: "auto",
  spaceBetween: 36,
  loop: true,
  speed: 3500,
  grabCursor: true,
  freeMode: {
    enabled: true,
    momentum: true,
  },
  autoplay: {
    delay: 0,
    disableOnInteraction: false,
    pauseOnMouseEnter: true,
  },
  breakpoints: {
    768: {
      spaceBetween: 48,
    },
    1100: {
      spaceBetween: 68,
    },
  },
});
