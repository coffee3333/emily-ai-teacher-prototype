/* PROTOTYPE (Team 2): a slide animation ("scene") made by Claude in the lesson builder.
 *
 * A scene is HTML + CSS only (usually one inline SVG with CSS keyframes). It is shown in an iframe
 * with an EMPTY sandbox (no scripts, no forms, no same-origin access) and a CSP that blocks every
 * request, so even a scene that slipped past the server's cleaning (backend builder/scene.py) can
 * only draw. Learners who prefer less motion see the last frame straight away. */
import { useMemo } from 'react'

const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"

function sceneDocument(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
body{display:flex;align-items:center;justify-content:center}
body>svg{display:block;width:100%;height:100%}
@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation-delay:0s!important;animation-duration:1ms!important;animation-iteration-count:1!important;transition:none!important}}
</style></head><body>${html}</body></html>`
}

export default function SceneFrame({ html, note, className = '' }: { html: string; note?: string; className?: string }) {
  const doc = useMemo(() => sceneDocument(html), [html])
  return (
    <figure className={`m-0 ${className}`}>
      <div className="relative w-full aspect-video overflow-hidden bg-field-sand/50">
        <iframe
          title={note || 'Slide animation'}
          sandbox=""
          srcDoc={doc}
          loading="lazy"
          className="absolute inset-0 w-full h-full border-0 pointer-events-none"
        />
      </div>
      {note && <figcaption className="sr-only">{note}</figcaption>}
    </figure>
  )
}
