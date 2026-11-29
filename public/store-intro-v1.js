(() => {
  const host = document.getElementById("store-intro");
  if (!host || host.shadowRoot) return;
  const installedEntry = host.hasAttribute("data-launch");
  const goHome = () => location.replace("/");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    if (installedEntry) goHome();
    return;
  }
  try {
    if (!installedEntry && sessionStorage.getItem("zomoruda-intro")) return;
  } catch { /* Storage is optional. */ }

  // The shadow tree is independent of React hydration and streaming.
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = '<style>button{position:fixed;inset:0;z-index:2147483647;width:100%;height:100%;padding:0;border:0;cursor:pointer;background:#1e1229 url(/home/intro-flight.webp) center/contain no-repeat}img{display:block;width:100%;height:100%;object-fit:contain}</style><button type="button" aria-label="تخطي افتتاحية زمردة"></button>';
  const button = root.querySelector("button");
  const animation = new Image();
  const logo = new Image();
  let finished = false;
  let timer;
  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    try { sessionStorage.setItem("zomoruda-intro", "1"); } catch { /* Optional. */ }
    if (installedEntry) goHome();
    else button.remove();
  }
  button.onclick = finish;
  logo.src = "/home/intro-logo.webp";
  function showLogo() {
    if (finished) return;
    logo.decode().then(() => {
      if (finished) return;
      button.replaceChildren(logo);
      timer = setTimeout(finish, 1450);
    }, finish);
  }
  animation.alt = logo.alt = "";
  animation.src = "/home/butterfly-intro.webp";
  button.append(animation);
  animation.decode().then(() => {
    if (!finished) timer = setTimeout(showLogo, 2460);
  }, showLogo);
})();
