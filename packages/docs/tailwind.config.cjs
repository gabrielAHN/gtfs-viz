const path = require("node:path")
const web = require("../web/tailwind.config.js")

module.exports = {
  ...web,
  content: [
    path.resolve(__dirname, "src/index.html"),
    path.resolve(__dirname, "src/**/*.{ts,tsx}"),
    path.resolve(__dirname, "../web/src/components/ui/{button,badge,tabs,ThemeSwitcher}.tsx"),
  ],
  theme: {
    ...web.theme,
    extend: {
      ...web.theme.extend,
      colors: {
        ...web.theme.extend.colors,
        // Docs-only state colour (bars, hover borders, focus rings); defined in src/docs.css.
        "docs-accent": "hsl(var(--docs-accent) / <alpha-value>)",
      },
    },
  },
}
