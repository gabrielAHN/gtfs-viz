import ThemeSwitcher from "@/components/ui/ThemeSwitcher"
import FileImporter from "./FileImporter"

import { DocsButton, GithubButton } from "@/components/contact"

// The quiet icon buttons in the landing page's corner.
const CORNER_BUTTON =
  "h-8 w-8 p-0 border-transparent bg-transparent text-muted-foreground hover:text-foreground [&_svg]:size-4"

// The landing page: a compact, centred panel (wordmark, one-line tagline, the import bar).
function Intro() {
  return (
    <div className="relative flex min-h-dvh w-full flex-col items-center justify-center overflow-y-auto px-4 pb-8 pt-14 text-center">
      <div className="absolute right-3 top-3 flex gap-1">
        <GithubButton className={CORNER_BUTTON} />
        <DocsButton className={CORNER_BUTTON} />
        <ThemeSwitcher className={CORNER_BUTTON} />
      </div>
      <div className="flex w-full max-w-md flex-col items-center gap-5">
        <div className="space-y-1">
          <h1 className="text-5xl font-bold leading-none tracking-tight">GTFS 🚉 Viz</h1>
          <p className="text-base text-muted-foreground">
            View, edit and validate GTFS feeds in your browser.
          </p>
        </div>
        <FileImporter />
      </div>
    </div>
  )
}

export default Intro
