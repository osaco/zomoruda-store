export function AppIntro() {
  // The launch script runs in document order, before the storefront can paint.
  return <>
    <div id="store-intro" />
    {/* eslint-disable-next-line @next/next/no-sync-scripts -- paint the intro before the following storefront markup */}
    <script src="/store-intro-v1.js" />
  </>;
}
