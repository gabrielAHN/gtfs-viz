import ThemeSwitcher from "@/components/ui/ThemeSwitcher"
import FileImporter from "./FileImporter"

import { DocsButton, GithubButton } from "@/components/contact"

// The quiet icon buttons (GitHub, Docs, theme) under the import block. Hover shows an edge; the
// text and background colours stay.
const ICON_BUTTON =
  "h-8 w-8 p-0 border border-transparent bg-transparent text-muted-foreground hover:border-muted-foreground/70 hover:bg-transparent hover:text-muted-foreground [&_svg]:size-4"

// The landing page: a compact, centred panel (wordmark, one-line tagline, the import bar, then the
// icon buttons in one centred row, close to the import controls).
function Intro() {
  return (
    <div className="flex min-h-dvh w-full flex-col items-center justify-center overflow-y-auto px-4 py-8 text-center">
      <div className="flex w-full max-w-md flex-col items-center gap-5">
        <div className="space-y-1">
          <h1 className="text-5xl font-bold leading-none tracking-tight">GTFS 🚉 Viz</h1>
          <p className="text-base text-muted-foreground">
            View, edit and validate GTFS feeds in your browser.
          </p>
        </div>
        <FileImporter />
        {/* After the import block (and its storage note) in the page and the Tab order; -mt-1
            brings it closer than the column's gap. */}
        <div className="-mt-1 flex justify-center gap-1" data-testid="landing-links">
          <GithubButton className={ICON_BUTTON} />
          <DocsButton className={ICON_BUTTON} />
          <ThemeSwitcher className={ICON_BUTTON} />
        </div>
      </div>
    </div>
  )
}

export default Intro
