import { Button } from "@/components/ui/button"
import { BiBookOpen, BiLogoGithub } from "react-icons/bi"
import { isCliSession } from "@/lib/cli/isCliSession"
import { DOCS_URL } from "@/lib/links"

// `className` overrides the round icon button's size and colours (the landing page's corner).
export const GithubButton: React.FC<{ className?: string }> = ({ className }) => (
  <Button
    variant={"icon"}
    aria-label="GitHub"
    title="GitHub"
    className={className}
    onClick={() => window.open("https://github.com/gabrielAHN/gtfs-viz.git", "_blank")}
  >
    <BiLogoGithub aria-hidden="true" />
  </Button>
)

export const DocsButton: React.FC<{ className?: string }> = ({ className }) =>
  isCliSession() ? null : (
    <Button variant={"icon"} asChild className={className}>
      <a href={DOCS_URL} target="_blank" rel="noopener noreferrer" aria-label="Docs" title="Docs">
        <BiBookOpen />
      </a>
    </Button>
  )
