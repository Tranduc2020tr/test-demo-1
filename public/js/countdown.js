function countdown() {
  const timers = document.querySelectorAll(".countdown-timer-block");
  if (!timers.length) return;

  const updateClock = () => {
    const now = new Date();
    const h = String(now.getHours()).padStart(2, "0");
    const m = String(now.getMinutes()).padStart(2, "0");
    const s = String(now.getSeconds()).padStart(2, "0");

    timers.forEach((timer) => {
      const numbers = timer.querySelectorAll(".countdown-number");
      if (numbers.length < 3) return;

      numbers[0].textContent = h;
      numbers[1].textContent = m;
      numbers[2].textContent = s;
    });
  };

  updateClock(); // Chạy ngay khi tải trang để không bị giật số cũ
  setInterval(updateClock, 1000);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", countdown);
} else {
  countdown();
}


