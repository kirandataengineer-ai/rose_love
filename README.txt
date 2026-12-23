Rose of 117 Languages - offline website
========================================

HOW TO RUN ON YOUR PC
  1. Unzip this folder anywhere.
  2. Double-click  rose.html  (opens in Chrome, Edge or Firefox). That's it - no install, no server.

WHAT'S INSIDE
  rose.html        The complete website in ONE file: all code (three.js), styles, the 3D rose,
                   the 117-language data and the Space Grotesk font are embedded.
  source/          Full project source (Vite) if you want to edit it or host it on GitHub Pages.
                   See source/DEPLOY_GITHUB_PAGES.md.

NOTES
  * Internet: the native-script fonts (Tamil, Hindi, Korean, Arabic, Chinese ...) load from Google Fonts.
    Offline it still works; Windows/macOS draw those scripts with their built-in fonts instead.
  * Needs a browser with WebGL (any modern Chrome / Edge / Firefox / Safari). If the screen stays black,
    enable "Use graphics acceleration" in the browser settings.
  * Controls: skip intro, replay (Space), fullscreen (F), drag = rotate, scroll/pinch = zoom,
    type a language name to fly to it, Esc = overview.
  * Editing the source:  cd source && npm install && npm run dev   (needs Node.js 18+)
