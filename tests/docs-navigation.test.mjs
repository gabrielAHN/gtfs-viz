// The docs' release navigation (packages/docs/src/navigation.ts):
//  - the menu lists at most the latest 3 releases of a product plus "All releases (N)", which opens the
//    releases page; an older release you are on shows as one extra entry, never the whole list;
//  - the releases page groups every release by minor version, newest first, each release keeping an anchor;
//  - every release page has its older and newer neighbours inside its own product;
//  - search still finds every release by its version and by its title.
import assert from "node:assert/strict"
import test from "node:test"
import { build } from "esbuild"

const docsSrc = new URL("../packages/docs/src/", import.meta.url).pathname

// One bundle for both modules, so releases compare by identity across them.
const load = async () => {
  const result = await build({
    stdin: {
      contents: 'export * as nav from "./navigation.ts"\nexport * as content from "./content.ts"\n',
      resolveDir: docsSrc,
      sourcefile: "docs-navigation-entry.ts",
      loader: "ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    logLevel: "error",
  })
  const code = Buffer.from(result.outputFiles[0].contents).toString("base64")
  return import(`data:text/javascript;base64,${code}#${Math.random()}`)
}

const { nav, content } = await load()

const withReleases = content.parts.filter((part) => content.hasReleases(part.id))
const releasesItem = (items, part) =>
  items.find((item) => item.to === content.releasesPath(part.id) && item.label === "Releases")

test("there are products with more releases than the menu shows", () => {
  assert.ok(withReleases.length >= 2)
  assert.equal(nav.menuReleaseCount, 3)
  const tools = content.releasesFor("gtfs-tools")
  assert.ok(tools.length > nav.menuReleaseCount, `gtfs-tools has ${tools.length} releases`)
})

test("each product's releases are listed newest first", () => {
  for (const part of withReleases) {
    const dates = content.releasesFor(part.id).map((release) => release.date)
    assert.deepEqual(dates, [...dates].sort().reverse(), part.id)
  }
})

test("the menu shows the latest 3 releases and then All releases (N), which opens the releases page", () => {
  for (const part of withReleases) {
    const list = content.releasesFor(part.id)
    const tab = nav.tabById(part.id)
    for (const items of [tab.items, nav.sidebarItems(tab, content.partPath(part.id))]) {
      const children = releasesItem(items, part).children
      const latest = list.slice(0, nav.menuReleaseCount)
      assert.deepEqual(
        children.slice(0, -1).map((child) => child.to),
        latest.map(content.releasePath),
        part.id,
      )
      const all = children.at(-1)
      assert.equal(all.to, content.releasesPath(part.id))
      assert.equal(all.label, `All releases (${list.length})`)
      assert.equal(all.kind, "all-releases")
      assert.ok(children.length <= nav.menuReleaseCount + 1)
    }
  }
})

test("on an older release the menu adds that release as one entry, after a gap, not the whole list", () => {
  const part = content.partById("gtfs-tools")
  const tab = nav.tabById(part.id)
  const list = content.releasesFor(part.id)
  for (const old of list.slice(nav.menuReleaseCount)) {
    const children = releasesItem(nav.sidebarItems(tab, content.releasePath(old)), part).children
    assert.deepEqual(
      children.map((child) => child.to),
      [
        ...list.slice(0, nav.menuReleaseCount).map(content.releasePath),
        content.releasePath(old),
        content.releasesPath(part.id),
      ],
      old.version,
    )
    const shown = children[nav.menuReleaseCount]
    assert.equal(shown.label, content.versionLabel(old))
    assert.equal(shown.gapBefore, true)
    // Only the extra entry follows a gap.
    assert.equal(children.filter((child) => child.gapBefore).length, 1)
  }
})

test("on one of the latest releases or the releases page the menu is unchanged", () => {
  for (const part of withReleases) {
    const tab = nav.tabById(part.id)
    const base = releasesItem(tab.items, part).children.map((child) => child.to)
    const pages = [
      content.releasesPath(part.id),
      ...content.releasesFor(part.id).slice(0, nav.menuReleaseCount).map(content.releasePath),
    ]
    for (const page of pages) {
      const children = releasesItem(nav.sidebarItems(tab, page), part).children
      assert.deepEqual(
        children.map((child) => child.to),
        base,
        page,
      )
      assert.ok(children.every((child) => !child.gapBefore))
    }
  }
})

test("other menu items do not change with the current page", () => {
  for (const tab of nav.tabs) {
    const old = content.releasesFor("gtfs-tools").at(-1)
    const items = nav.sidebarItems(tab, content.releasePath(old))
    assert.deepEqual(
      items.filter((item) => item.label !== "Releases"),
      tab.items.filter((item) => item.label !== "Releases"),
      tab.id,
    )
  }
})

test("each release page links to its older and newer release in the same product", () => {
  for (const part of withReleases) {
    const list = content.releasesFor(part.id)
    list.forEach((release, index) => {
      const { older, newer } = nav.releaseNeighbours(release)
      assert.equal(newer, list[index - 1], `${part.id} ${release.version} newer`)
      assert.equal(older, list[index + 1], `${part.id} ${release.version} older`)
      for (const other of [older, newer].filter(Boolean)) assert.equal(other.repo, part.id)
    })
  }
})

test("the releases page groups every release by minor version, newest first", () => {
  for (const part of withReleases) {
    const list = content.releasesFor(part.id)
    const groups = nav.releaseGroups(part.id)
    assert.deepEqual(
      groups.flatMap((group) => group.releases),
      list,
      part.id,
    )
    for (const group of groups) {
      assert.ok(group.releases.length > 0)
      const [major, minor] = group.releases[0].version.split(".")
      assert.equal(group.label, `v${major}.${minor}`)
      assert.equal(group.id, `minor-${major}.${minor}`)
      for (const release of group.releases)
        assert.equal(release.version.split(".").slice(0, 2).join("."), `${major}.${minor}`)
    }
    const ids = [
      ...groups.map((group) => group.id),
      ...list.map((release) => nav.releaseAnchor(release)),
    ]
    assert.equal(new Set(ids).size, ids.length, `${part.id} anchors are unique`)
  }
  assert.deepEqual(
    nav.releaseGroups("gtfs-tools").map((group) => group.label),
    ["v1.6", "v1.5", "v1.4", "v1.3"],
  )
})

test("each release keeps an anchor on the releases page named after its URL slug", () => {
  for (const release of content.releases)
    assert.equal(nav.releaseAnchor(release), content.releaseSlug(release))
})

test("search finds every release by its version and by its title", () => {
  for (const release of content.releases) {
    const to = content.releasePath(release)
    for (const query of [content.versionLabel(release), release.version, release.title]) {
      const hits = nav.searchDocs(query).map((entry) => entry.to)
      assert.ok(hits.includes(to), `"${query}" finds ${to}`)
    }
  }
})
