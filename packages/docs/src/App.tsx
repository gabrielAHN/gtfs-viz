import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from "react"
import { BiLogoGithub, BiMoon, BiSun } from "react-icons/bi"
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bot,
  Check,
  ChevronRight,
  Cloud,
  Copy,
  FileText,
  List,
  Map as MapIcon,
  Menu,
  MessageSquare,
  Search,
  Sparkles,
  TrainFront,
  X,
} from "lucide-react"
import { useThemeContext } from "@/context/theme.client"
import {
  agentFile,
  agentPage,
  docsBase,
  functionsPath,
  githubRelease,
  hasReleases,
  groupFile,
  goals,
  intro,
  movedPagePath,
  pageFile,
  pagePath,
  partById,
  partFile,
  partPath,
  parts,
  pullRequest,
  releaseFile,
  releasePath,
  releasesFor,
  releasesPath,
  releaseSlug,
  repos,
  upcoming,
  upcomingFile,
  versionLabel,
} from "./content"
import type { Block, DocPage, Part, Release, Section } from "./content"
import { functionGroups, functions, internalCount } from "./functions"
import type { FunctionGroup, FunctionKind, GtfsFunction } from "./functions"
import {
  agentMarkdown,
  groupMarkdown,
  pageMarkdown,
  partMarkdown,
  releaseMarkdown,
  releasesMarkdown,
  upcomingMarkdown,
} from "./markdown"
import {
  releaseAnchor,
  releaseGroups,
  releaseNeighbours,
  searchDocs,
  searchEntries,
  sequence,
  sidebarItems,
  tabById,
  tabs,
} from "./navigation"
import type { NavLink, NavTab, SearchEntry, TabId } from "./navigation"
import { Link, navigate, useHash, usePathname } from "./router"

const goalIcons = [TrainFront, Bot, Cloud]

const siteName = "GTFS Tools"

type Route =
  | { kind: "home" }
  | { kind: "agents" }
  | { kind: "upcoming" }
  | { kind: "part"; part: Part }
  | { kind: "page"; part: Part; page: DocPage }
  | { kind: "group"; part: Part; group: FunctionGroup }
  | { kind: "releases"; part: Part }
  | { kind: "release"; part: Part; release: Release }
  | { kind: "missing" }

function resolve(pathname: string): Route {
  const segments = pathname
    .replace(/^\/docs\/?/, "")
    .split("/")
    .filter(Boolean)
  if (segments.length === 0) return { kind: "home" }
  if (segments[0] === "agents" && segments.length === 1) return { kind: "agents" }
  if (segments[0] === "upcoming" && segments.length === 1) return { kind: "upcoming" }
  const part = partById(segments[0])
  if (!part) return { kind: "missing" }
  if (segments.length === 1) return { kind: "part", part }
  if (segments[1] === "functions" && segments.length === 3) {
    const group = functionGroups.find((item) => item.id === segments[2])
    return group ? { kind: "group", part, group } : { kind: "missing" }
  }
  if (segments[1] === "releases") {
    if (!hasReleases(part.id)) return { kind: "missing" }
    if (segments.length === 2) return { kind: "releases", part }
    const release = releasesFor(part.id).find((item) => releaseSlug(item) === segments[2])
    return release && segments.length === 3
      ? { kind: "release", part, release }
      : { kind: "missing" }
  }
  const page = part.pages.find((item) => item.slug === segments[1])
  return page && segments.length === 2 ? { kind: "page", part, page } : { kind: "missing" }
}

function titleFor(route: Route) {
  switch (route.kind) {
    case "home":
      return `${siteName} Docs`
    case "agents":
      return `${agentPage.title} · ${siteName} Docs`
    case "upcoming":
      return `${upcoming.title} · ${siteName} Docs`
    case "part":
      return `${route.part.name} · ${siteName} Docs`
    case "page":
      return `${route.page.title} · ${route.part.name} · ${siteName} Docs`
    case "group":
      return `${route.group.title} · Functions · ${siteName} Docs`
    case "releases":
      return `${route.part.name} releases · ${siteName} Docs`
    case "release":
      return `${route.part.name} ${versionLabel(route.release)} · ${siteName} Docs`
    default:
      return `Not found · ${siteName} Docs`
  }
}

function tabFor(route: Route): TabId | undefined {
  if (route.kind === "agents") return "agents"
  if (route.kind === "upcoming") return "upcoming"
  if ("part" in route) return route.part.id
  return undefined
}

// ---------------------------------------------------------------------------------------------
// Shared styles. Hover never changes a text or background colour, so every state keeps the rest
// state's contrast. The hover cue is a border turning the accent, an underline (the accent, or the
// text's own colour on a filled button) or an arrow moving; each cue is at least 3:1.

const underline = "decoration-docs-accent decoration-2 underline-offset-4"
const card = "rounded-lg border bg-card text-card-foreground"
const linkCard = `group ${card} transition-colors hover:border-docs-accent`
const cardTitle = `${underline} group-hover:underline`
const arrow =
  "h-5 w-5 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5"
const quietButton =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-transparent px-2 text-sm text-muted-foreground hover:border-docs-accent [&_svg]:size-4 [&_svg]:shrink-0"
const outlineButton =
  "inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-2xl border border-input bg-background px-3 text-sm font-semibold text-foreground hover:border-docs-accent [&_svg]:size-4 [&_svg]:shrink-0"
const primaryButton = `inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-2xl bg-primary px-4 text-base font-bold text-primary-foreground decoration-current decoration-2 underline-offset-4 hover:underline dark:text-background [&_svg]:size-4 [&_svg]:shrink-0`
// Sidebar and menu sheet: the current page is a tinted box with bold full-contrast text, its left edge on the
// item column (no bar). The section in view below it is quieter: foreground text plus the accent segment of the
// guide line, which sits on the same left edge.
const currentPage = "bg-muted font-bold text-foreground"
const iconButton =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-input bg-background text-foreground hover:border-docs-accent [&_svg]:size-5"

function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((piece, index) =>
        piece.startsWith("**") ? (
          <strong key={index} className="font-bold">
            {piece.slice(2, -2)}
          </strong>
        ) : piece.startsWith("`") ? (
          <code key={index} className="break-words rounded bg-muted px-1 text-[0.95em]">
            {piece.slice(1, -1)}
          </code>
        ) : (
          <span key={index}>{piece}</span>
        ),
      )}
    </>
  )
}

function Tag({ children, tone = "outline" }: { children: ReactNode; tone?: "outline" | "muted" }) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-sm font-semibold leading-tight text-foreground ${tone === "muted" ? "border-transparent bg-muted" : "bg-transparent"}`}
    >
      {children}
    </span>
  )
}

function ExternalLink({ href, label, github }: { href: string; label: string; github?: boolean }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={outlineButton}>
      {github && <BiLogoGithub />}
      {label}
      <ArrowUpRight />
    </a>
  )
}

function CopyButton({ text, label, compact }: { text: string; label: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className={compact ? `${quietButton} w-8 justify-center bg-card px-0` : quietButton}
      aria-label={compact ? label : undefined}
      title={compact ? label : undefined}
      onClick={async () => {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}
    >
      {copied ? <Check /> : <Copy />}
      {!compact && (copied ? "Copied" : label)}
      <span className="sr-only" role="status">
        {copied ? "Copied" : ""}
      </span>
    </button>
  )
}

function MarkdownBar({ text, file }: { text: string; file: string }) {
  const href = `${docsBase}${file}`
  return (
    <div className="flex flex-wrap items-center gap-1">
      <a href={href} target="_blank" rel="noopener noreferrer" title={href} className={quietButton}>
        <FileText />
        Markdown
      </a>
      <CopyButton text={text} label="Copy markdown" />
    </div>
  )
}

function RepoLink({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={quietButton}>
      <BiLogoGithub />
      {href.replace("https://github.com/", "")}
    </a>
  )
}

function Breadcrumbs({ items }: { items: { label: string; to?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        {items.map((item, index) => (
          <li key={item.label} className="flex items-center gap-1">
            {index > 0 && <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
            {item.to ? (
              <Link to={item.to} className={`hover:underline ${underline}`}>
                {item.label}
              </Link>
            ) : (
              <span aria-current="page" className="text-foreground">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}

// ---------------------------------------------------------------------------------------------
// "On this page": the right column on wide screens, a disclosure under the title on narrow ones.

type TocItem = { id: string; title: string; depth: number }

const TocContext = createContext<{ items: TocItem[]; activeId?: string }>({ items: [] })

function TocList({ items, activeId }: { items: TocItem[]; activeId?: string }) {
  const nested = items.some((item) => item.depth > 0)
  return (
    <ul className="space-y-0.5 border-l">
      {items.map((item) => {
        const active = item.id === activeId
        return (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              aria-current={active ? "location" : undefined}
              className={`-ml-px block break-words border-l-2 py-1 pr-2 leading-snug hover:underline ${underline} ${item.depth > 0 ? "pl-6" : "pl-3"} ${active ? "border-docs-accent font-semibold text-foreground" : `border-transparent ${nested && item.depth === 0 ? "font-semibold text-foreground" : "text-muted-foreground"}`}`}
            >
              {item.title}
            </a>
          </li>
        )
      })}
    </ul>
  )
}

function OnThisPage() {
  const { items, activeId } = useContext(TocContext)
  if (items.length < 2) return null
  return (
    <nav aria-label="On this page" className="text-[0.95rem]">
      <p className="mb-2 font-bold text-foreground">On this page</p>
      <TocList items={items} activeId={activeId} />
    </nav>
  )
}

function MobileToc() {
  const { items, activeId } = useContext(TocContext)
  if (items.length < 2) return null
  return (
    <details className={`group/toc ${card} xl:hidden`}>
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-2 font-semibold [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="h-4 w-4 text-muted-foreground motion-safe:transition-transform group-open/toc:rotate-90"
          aria-hidden="true"
        />
        On this page
      </summary>
      <div className="border-t px-4 py-3 text-base">
        <TocList items={items} activeId={activeId} />
      </div>
    </details>
  )
}

function tocFor(route: Route): TocItem[] {
  const fromSections = (sections: Section[]) =>
    sections.flatMap((section) => [
      { id: section.id, title: section.title, depth: 0 },
      ...(section.sub ?? []).map((child) => ({ id: child.id, title: child.title, depth: 1 })),
    ])
  switch (route.kind) {
    case "part":
      return [
        { id: "what-it-does", title: "What it does", depth: 0 },
        { id: "pages", title: "Pages", depth: 0 },
      ]
    case "page":
      return fromSections(route.page.sections)
    case "agents":
      return fromSections(agentPage.sections)
    case "releases":
      return releaseGroups(route.part.id).map((group) => ({
        id: group.id,
        title: group.label,
        depth: 0,
      }))
    case "upcoming":
      return upcoming.features.map((feature) => ({
        id: feature.id,
        title: feature.title,
        depth: 0,
      }))
    case "group": {
      const list = inGroup(route.group)
      if (route.group.categories.length < 2)
        return list.map((fn) => ({ id: fn.name, title: fn.name, depth: 0 }))
      return route.group.categories.flatMap((category) => [
        { id: `category-${category.id}`, title: category.title, depth: 0 },
        ...list
          .filter((fn) => fn.category === category.id)
          .map((fn) => ({ id: fn.name, title: fn.name, depth: 1 })),
      ])
    }
    default:
      return []
  }
}

// The heading whose top has passed under the sticky header; the last one once the page bottoms out.
function useScrollSpy(key: string) {
  const [active, setActive] = useState<string | undefined>(key.split("|")[0] || undefined)
  useEffect(() => {
    const ids = key ? key.split("|") : []
    if (ids.length === 0) {
      setActive(undefined)
      return
    }
    let frame = 0
    const update = () => {
      frame = 0
      const offset = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0
      const atBottom =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2
      let current = ids[0]
      for (const id of ids) {
        const element = document.getElementById(id)
        if (!element) continue
        const top = element.getBoundingClientRect().top
        if (top <= offset + 8 || (atBottom && top < window.innerHeight)) current = id
      }
      setActive(current)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule)
    window.addEventListener("hashchange", schedule)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
      window.removeEventListener("hashchange", schedule)
    }
  }, [key])
  return active
}

function PageHeader({
  crumbs,
  title,
  subtitle,
  actions,
  note,
}: {
  crumbs: { label: string; to?: string }[]
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  note?: ReactNode
}) {
  return (
    <header className="space-y-3">
      <Breadcrumbs items={crumbs} />
      <h1 className="text-balance text-4xl font-bold leading-tight sm:text-[2.75rem]">{title}</h1>
      {subtitle && <p className="text-pretty text-xl text-muted-foreground">{subtitle}</p>}
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      {note && <p className="text-base text-muted-foreground">{note}</p>}
      <MobileToc />
    </header>
  )
}

function CodeBlock({ code }: { code: string }) {
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg border bg-card py-2.5 pl-4 pr-12 text-base leading-relaxed">
        <code>{code}</code>
      </pre>
      <div className="absolute right-1.5 top-1.5">
        <CopyButton text={code} label="Copy code" compact />
      </div>
    </div>
  )
}

function BlockView({ block }: { block: Block }) {
  switch (block.type) {
    case "text":
      return (
        <p className="text-lg leading-relaxed">
          <Inline text={block.text} />
        </p>
      )
    case "list":
      return (
        <ul className="list-disc space-y-1.5 pl-6 text-lg leading-relaxed marker:text-muted-foreground">
          {block.items.map((item) => (
            <li key={item}>
              <Inline text={item} />
            </li>
          ))}
        </ul>
      )
    case "code":
      return <CodeBlock code={block.code} />
    case "steps":
      return (
        <ol className="space-y-4">
          {block.items.map((step, index) => (
            <li key={step.title} className="grid grid-cols-[2rem_1fr] gap-x-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-full border bg-card font-bold">
                {index + 1}
              </span>
              <div className="min-w-0 space-y-2">
                <p className="text-lg leading-relaxed">
                  <strong className="font-bold">{step.title}</strong>
                  {step.body && (
                    <>
                      {" · "}
                      <Inline text={step.body} />
                    </>
                  )}
                </p>
                {step.code && <CodeBlock code={step.code} />}
              </div>
            </li>
          ))}
        </ol>
      )
    case "cards":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {block.items.map((item) => {
            const body = (
              <>
                <p className="flex items-center justify-between gap-2 text-lg font-bold">
                  <span className={item.href ? cardTitle : undefined}>{item.title}</span>
                  {item.href && <ArrowRight className={arrow} aria-hidden="true" />}
                </p>
                <p className="mt-1 break-words text-base text-muted-foreground">
                  <Inline text={item.body} />
                </p>
              </>
            )
            return item.href ? (
              <Link key={item.title} to={item.href} className={`${linkCard} block p-4`}>
                {body}
              </Link>
            ) : (
              <div key={item.title} className={`${card} p-4`}>
                {body}
              </div>
            )
          })}
        </div>
      )
    case "table":
      return (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-left text-base">
            <thead className="bg-muted">
              <tr>
                {block.head.map((cell) => (
                  <th key={cell} scope="col" className="px-4 py-2 font-bold">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row) => (
                <tr key={row.join("|")} className="border-t align-top">
                  {row.map((cell, index) => (
                    <td
                      key={index}
                      className={`px-4 py-2 ${index === 0 ? "whitespace-nowrap font-bold" : ""}`}
                    >
                      <Inline text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
  }
}

// Released: the app's primary fill with dark text in both themes (the theme's light text is
// about 3.4:1 on dark mode's teal). In review: an outline in the page's text colour.
function StatusBadge({ release }: { release: Release }) {
  return release.status === "Released" ? (
    <span className="inline-flex items-center whitespace-nowrap rounded-full bg-primary px-2 py-0.5 text-sm font-semibold leading-tight text-primary-foreground dark:text-background">
      {release.status}
    </span>
  ) : (
    <span className="inline-flex items-center whitespace-nowrap rounded-full border border-docs-accent px-2 py-0.5 text-sm font-semibold leading-tight text-foreground">
      {release.status}
    </span>
  )
}

// One line per release on the releases page: version, date, then the title (with "In review" when it is not out
// yet), in fixed columns so the date sits next to the title and versions and dates line up down the list. A long
// title wraps in its own column. The row's anchor is the release's URL slug.
function ReleaseRow({ release }: { release: Release }) {
  return (
    <li
      id={releaseAnchor(release)}
      className="[&:target]:shadow-[inset_3px_0_0_hsl(var(--docs-accent))]"
    >
      <Link
        to={releasePath(release)}
        className="group grid grid-cols-[4.5rem_6.5rem_minmax(0,1fr)] items-baseline gap-x-3 px-4 py-1.5 text-base leading-6"
      >
        <span className={`font-bold tabular-nums ${cardTitle}`}>{versionLabel(release)}</span>
        <span className="tabular-nums text-muted-foreground">{release.date}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {release.title}
          {release.status !== "Released" && <StatusBadge release={release} />}
        </span>
      </Link>
    </li>
  )
}

function NeighbourLinks({
  label,
  previous,
  next,
  previousLabel,
  nextLabel,
  footer,
}: {
  label: string
  previous?: { to: string; label: string }
  next?: { to: string; label: string }
  previousLabel: string
  nextLabel: string
  footer?: ReactNode
}) {
  if (!previous && !next && !footer) return null
  return (
    <nav className="grid gap-3 border-t pt-8 sm:grid-cols-2" aria-label={label}>
      {previous ? (
        <Link to={previous.to} className={`${linkCard} flex items-center gap-3 px-4 py-3`}>
          <ArrowLeft
            className="h-5 w-5 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:group-hover:-translate-x-0.5"
            aria-hidden="true"
          />
          <span className="min-w-0">
            <span className="block text-sm text-muted-foreground">{previousLabel}</span>
            <span className={`text-lg font-bold ${cardTitle}`}>{previous.label}</span>
          </span>
        </Link>
      ) : (
        <span className="hidden sm:block" />
      )}
      {next && (
        <Link
          to={next.to}
          className={`${linkCard} flex items-center justify-end gap-3 px-4 py-3 text-right`}
        >
          <span className="min-w-0">
            <span className="block text-sm text-muted-foreground">{nextLabel}</span>
            <span className={`text-lg font-bold ${cardTitle}`}>{next.label}</span>
          </span>
          <ArrowRight className={arrow} aria-hidden="true" />
        </Link>
      )}
      {footer && <div className="flex justify-center sm:col-span-2">{footer}</div>}
    </nav>
  )
}

function PageNav({ part, current }: { part: Part; current: string }) {
  const items = sequence(part)
  const index = items.findIndex((item) => item.to === current)
  return (
    <NeighbourLinks
      label="Page navigation"
      previous={index > 0 ? items[index - 1] : undefined}
      next={index >= 0 ? items[index + 1] : undefined}
      previousLabel="Previous"
      nextLabel="Next"
    />
  )
}

// ---------------------------------------------------------------------------------------------
// Pages

function ProductCard({ part }: { part: Part }) {
  return (
    <div className={`${linkCard} relative flex flex-col gap-3 p-5`}>
      <div>
        <h3 className="text-2xl font-bold">
          <Link
            to={partPath(part.id)}
            className={`${cardTitle} after:absolute after:inset-0 after:rounded-lg after:content-['']`}
          >
            {part.name}
          </Link>
        </h3>
        <p className="font-semibold text-muted-foreground">{part.tagline}</p>
      </div>
      <p className="text-base leading-relaxed">
        <Inline text={part.summary} />
      </p>
      <p className="text-sm text-muted-foreground">
        Pages:{" "}
        {[
          ...part.pages.map((page) => page.title),
          ...(hasReleases(part.id) ? ["Releases"] : []),
        ].join(" · ")}
      </p>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="inline-flex items-center gap-1.5 font-semibold" aria-hidden="true">
          Read the docs
          <ArrowRight className={arrow} />
        </span>
        <span className="relative z-10">
          <RepoLink href={part.repo} />
        </span>
      </div>
    </div>
  )
}

function HomePage() {
  const more = [
    { tab: tabById("agents")!, icon: Bot, title: agentPage.title, body: agentPage.summary },
    { tab: tabById("upcoming")!, icon: MapIcon, title: upcoming.title, body: upcoming.summary },
  ]
  return (
    <div className="mx-auto max-w-6xl space-y-12">
      <header className="max-w-3xl space-y-4 pt-2">
        <h1 className="text-4xl font-bold leading-tight sm:text-5xl">GTFS 🚉 Tools</h1>
        <p className="text-pretty text-xl leading-relaxed">{intro}</p>
        <div className="flex flex-wrap gap-2">
          <a href={repos.app} className={primaryButton}>
            Open GTFS Viz
            <ArrowUpRight />
          </a>
        </div>
      </header>

      <section aria-labelledby="projects" className="space-y-4">
        <h2 id="projects" className="text-2xl font-bold">
          Projects
        </h2>
        <div className="grid gap-4 md:grid-cols-3">
          {parts.map((part) => (
            <ProductCard key={part.id} part={part} />
          ))}
        </div>
        <div className="grid gap-4 pt-2 md:grid-cols-2">
          {more.map(({ tab, icon: Icon, title, body }) => (
            <Link key={tab.id} to={tab.to} className={`${linkCard} flex items-start gap-3 p-4`}>
              <Icon className="mt-1 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-muted-foreground">
                  {tab.label}
                </span>
                <span className={`text-lg font-bold ${cardTitle}`}>{title}</span>
                <span className="mt-0.5 block text-base text-muted-foreground">
                  <Inline text={body} />
                </span>
              </span>
              <ArrowRight className={`${arrow} mt-1`} aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="goal" className="space-y-4">
        <div>
          <h2 id="goal" className="text-2xl font-bold">
            Goal
          </h2>
          <p className="text-lg text-muted-foreground">
            Make GTFS data easy to work with for operators, AI agents and cloud pipelines alike.
          </p>
        </div>
        <div className="grid gap-6 md:grid-cols-3">
          {goals.map((goal, index) => {
            const Icon = goalIcons[index]
            return (
              <div key={goal.title} className="space-y-1">
                <h3 className="flex items-center gap-2 text-xl font-bold">
                  <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  {goal.title}
                </h3>
                <p className="text-base leading-relaxed">{goal.body}</p>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}

function PartPage({ part }: { part: Part }) {
  const pages = sequence(part).filter(
    (item) =>
      item.to !== partPath(part.id) &&
      (item.to === functionsPath() || !item.to.startsWith(functionsPath())),
  )
  return (
    <div className="space-y-10">
      <PageHeader
        crumbs={[{ label: "Docs", to: docsBase }, { label: part.name }]}
        title={part.name}
        subtitle={<Inline text={part.summary} />}
        actions={
          <>
            <RepoLink href={part.repo} />
            <MarkdownBar text={partMarkdown(part)} file={partFile(part.id)} />
          </>
        }
      />
      <section id="what-it-does" className="space-y-3">
        <h2 className="text-[1.75rem] font-bold leading-tight">What it does</h2>
        <ul className="list-disc space-y-1.5 pl-6 text-lg leading-relaxed marker:text-muted-foreground">
          {part.does.map((item) => (
            <li key={item}>
              <Inline text={item} />
            </li>
          ))}
        </ul>
      </section>
      <section id="pages" className="space-y-3">
        <h2 className="text-[1.75rem] font-bold leading-tight">Pages</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {pages.map((item) => {
            const page = part.pages.find((entry) => pagePath(part.id, entry.slug) === item.to)
            return (
              <Link key={item.to} to={item.to} className={`${linkCard} flex flex-col gap-1 p-4`}>
                <span className="flex items-center justify-between gap-2 text-lg font-bold">
                  <span className={cardTitle}>{item.label}</span>
                  <ArrowRight className={arrow} aria-hidden="true" />
                </span>
                <span className="text-base text-muted-foreground">
                  <Inline
                    text={page?.summary ?? `Every ${part.name} release, each on its own page.`}
                  />
                </span>
              </Link>
            )
          })}
        </div>
      </section>
      <PageNav part={part} current={partPath(part.id)} />
    </div>
  )
}

const kindLabel: Record<FunctionKind, string> = {
  pragma: "Pragma",
  scalar: "Scalar",
  table: "Table",
}

function FunctionRow({ fn, open }: { fn: GtfsFunction; open: boolean }) {
  const tags = (
    <>
      {fn.usedByViz && <Tag tone="muted">GTFS Viz</Tag>}
      <Tag>{kindLabel[fn.kind]}</Tag>
    </>
  )
  return (
    <details
      id={fn.name}
      open={open}
      className={`group/fn ${card} transition-colors open:border-docs-accent/60`}
    >
      <summary className="group/sum flex cursor-pointer list-none items-start gap-3 rounded-lg px-4 py-3 [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="mt-1.5 h-4 w-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-open/fn:rotate-90"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1">
          <code className={`break-all text-lg font-bold ${underline} group-hover/sum:underline`}>
            {fn.name}
          </code>
          <span className="block text-base text-muted-foreground">
            <Inline text={fn.description} />
          </span>
          {/* Narrow screens: tags under the description, so it keeps the row's full width. */}
          <span className="mt-1.5 flex flex-wrap gap-1 sm:hidden">{tags}</span>
        </span>
        <span className="mt-1 hidden shrink-0 flex-wrap justify-end gap-1 sm:flex">{tags}</span>
      </summary>
      <div className="space-y-3 border-t px-4 py-3">
        <p className="text-lg">
          <code className="break-all rounded bg-muted px-1">{fn.signature}</code>
        </p>
        <CodeBlock code={fn.example} />
        {fn.kind !== "scalar" && fn.returns.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-muted-foreground">Returns</span>
            {fn.returns.map((column) => (
              <code key={column} className="rounded bg-muted px-1">
                {column}
              </code>
            ))}
          </div>
        )}
        {fn.kind === "scalar" && (
          <p className="text-lg">
            <span className="text-muted-foreground">Result </span>
            <code className="rounded bg-muted px-1">{fn.returns[0]}</code>
          </p>
        )}
        {fn.note && (
          <p className="text-lg text-muted-foreground">
            <Inline text={fn.note} />
          </p>
        )}
      </div>
    </details>
  )
}

const groupOf = (fn: GtfsFunction) => functionGroups.find((group) => group.id === fn.group)!
const inGroup = (group: FunctionGroup) => functions.filter((fn) => fn.group === group.id)

function FunctionSearch() {
  const [query, setQuery] = useState("")
  const needle = query.trim().toLowerCase()
  const matches = needle
    ? functions.filter(
        (fn) =>
          fn.name.toLowerCase().includes(needle) || fn.description.toLowerCase().includes(needle),
      )
    : []
  return (
    <div className="space-y-2">
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={`Search ${functions.length} functions`}
        aria-label="Search functions"
        className="h-10 w-full rounded-md border border-input bg-background px-3 text-lg placeholder:text-muted-foreground hover:border-docs-accent sm:w-80"
      />
      {needle && (
        <ul className="space-y-0.5">
          {matches.length === 0 && (
            <li className="text-lg text-muted-foreground">No functions match “{query}”.</li>
          )}
          {matches.map((fn) => (
            <li key={fn.name}>
              <Link
                to={`${functionsPath(fn.group)}#${fn.name}`}
                className="group flex flex-wrap items-baseline gap-2 rounded-md px-2 py-1"
              >
                <code className={`font-bold ${cardTitle}`}>{fn.name}</code>
                <span className="text-sm text-muted-foreground">{groupOf(fn).title}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function FunctionsOverview() {
  return (
    <div className="space-y-5">
      <FunctionSearch />
      <div className="grid gap-3 sm:grid-cols-2">
        {functionGroups.map((group) => (
          <div key={group.id} className={`${card} flex flex-col gap-2 p-4`}>
            <Link
              to={functionsPath(group.id)}
              className="group flex items-center justify-between gap-2 text-xl font-bold"
            >
              <span>
                <span className={cardTitle}>{group.title}</span>{" "}
                <span className="text-base font-normal text-muted-foreground">
                  {inGroup(group).length}
                </span>
              </span>
              <ArrowRight className={arrow} aria-hidden="true" />
            </Link>
            <p className="text-base text-muted-foreground">
              <Inline text={group.body} />
            </p>
            {group.categories.length > 1 && (
              <div className="mt-auto flex flex-wrap gap-1.5">
                {group.categories.map((category) => (
                  <Link
                    key={category.id}
                    to={`${functionsPath(group.id)}#category-${category.id}`}
                    className="rounded-2xl border border-input bg-background px-2.5 py-0.5 text-sm text-foreground hover:border-docs-accent"
                  >
                    {category.title}
                  </Link>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="text-base text-muted-foreground">
        {internalCount} more functions are internal: caches, map bounds and filter menus for GTFS
        Viz's maps, helpers behind other functions, and the validator's internal steps (the{" "}
        <code>gtfs_validate_rules_*</code>, <code>gtfs_vc_*</code>, <code>gtfs_vr_*</code> and other{" "}
        <code>gtfs_validation_*</code> macros). They are not covered here.
      </p>
    </div>
  )
}

const currentHash = () => decodeURIComponent(window.location.hash.slice(1))

function FunctionGroupView({ group }: { group: FunctionGroup }) {
  const [hash, setHash] = useState(currentHash)
  useEffect(() => {
    const onHash = () => setHash(currentHash())
    window.addEventListener("hashchange", onHash)
    return () => window.removeEventListener("hashchange", onHash)
  }, [])
  useEffect(() => {
    if (hash) document.getElementById(hash)?.scrollIntoView()
  }, [hash])
  const list = inGroup(group)
  const multiple = group.categories.length > 1
  return (
    <div className="space-y-10">
      {group.categories.map((category) => {
        const rows = list.filter((fn) => fn.category === category.id)
        return (
          <section key={category.id} id={`category-${category.id}`} className="space-y-2">
            {multiple && (
              <div className="pb-1">
                <h2 className="text-[1.75rem] font-bold leading-tight">
                  {category.title}{" "}
                  <span className="text-xl font-normal text-muted-foreground">{rows.length}</span>
                </h2>
                <p className="text-lg text-muted-foreground">
                  <Inline text={category.body} />
                </p>
              </div>
            )}
            {rows.map((fn) => (
              <FunctionRow key={fn.name} fn={fn} open={hash === fn.name} />
            ))}
          </section>
        )
      })}
    </div>
  )
}

function FunctionGroupPage({ part, group }: { part: Part; group: FunctionGroup }) {
  const functionsPage = part.pages.find((page) => page.slug === "functions")!
  return (
    <div className="space-y-10">
      <PageHeader
        crumbs={[
          { label: "Docs", to: docsBase },
          { label: part.name, to: partPath(part.id) },
          { label: functionsPage.title, to: functionsPath() },
          { label: group.title },
        ]}
        title={group.title}
        subtitle={<Inline text={group.body} />}
        actions={<MarkdownBar text={groupMarkdown(group)} file={groupFile(group.id)} />}
      />
      <FunctionGroupView group={group} />
      <PageNav part={part} current={functionsPath(group.id)} />
    </div>
  )
}

function SectionView({ section, depth }: { section: Section; depth: number }) {
  const Heading = depth === 0 ? "h2" : "h3"
  return (
    <section id={section.id} className={depth === 0 ? "space-y-4" : "space-y-3"}>
      <Heading
        className={
          depth === 0
            ? "text-balance text-[1.75rem] font-bold leading-tight"
            : "text-balance text-xl font-bold leading-snug"
        }
      >
        {section.title}
      </Heading>
      {section.blocks.map((block, index) => (
        <BlockView key={index} block={block} />
      ))}
      {section.sub && (
        <div className="space-y-8 pt-2">
          {section.sub.map((child) => (
            <SectionView key={child.id} section={child} depth={depth + 1} />
          ))}
        </div>
      )}
    </section>
  )
}

function Sections({ page }: { page: DocPage }) {
  return (
    <div className="space-y-12">
      {page.sections.map((section) => (
        <SectionView key={section.id} section={section} depth={0} />
      ))}
    </div>
  )
}

function DocPageView({ part, page }: { part: Part; page: DocPage }) {
  return (
    <div className="space-y-10">
      <PageHeader
        crumbs={[
          { label: "Docs", to: docsBase },
          { label: part.name, to: partPath(part.id) },
          { label: page.title },
        ]}
        title={page.title}
        subtitle={<Inline text={page.summary} />}
        actions={
          <MarkdownBar text={pageMarkdown(part, page)} file={pageFile(part.id, page.slug)} />
        }
      />
      {page.slug === "functions" && <FunctionsOverview />}
      <Sections page={page} />
      <PageNav part={part} current={pagePath(part.id, page.slug)} />
    </div>
  )
}

function ReleasesPage({ part }: { part: Part }) {
  const hash = useHash()
  const groups = releaseGroups(part.id)
  // An old link to a release's row (#v1.5.4) or a group (#minor-1.5) lands on it.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [hash])
  return (
    <div className="space-y-10">
      <PageHeader
        crumbs={[
          { label: "Docs", to: docsBase },
          { label: part.name, to: partPath(part.id) },
          { label: "Releases" },
        ]}
        title={`${part.name} releases`}
        subtitle="Each release has its own page with its highlights and the pull request it shipped in."
        actions={<MarkdownBar text={releasesMarkdown(part)} file={`${part.id}/releases.md`} />}
        note={`${releasesFor(part.id).length} releases, newest first, grouped by minor version. All are released unless marked In review.`}
      />
      <div className="space-y-6">
        {groups.map((group) => (
          <section key={group.id} id={group.id} className="space-y-2">
            <h2 className="flex items-baseline gap-3 text-2xl font-bold leading-tight">
              {group.label}
              <span className="text-base font-normal text-muted-foreground">
                {group.releases.length === 1 ? "1 release" : `${group.releases.length} releases`}
              </span>
            </h2>
            <ol className={`${card} divide-y`}>
              {group.releases.map((release) => (
                <ReleaseRow key={release.version} release={release} />
              ))}
            </ol>
          </section>
        ))}
      </div>
      <PageNav part={part} current={releasesPath(part.id)} />
    </div>
  )
}

function ReleasePage({ part, release }: { part: Part; release: Release }) {
  const { older, newer } = releaseNeighbours(release)
  const count = releasesFor(part.id).length
  const pr = pullRequest(release)
  const tag = githubRelease(release)
  const link = (item?: Release) =>
    item && { to: releasePath(item), label: `${versionLabel(item)}: ${item.title}` }
  return (
    <div className="space-y-10">
      <PageHeader
        crumbs={[
          { label: "Docs", to: docsBase },
          { label: part.name, to: partPath(part.id) },
          { label: "Releases", to: releasesPath(part.id) },
          { label: versionLabel(release) },
        ]}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {versionLabel(release)}
            <StatusBadge release={release} />
          </span>
        }
        subtitle={`${release.title} · ${release.date}`}
        actions={
          <>
            {pr && <ExternalLink href={pr.href} label={pr.label} github />}
            {tag && <ExternalLink href={tag} label="GitHub release" github />}
            <MarkdownBar text={releaseMarkdown(release)} file={releaseFile(release)} />
          </>
        }
      />
      <section className="space-y-3">
        <h2 className="text-[1.75rem] font-bold leading-tight">Highlights</h2>
        <ul className="space-y-3">
          {release.highlights.map((item) => (
            <li key={item.text} className="flex items-start gap-3 text-lg leading-relaxed">
              <span className="mt-0.5 w-20 shrink-0 sm:w-24">
                <Tag>{item.area}</Tag>
              </span>
              <span>
                <Inline text={item.text} />
              </span>
            </li>
          ))}
        </ul>
      </section>
      <NeighbourLinks
        label="Release navigation"
        previous={link(older)}
        next={link(newer)}
        previousLabel="Older"
        nextLabel="Newer"
        footer={
          <Link to={releasesPath(part.id)} className={outlineButton}>
            <List aria-hidden="true" />
            All releases ({count})
          </Link>
        }
      />
    </div>
  )
}

function AgentsPage() {
  return (
    <div className="space-y-10">
      <PageHeader
        crumbs={[{ label: "Docs", to: docsBase }, { label: agentPage.title }]}
        title={agentPage.title}
        subtitle={<Inline text={agentPage.summary} />}
        actions={<MarkdownBar text={agentMarkdown()} file={agentFile} />}
      />
      <Sections page={agentPage} />
    </div>
  )
}

function UpcomingPage() {
  return (
    <div className="space-y-10">
      <PageHeader
        crumbs={[{ label: "Docs", to: docsBase }, { label: upcoming.title }]}
        title={upcoming.title}
        subtitle={upcoming.summary}
        actions={<MarkdownBar text={upcomingMarkdown()} file={upcomingFile} />}
      />
      <div className="space-y-3">
        {upcoming.features.map((feature) => (
          <section
            key={feature.id}
            id={feature.id}
            className={`${card} flex flex-col-reverse items-start gap-2 p-5 sm:flex-row sm:justify-between sm:gap-4`}
          >
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 text-xl font-bold">
                <Sparkles className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                {feature.title}
              </h2>
              <p className="mt-1 text-lg text-muted-foreground">{feature.description}</p>
            </div>
            <Tag tone="muted">{feature.category}</Tag>
          </section>
        ))}
      </div>
      <section className={`${card} space-y-3 p-5 text-center`}>
        <p className="text-lg text-muted-foreground">{upcoming.ideas}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <a
            href={upcoming.discussions}
            target="_blank"
            rel="noopener noreferrer"
            className={primaryButton}
          >
            <MessageSquare />
            Share Your Ideas
          </a>
          <a
            href={upcoming.issues}
            target="_blank"
            rel="noopener noreferrer"
            className={`${outlineButton} h-10 px-4 text-base`}
          >
            <BiLogoGithub />
            Report Bug
          </a>
        </div>
      </section>
    </div>
  )
}

function MissingPage() {
  return (
    <div className="space-y-4 py-16 text-center">
      <h1 className="text-4xl font-bold">Page not found</h1>
      <p className="text-lg text-muted-foreground">
        Pick a product above, or search the docs with <kbd className="font-bold">/</kbd>.
      </p>
      <Link to={docsBase} className={primaryButton}>
        Back to the docs
      </Link>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Navigation chrome: header with product tabs, the product's sidebar, the mobile sheet, search.

function ThemeToggle() {
  const { theme, toggleTheme } = useThemeContext()
  const label = `Switch to ${theme === "dark" ? "light" : "dark"} mode`
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className={iconButton}
    >
      {theme === "dark" ? <BiMoon aria-hidden="true" /> : <BiSun aria-hidden="true" />}
    </button>
  )
}

function TabLinks({
  active,
  layout,
  onSelect,
}: {
  active?: TabId
  layout: "bar" | "row" | "list"
  onSelect?: () => void
}) {
  const products = tabs.filter((tab) => tab.id !== "agents" && tab.id !== "upcoming")
  const extra = tabs.filter((tab) => tab.id === "agents" || tab.id === "upcoming")
  const item = (tab: NavTab) => {
    const current = tab.id === active
    const className =
      layout === "list"
        ? `block rounded-md px-3 py-1.5 text-base hover:underline ${underline} ${current ? currentPage : "text-foreground"}`
        : `relative inline-flex shrink-0 items-center whitespace-nowrap px-3 text-base after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:content-[''] hover:underline ${underline} ${layout === "bar" ? "h-14" : "h-11"} ${current ? "font-bold text-foreground after:bg-docs-accent" : "text-muted-foreground"}`
    return (
      <Link
        key={tab.id}
        to={tab.to}
        onSelect={onSelect}
        aria-current={current ? "page" : undefined}
        className={className}
      >
        {tab.label}
      </Link>
    )
  }
  if (layout === "list") {
    return (
      <div className="space-y-0.5">
        {products.map(item)}
        <div className="my-2 border-t" />
        {extra.map(item)}
      </div>
    )
  }
  return (
    <>
      {products.map(item)}
      <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 self-center bg-border" />
      {extra.map(item)}
    </>
  )
}

// Edge fades say the row scrolls: a side fades while more tabs lie beyond it. A mask, so it fades to whatever
// the header's background is in either theme.
const fadeWidth = 40
function rowMask(left: boolean, right: boolean) {
  if (!left && !right) return undefined
  const start = left ? `transparent 0, #000 ${fadeWidth}px` : "#000 0"
  const end = right ? `#000 calc(100% - ${fadeWidth}px), transparent 100%` : "#000 100%"
  const image = `linear-gradient(to right, ${start}, ${end})`
  return { maskImage: image, WebkitMaskImage: image }
}

function MobileTabRow({ active }: { active?: TabId }) {
  const row = useRef<HTMLElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  // The current tab scrolls fully into view (clear of the fades) on load and on every tab change.
  useEffect(() => {
    const box = row.current
    const item = box?.querySelector<HTMLElement>("[aria-current=page]")
    if (!box || !item) return
    const left =
      item.getBoundingClientRect().left - box.getBoundingClientRect().left + box.scrollLeft
    const right = left + item.offsetWidth
    if (left - fadeWidth < box.scrollLeft) box.scrollLeft = Math.max(0, left - fadeWidth)
    else if (right + fadeWidth > box.scrollLeft + box.clientWidth)
      box.scrollLeft = right + fadeWidth - box.clientWidth
  }, [active])
  useEffect(() => {
    const box = row.current
    if (!box) return
    const update = () => {
      const max = box.scrollWidth - box.clientWidth
      setEdges({ left: box.scrollLeft > 1, right: box.scrollLeft < max - 1 })
    }
    update()
    box.addEventListener("scroll", update, { passive: true })
    window.addEventListener("resize", update)
    return () => {
      box.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
    }
  }, [active])
  return (
    <div className="border-t lg:hidden">
      <nav
        ref={row}
        aria-label="Products"
        data-fade-left={edges.left || undefined}
        data-fade-right={edges.right || undefined}
        style={rowMask(edges.left, edges.right)}
        className="flex overflow-x-auto overscroll-x-contain px-1 [scrollbar-width:none]"
      >
        <TabLinks active={active} layout="row" />
      </nav>
    </div>
  )
}

function SideNav({
  tab,
  current,
  activeId,
  onSelect,
}: {
  tab: NavTab
  current: string
  activeId?: string
  onSelect?: () => void
}) {
  const childActive = (link: NavLink) => {
    const [base, id] = link.to.split("#")
    return id ? base === current && id === activeId : link.to === current
  }
  const all = sidebarItems(tab, current)
  const overview = all[0]?.to === tab.to && all[0].label === "Overview"
  const items = overview ? all.slice(1) : all
  const onOverview = overview && current === tab.to
  return (
    <nav aria-label={`${tab.label} pages`}>
      {overview ? (
        <Link
          to={tab.to}
          onSelect={onSelect}
          aria-current={onOverview ? "page" : undefined}
          className={`group block rounded-md px-3 py-2 ${onOverview ? "bg-muted" : ""}`}
        >
          <span className={`block text-lg font-bold text-foreground ${cardTitle}`}>
            {tab.label}
          </span>
          <span className="block text-sm text-muted-foreground">
            Overview{tab.tagline ? ` · ${tab.tagline}` : ""}
          </span>
        </Link>
      ) : (
        <p className="px-3 py-2 text-lg font-bold text-foreground">{tab.label}</p>
      )}
      <ul className="mt-3 space-y-1">
        {items.map((item) => {
          const active = item.to === current
          const within = !active && current.startsWith(item.to) && item.to !== tab.to
          return (
            <li key={item.to}>
              <Link
                to={item.to}
                onSelect={onSelect}
                aria-current={active ? "page" : undefined}
                className={`block rounded-md px-3 py-1.5 text-base hover:underline ${underline} ${active ? currentPage : within ? "font-bold text-foreground" : "text-foreground"}`}
              >
                {item.label}
              </Link>
              {item.children && item.children.length > 0 && (
                <ul className="mb-2 mt-1 space-y-0.5 border-l">
                  {item.children.map((child) => {
                    // "All releases (N)" opens the page its parent names, which carries the current mark.
                    const on = child.kind !== "all-releases" && childActive(child)
                    return (
                      <li key={child.to} className={child.gapBefore ? "pt-1" : undefined}>
                        {child.gapBefore && (
                          <span
                            aria-hidden="true"
                            className="block py-0.5 pl-6 text-base leading-none text-muted-foreground"
                          >
                            ⋯
                          </span>
                        )}
                        <Link
                          to={child.to}
                          onSelect={onSelect}
                          aria-current={
                            on ? (child.to.includes("#") ? "location" : "page") : undefined
                          }
                          className={`-ml-px block break-words border-l-2 py-1 pl-6 pr-2 text-base leading-snug hover:underline ${underline} ${!on ? "border-transparent text-muted-foreground" : child.to.includes("#") ? "border-docs-accent font-semibold text-foreground" : `rounded-md border-transparent ${currentPage}`}`}
                        >
                          {child.label}
                          {child.kind === "all-releases" && (
                            <ArrowRight
                              className="ml-1 inline h-4 w-4 align-[-0.125em]"
                              aria-hidden="true"
                            />
                          )}
                          {child.hint && (
                            <span className="text-muted-foreground"> · {child.hint}</span>
                          )}
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

function Sidebar({ tab, current, activeId }: { tab: NavTab; current: string; activeId?: string }) {
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = box.current
    const item = element?.querySelector<HTMLElement>("[aria-current=page]")
    if (!element || !item) return
    const top = item.offsetTop - element.offsetTop
    if (
      top < element.scrollTop ||
      top + item.offsetHeight > element.scrollTop + element.clientHeight
    ) {
      element.scrollTop = top - element.clientHeight / 3
    }
  }, [current])
  return (
    <aside
      ref={box}
      className="sticky top-[var(--docs-header)] hidden h-[calc(100dvh-var(--docs-header))] w-64 shrink-0 overflow-y-auto overscroll-contain border-r py-8 pl-3 pr-3 [scrollbar-width:thin] lg:block"
    >
      <SideNav tab={tab} current={current} activeId={activeId} />
    </aside>
  )
}

function MobileMenu({
  tab,
  active,
  current,
  activeId,
}: {
  tab?: NavTab
  active?: TabId
  current: string
  activeId?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => dialog.current?.close()
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)")
    const onChange = () => media.matches && dialog.current?.close()
    media.addEventListener("change", onChange)
    return () => media.removeEventListener("change", onChange)
  }, [])
  return (
    <>
      <button
        type="button"
        className={`${iconButton} lg:hidden`}
        aria-label="Open menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          dialog.current?.showModal()
          setOpen(true)
        }}
      >
        <Menu aria-hidden="true" />
      </button>
      <dialog
        ref={dialog}
        aria-label="Docs menu"
        onClose={() => setOpen(false)}
        onClick={(event) => event.target === dialog.current && close()}
        className="m-0 h-dvh max-h-dvh w-80 max-w-[85vw] border-r bg-background p-0 text-foreground backdrop:bg-black/50"
      >
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
            <span className="text-xl font-bold">GTFS 🚉 Tools</span>
            <button type="button" className={iconButton} aria-label="Close menu" onClick={close}>
              <X aria-hidden="true" />
            </button>
          </div>
          {open && (
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-2 py-4">
              <nav aria-label="Products">
                <TabLinks active={active} layout="list" onSelect={close} />
              </nav>
              {tab && (
                <div className="border-t pt-4">
                  <SideNav tab={tab} current={current} activeId={activeId} onSelect={close} />
                </div>
              )}
              <div className="border-t px-3 pt-4">
                <a href={repos.app} className={primaryButton}>
                  Open GTFS Viz
                  <ArrowUpRight />
                </a>
              </div>
            </div>
          )}
        </div>
      </dialog>
    </>
  )
}

const kindOrder: Record<SearchEntry["kind"], string> = {
  Page: "Page",
  Section: "Section",
  Function: "Function",
  Release: "Release",
}

// Marks the first occurrence of the query in a result title (bold and an accent underline; the
// colours stay the row's own).
function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim().toLowerCase()
  const at = needle ? text.toLowerCase().indexOf(needle) : -1
  if (at < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <mark className={`bg-transparent font-bold text-inherit underline ${underline}`}>
        {text.slice(at, at + needle.length)}
      </mark>
      {text.slice(at + needle.length)}
    </>
  )
}

function SearchDialog({ dialog }: { dialog: RefObject<HTMLDialogElement> }) {
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const results = useMemo(() => searchDocs(query), [query])
  useEffect(() => setActive(0), [query])
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`#search-option-${active}`)
      ?.scrollIntoView({ block: "nearest" })
  }, [active])
  const go = (entry?: SearchEntry) => {
    if (!entry) return
    dialog.current?.close()
    navigate(entry.to)
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setActive((index) => Math.min(index + 1, results.length - 1))
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setActive((index) => Math.max(index - 1, 0))
    } else if (event.key === "Enter") {
      event.preventDefault()
      go(results[active])
    } else if (event.key === "Escape") {
      // Close on the first press, whatever the input holds.
      event.preventDefault()
      dialog.current?.close()
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-label="Search docs"
      onClick={(event) => event.target === dialog.current && dialog.current?.close()}
      className="mx-auto mt-[8vh] w-[min(40rem,calc(100vw-1.5rem))] max-w-none rounded-xl border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/50"
    >
      <div className="flex items-center gap-2 border-b pl-4 pr-2">
        <Search className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-label="Search docs"
          aria-expanded={results.length > 0}
          aria-controls="search-results"
          aria-autocomplete="list"
          aria-activedescendant={results.length ? `search-option-${active}` : undefined}
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search pages, sections and functions"
          className="h-14 min-w-0 flex-1 bg-transparent text-lg placeholder:text-muted-foreground focus-visible:shadow-[inset_0_-2px_0_hsl(var(--docs-accent))] focus-visible:outline-none"
        />
        <button
          type="button"
          onClick={() => dialog.current?.close()}
          className={quietButton}
          aria-label="Close search"
        >
          Esc
        </button>
      </div>
      <div className="max-h-[min(60vh,32rem)] overflow-y-auto overscroll-contain p-2">
        {!query.trim() && (
          <p className="px-3 py-6 text-center text-base text-muted-foreground">
            Search {searchEntries.length} page titles, section headings and function names.
          </p>
        )}
        {query.trim() && results.length === 0 && (
          <p className="px-3 py-6 text-center text-base text-muted-foreground" role="status">
            No results for “{query.trim()}”.
          </p>
        )}
        {results.length > 0 && (
          <p className="px-3 pb-1 pt-1 text-sm text-muted-foreground" role="status">
            {results.length === 40 ? "First 40 results" : `${results.length} results`}
          </p>
        )}
        <ul
          ref={list}
          id="search-results"
          role="listbox"
          aria-label="Results"
          className="space-y-0.5"
        >
          {results.map((entry, index) => (
            <li
              key={`${entry.kind}${entry.to}`}
              id={`search-option-${index}`}
              role="option"
              aria-selected={index === active}
              onClick={() => go(entry)}
              onMouseMove={() => index !== active && setActive(index)}
              className={`cursor-pointer rounded-md border px-3 py-2 ${index === active ? "border-docs-accent" : "border-transparent"}`}
            >
              <span className="flex items-baseline justify-between gap-3">
                <span
                  className={`min-w-0 break-words font-semibold text-foreground ${entry.kind === "Function" ? "font-mono" : ""}`}
                >
                  <Highlight text={entry.title} query={query} />
                </span>
                <span className="shrink-0 text-sm text-muted-foreground">
                  {kindOrder[entry.kind]}
                </span>
              </span>
              <span className="block text-sm text-muted-foreground">{entry.context}</span>
            </li>
          ))}
        </ul>
      </div>
      <p className="hidden gap-4 border-t px-4 py-2 text-sm text-muted-foreground sm:flex">
        <span>
          <kbd className="font-bold">↑</kbd> <kbd className="font-bold">↓</kbd> to move
        </span>
        <span>
          <kbd className="font-bold">Enter</kbd> to open
        </span>
        <span>
          <kbd className="font-bold">Esc</kbd> to close
        </span>
      </p>
    </dialog>
  )
}

function SearchButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Search docs"
      aria-keyshortcuts="/ Control+K Meta+K"
      className="inline-flex h-9 w-9 shrink-0 items-center justify-center gap-2 rounded-full border border-input bg-background text-muted-foreground hover:border-docs-accent xl:w-52 xl:justify-start xl:rounded-md xl:px-3 [&_svg]:size-4"
    >
      <Search aria-hidden="true" />
      <span className="hidden text-base xl:inline">Search docs</span>
      <kbd className="ml-auto hidden min-w-6 rounded border border-foreground/40 bg-muted px-1.5 text-center font-sans text-base font-bold leading-6 text-foreground xl:inline">
        /
      </kbd>
    </button>
  )
}

function Header({
  tab,
  active,
  current,
  activeId,
  onSearch,
}: {
  tab?: NavTab
  active?: TabId
  current: string
  activeId?: string
  onSearch: () => void
}) {
  return (
    <header className="sticky top-0 z-40 border-b bg-background">
      <div className="mx-auto flex h-14 max-w-[90rem] items-center gap-2 px-3 sm:px-5">
        <MobileMenu tab={tab} active={active} current={current} activeId={activeId} />
        <Link
          to={docsBase}
          className="flex shrink-0 items-center gap-2 whitespace-nowrap px-1 text-xl font-bold"
        >
          GTFS 🚉 Tools
          <span className="rounded-md bg-muted px-2 py-0.5 text-base font-bold leading-tight text-foreground">
            Docs
          </span>
        </Link>
        <nav aria-label="Products" className="ml-4 hidden h-14 items-stretch lg:flex">
          <TabLinks active={active} layout="bar" />
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <SearchButton onOpen={onSearch} />
          <ThemeToggle />
          <a href={repos.app} className={`${primaryButton} hidden h-9 text-sm xl:inline-flex`}>
            Open GTFS Viz
            <ArrowUpRight />
          </a>
          {/* 1024-1279 px: no room for the label and no menu sheet, so an icon link with its name. */}
          <a
            href={repos.app}
            aria-label="Open GTFS Viz"
            title="Open GTFS Viz"
            className={`${iconButton} hidden lg:inline-flex xl:hidden`}
          >
            <ArrowUpRight aria-hidden="true" />
          </a>
        </div>
      </div>
      <MobileTabRow active={active} />
    </header>
  )
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))

export default function App() {
  const raw = usePathname()
  const requested = raw.endsWith("/") ? raw : `${raw}/`
  // A moved page (such as /docs/gtfs-viz/cli/) renders its new page and takes its new URL.
  const moved = movedPagePath(requested)
  const pathname = moved ?? requested
  const route = resolve(pathname)
  const current = route.kind === "page" ? pagePath(route.part.id, route.page.slug) : pathname
  useHash()
  const activeTab = tabFor(route)
  const tab = tabById(activeTab)
  const toc = useMemo(() => tocFor(resolve(pathname)), [pathname])
  const activeId = useScrollSpy(toc.map((item) => item.id).join("|"))
  const search = useRef<HTMLDialogElement>(null)
  const openSearch = useCallback(() => {
    const element = search.current
    if (!element) return
    if (!element.open) element.showModal()
    element.querySelector("input")?.select()
  }, [])
  useEffect(() => {
    if (moved) window.history.replaceState(null, "", `${moved}${window.location.hash}`)
  }, [moved])
  useEffect(() => {
    document.title = titleFor(route)
  }, [route])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        openSearch()
      } else if (event.key === "/" && !event.metaKey && !event.ctrlKey && !isTyping(event.target)) {
        event.preventDefault()
        openSearch()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [openSearch])
  const page = (() => {
    switch (route.kind) {
      case "home":
        return <HomePage />
      case "agents":
        return <AgentsPage />
      case "upcoming":
        return <UpcomingPage />
      case "part":
        return <PartPage key={route.part.id} part={route.part} />
      case "group":
        return <FunctionGroupPage key={route.group.id} part={route.part} group={route.group} />
      case "page":
        return (
          <DocPageView
            key={pagePath(route.part.id, route.page.slug)}
            part={route.part}
            page={route.page}
          />
        )
      case "releases":
        return <ReleasesPage part={route.part} />
      case "release":
        return (
          <ReleasePage key={releasePath(route.release)} part={route.part} release={route.release} />
        )
      default:
        return <MissingPage />
    }
  })()
  const footer = (
    <footer className="mt-16 border-t pt-6 text-sm text-muted-foreground">
      MIT License · Gabriel AHN
    </footer>
  )
  return (
    <TocContext.Provider value={{ items: toc, activeId }}>
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:font-semibold"
      >
        Skip to content
      </a>
      <Header
        tab={tab}
        active={activeTab}
        current={current}
        activeId={activeId}
        onSearch={openSearch}
      />
      <SearchDialog dialog={search} />
      <div className="mx-auto flex w-full max-w-[90rem]">
        {tab && <Sidebar tab={tab} current={current} activeId={activeId} />}
        <main id="content" className="min-w-0 flex-1 px-4 pb-8 pt-8 sm:px-8 lg:px-10">
          {tab ? (
            <div className="flex gap-12">
              <div className="min-w-0 max-w-[72ch] flex-1">
                {page}
                {footer}
              </div>
              {toc.length > 1 && (
                <aside className="hidden w-56 shrink-0 xl:block">
                  <div className="sticky top-[calc(var(--docs-header)+2rem)] max-h-[calc(100dvh-var(--docs-header)-4rem)] overflow-y-auto overscroll-contain pb-4 [scrollbar-width:thin]">
                    <OnThisPage />
                  </div>
                </aside>
              )}
            </div>
          ) : (
            <>
              {page}
              <div className="mx-auto max-w-6xl">{footer}</div>
            </>
          )}
        </main>
      </div>
    </TocContext.Provider>
  )
}
