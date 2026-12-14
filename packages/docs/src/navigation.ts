// The docs' navigation model: one tab per product (plus AI agents and Roadmap), each with an always-expanded
// sidebar of its pages and their sections, and the client-side search index over titles, headings and functions.
import {
  agentPage,
  agentPath,
  functionsPath,
  hasReleases,
  pagePath,
  partPath,
  parts,
  releasePath,
  releaseSlug,
  releasesFor,
  releasesPath,
  upcoming,
  upcomingPath,
  versionLabel,
} from "./content"
import type { Part, Release, Section } from "./content"
import { functionGroups, functions } from "./functions"

export type TabId = Part["id"] | "agents" | "upcoming"

export type NavLink = {
  to: string
  label: string
  hint?: string
  children?: NavLink[]
  // "all-releases": the menu's link to the releases page under Releases (never marked as the current page,
  // since its parent already is there).
  kind?: "all-releases"
  // Drawn after a gap, because the releases between it and the entry above are not listed.
  gapBefore?: boolean
}

export type NavTab = {
  id: TabId
  label: string
  to: string
  tagline?: string
  items: NavLink[]
}

const sectionLinks = (to: string, sections: Section[]): NavLink[] =>
  sections.map((section) => ({ to: `${to}#${section.id}`, label: section.title }))

// The menu lists only the latest releases; the releases page lists them all.
export const menuReleaseCount = 3

const releaseLink = (release: Release, gapBefore?: boolean): NavLink => ({
  to: releasePath(release),
  label: versionLabel(release),
  hint:
    release.status === "Released"
      ? release.title
      : `${release.title} (${release.status.toLowerCase()})`,
  ...(gapBefore ? { gapBefore } : {}),
})

// Releases in the menu: the latest few, the current page when it is an older release, then
// "All releases (N)".
function releaseMenu(id: Part["id"], current?: string): NavLink[] {
  const list = releasesFor(id)
  const latest = list.slice(0, menuReleaseCount)
  const older = list
    .slice(menuReleaseCount)
    .find((release) => current !== undefined && releasePath(release) === current)
  return [
    ...latest.map((release) => releaseLink(release)),
    ...(older ? [releaseLink(older, true)] : []),
    {
      to: releasesPath(id),
      label: `All releases (${list.length})`,
      kind: "all-releases" as const,
    },
  ]
}

// A tab's sidebar for the page at `current`: the tab's items, with an older release added under
// Releases when it is the current page.
export function sidebarItems(tab: NavTab, current: string): NavLink[] {
  const part = parts.find((item) => item.id === tab.id)
  if (!part || !hasReleases(part.id)) return tab.items
  const path = releasesPath(part.id)
  return tab.items.map((item) =>
    item.to === path && item.label === "Releases"
      ? { ...item, children: releaseMenu(part.id, current) }
      : item,
  )
}

// A release's neighbours in its product, newest first: `newer` above it, `older` below it.
export function releaseNeighbours(release: Release): { older?: Release; newer?: Release } {
  const list = releasesFor(release.repo)
  const index = list.indexOf(release)
  return { newer: index > 0 ? list[index - 1] : undefined, older: list[index + 1] }
}

// The anchor of a release on the releases page: its URL slug (v1.5.4, unreleased).
export const releaseAnchor = (release: Release) => releaseSlug(release)

export type ReleaseGroup = { id: string; label: string; releases: Release[] }

// The releases page's groups: one per minor version (v1.5 holds 1.5.0 to 1.5.5), newest first.
export function releaseGroups(id: Part["id"]): ReleaseGroup[] {
  const groups: ReleaseGroup[] = []
  for (const release of releasesFor(id)) {
    const minor =
      release.version === "Unreleased"
        ? "unreleased"
        : release.version.split(".").slice(0, 2).join(".")
    const groupId = `minor-${minor}`
    const group = groups.find((item) => item.id === groupId)
    if (group) group.releases.push(release)
    else
      groups.push({
        id: groupId,
        label: minor === "unreleased" ? "Unreleased" : `v${minor}`,
        releases: [release],
      })
  }
  return groups
}

function partItems(part: Part): NavLink[] {
  return [
    { to: partPath(part.id), label: "Overview" },
    ...part.pages.map((page) => {
      const to = pagePath(part.id, page.slug)
      const children =
        page.slug === "functions"
          ? functionGroups.map((group) => ({ to: functionsPath(group.id), label: group.title }))
          : sectionLinks(to, page.sections)
      return { to, label: page.title, children }
    }),
    ...(hasReleases(part.id)
      ? [{ to: releasesPath(part.id), label: "Releases", children: releaseMenu(part.id) }]
      : []),
  ]
}

export const tabs: NavTab[] = [
  ...parts.map((part) => ({
    id: part.id,
    label: part.name,
    to: partPath(part.id),
    tagline: part.tagline,
    items: partItems(part),
  })),
  {
    id: "agents",
    label: "AI agents",
    to: agentPath,
    items: [
      {
        to: agentPath,
        label: agentPage.title,
        children: sectionLinks(agentPath, agentPage.sections),
      },
    ],
  },
  {
    id: "upcoming",
    label: "Roadmap",
    to: upcomingPath,
    items: [
      {
        to: upcomingPath,
        label: upcoming.title,
        children: upcoming.features.map((feature) => ({
          to: `${upcomingPath}#${feature.id}`,
          label: feature.title,
        })),
      },
    ],
  },
]

export const tabById = (id: TabId | undefined) => tabs.find((tab) => tab.id === id)

// Previous/next order inside a product: Overview, each page (the Functions page followed by its groups),
// Releases.
export function sequence(part: Part): { to: string; label: string }[] {
  return [
    { to: partPath(part.id), label: "Overview" },
    ...part.pages.flatMap((page) => [
      { to: pagePath(part.id, page.slug), label: page.title },
      ...(page.slug === "functions"
        ? functionGroups.map((group) => ({ to: functionsPath(group.id), label: group.title }))
        : []),
    ]),
    ...(hasReleases(part.id) ? [{ to: releasesPath(part.id), label: "Releases" }] : []),
  ]
}

export type SearchKind = "Page" | "Section" | "Function" | "Release"

export type SearchEntry = {
  kind: SearchKind
  title: string
  context: string
  to: string
  detail?: string
}

const plain = (text: string) => text.replace(/\*\*|`/g, "")

function sectionEntries(to: string, context: string, sections: Section[]): SearchEntry[] {
  return sections.flatMap((section) => [
    { kind: "Section" as const, title: section.title, context, to: `${to}#${section.id}` },
    ...sectionEntries(to, `${context} › ${section.title}`, section.sub ?? []),
  ])
}

export const searchEntries: SearchEntry[] = [
  ...parts.flatMap((part) => [
    {
      kind: "Page" as const,
      title: part.name,
      context: "Overview",
      to: partPath(part.id),
      detail: part.tagline,
    },
    ...part.pages.flatMap((page) => {
      const to = pagePath(part.id, page.slug)
      return [
        {
          kind: "Page" as const,
          title: page.title,
          context: part.name,
          to,
          detail: plain(page.summary),
        },
        ...sectionEntries(to, `${part.name} › ${page.title}`, page.sections),
      ]
    }),
    ...(hasReleases(part.id)
      ? [
          {
            kind: "Page" as const,
            title: "Releases",
            context: part.name,
            to: releasesPath(part.id),
          },
          ...releasesFor(part.id).map((release) => ({
            kind: "Release" as const,
            title: `${versionLabel(release)} ${release.title}`,
            context: `${part.name} › Releases`,
            to: releasePath(release),
            detail: release.date,
          })),
        ]
      : []),
  ]),
  ...functionGroups.flatMap((group) => [
    {
      kind: "Page" as const,
      title: group.title,
      context: "GTFS DuckDB › Functions",
      to: functionsPath(group.id),
      detail: plain(group.body),
    },
    ...(group.categories.length > 1
      ? group.categories.map((category) => ({
          kind: "Section" as const,
          title: category.title,
          context: `GTFS DuckDB › Functions › ${group.title}`,
          to: `${functionsPath(group.id)}#category-${category.id}`,
        }))
      : []),
  ]),
  ...functions.map((fn) => ({
    kind: "Function" as const,
    title: fn.name,
    context: `GTFS DuckDB › ${functionGroups.find((group) => group.id === fn.group)?.title ?? "Functions"}`,
    to: `${functionsPath(fn.group)}#${fn.name}`,
    detail: plain(fn.description),
  })),
  {
    kind: "Page",
    title: agentPage.title,
    context: "AI agents",
    to: agentPath,
    detail: plain(agentPage.summary),
  },
  ...sectionEntries(agentPath, `AI agents › ${agentPage.title}`, agentPage.sections),
  { kind: "Page", title: upcoming.title, context: "Roadmap", to: upcomingPath },
  ...upcoming.features.map((feature) => ({
    kind: "Section" as const,
    title: feature.title,
    context: `Roadmap › ${upcoming.title}`,
    to: `${upcomingPath}#${feature.id}`,
  })),
]

const kindBonus: Record<SearchKind, number> = { Page: 30, Section: 20, Function: 10, Release: 0 }

// Ranks titles first (exact, prefix, word prefix, substring), then all words anywhere in the entry.
export function searchDocs(query: string, limit = 40): SearchEntry[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const words = needle.split(/\s+/)
  const scored: { entry: SearchEntry; score: number }[] = []
  for (const entry of searchEntries) {
    const title = entry.title.toLowerCase()
    const all = `${title} ${entry.context.toLowerCase()} ${entry.detail?.toLowerCase() ?? ""}`
    let score = 0
    if (title === needle) score = 1000
    else if (title.startsWith(needle)) score = 600
    else if (title.split(/[\s_›-]+/).some((word) => word.startsWith(needle))) score = 400
    else if (title.includes(needle)) score = 300
    else if (words.every((word) => title.includes(word))) score = 200
    else if (words.every((word) => all.includes(word))) score = 50
    if (score === 0) continue
    scored.push({ entry, score: score + kindBonus[entry.kind] })
  }
  return scored
    .sort((a, b) => b.score - a.score || a.entry.title.length - b.entry.title.length)
    .slice(0, limit)
    .map((item) => item.entry)
}
