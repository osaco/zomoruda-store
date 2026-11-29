export function AppIntro() {
  // The launch script runs in document order, before the storefront can paint.
  return <>
    <div id="store-intro" />
    <script src="/store-intro-v1.js" />
  </>;
}
