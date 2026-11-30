// Run in the document head so the first paint does not depend on hydration or a second HTML page.
const startIntro = `
(() => {
  if (location.pathname !== "/" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  try {
    if (sessionStorage.getItem("zomoruda-intro")) return;
    sessionStorage.setItem("zomoruda-intro", "1");
  } catch { /* The current document can still play the intro. */ }

  const root = document.documentElement;
  root.dataset.zmLaunch = "flight";
  let timer;
  function finish() {
    clearTimeout(timer);
    delete root.dataset.zmLaunch;
    document.removeEventListener("click", skip, true);
  }
  function skip(event) {
    if (event.target.id === "zm-intro-skip") finish();
  }
  document.addEventListener("click", skip, true);
  const logo = new Image();
  logo.src = "/home/intro-logo.webp";
  function showLogo() {
    if (!root.dataset.zmLaunch) return;
    clearTimeout(timer);
    root.dataset.zmLaunch = "logo";
    timer = setTimeout(finish, 1400);
  }
  timer = setTimeout(showLogo, 5500);
  const butterfly = new Image();
  butterfly.src = "/home/butterfly-intro.webp";
  butterfly.decode().then(() => {
    if (root.dataset.zmLaunch !== "flight") return;
    clearTimeout(timer);
    root.dataset.zmLaunch = "playing";
    timer = setTimeout(showLogo, 2460);
  }, showLogo);
})();
`;

export function IntroHead() {
  return <>
    <style>{`
      #zm-intro-skip { display:none }
      html[data-zm-launch] { background:#1e1229 }
      html[data-zm-launch] body { visibility:hidden; background:transparent }
      html[data-zm-launch]::after { content:""; position:fixed; inset:0; z-index:2147483646;
        background:#1e1229 url("/home/intro-flight.webp") center / contain no-repeat; pointer-events:none }
      html[data-zm-launch="playing"]::after { background-image:url("/home/butterfly-intro.webp") }
      html[data-zm-launch="logo"]::after { background-image:url("/home/intro-logo.webp") }
      html[data-zm-launch] #zm-intro-skip { display:block; visibility:visible; position:fixed;
        inset:0; width:100%; height:100%; z-index:2147483647; background:transparent; border:0 }
    `}</style>
    <script dangerouslySetInnerHTML={{ __html: startIntro }} />
  </>;
}
