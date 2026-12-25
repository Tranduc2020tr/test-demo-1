const blogSection = document.querySelector(".featured-blog");
const blogPrev = blogSection.querySelector('.slider-controls button[aria-label="Scroll left"]');
const blogNext = blogSection.querySelector('.slider-controls button[aria-label="Scroll right"]');

function syncBlogButtons(swiper) {
  blogPrev.disabled = swiper.isLocked || swiper.isBeginning;
  blogNext.disabled = swiper.isLocked || swiper.isEnd;
}

new Swiper(blogSection.querySelector(".blog-swiper"), {
  slidesPerView: 1,
  spaceBetween: 16,
  grabCursor: true,
  speed: 450,
  watchOverflow: true,
  freeMode: {
    enabled: true,
    sticky: true,
  },
  navigation: {
    prevEl: blogPrev,
    nextEl: blogNext,
  },
  breakpoints: {
    768: {
      slidesPerView: 3,
      spaceBetween: 16,
    },
  },
  on: {
    init: syncBlogButtons,
    slideChange: syncBlogButtons,
    progress: syncBlogButtons,
    reachBeginning: syncBlogButtons,
    reachEnd: syncBlogButtons,
    fromEdge: syncBlogButtons,
    resize: syncBlogButtons,
    lock: syncBlogButtons,
    unlock: syncBlogButtons,
  },
});
