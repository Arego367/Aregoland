// KZ Click-to-Inspect Bridge
// Sends data-chapter clicks + screenshots (async) to parent KZ window.
// Only active when running inside an iframe (KZ embed).

if (window.parent !== window) {
  document.addEventListener(
    'click',
    (e) => {
      const chapterEl = (e.target as Element).closest?.('[data-chapter]')
      if (!chapterEl) return

      const chapter = chapterEl.getAttribute('data-chapter')
      if (!chapter) return

      window.parent.postMessage({ type: 'kz-chapter-click', chapter }, '*')

      // Capture screenshot asynchronously — KZ decides whether to use it
      import('html2canvas')
        .then(({ default: html2canvas }) =>
          html2canvas(document.body, { logging: false, useCORS: true })
        )
        .then((canvas) => {
          window.parent.postMessage(
            { type: 'kz-screenshot', chapter, dataUrl: canvas.toDataURL('image/png') },
            '*',
          )
        })
        .catch(() => {/* ignore — screenshot is best-effort */})
    },
    true, // capture phase so portals / stopPropagation don't swallow it
  )
}
