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
  releasesFor,
  releasesPath,
  upcoming,
  upcomingPath,
  versionLabel,
} from "./content"
import type { Part, Section } from "./content"
import { functionGroups, functions } from "./functions"

export type TabId = Part["id"] | "agents" | "upcoming"

export type NavLink = { to: string; label: string; hint?: string; children?: NavLink[] }

export type NavTab = {
  id: TabId
  label: string
  to: string
  tagline?: string
  items: NavLink[]
}

const sectionLinks = (to: string, sections: Section[]): NavLink[] =>
  sections.map((section) => ({ to: `${to}#${section.id}`, label: section.title }))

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
      ? [
          {
            to: releasesPath(part.id),
            label: "Releases",
            children: releasesFor(part.id).map((release) => ({
              to: releasePath(release),
              label: versionLabel(release),
              hint:
                release.status === "Released"
                  ? release.title
                  : `${release.title} (${release.status.toLowerCase()})`,
            })),
          },
        ]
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
