# Game Shelf

A responsive, searchable dashboard generated from Epic, GOG, Amazon Games (Nile), and Steam library exports. The build produces a static site and installable web app in `dist/`.

## Get started

Install Node.js 22 or newer and pnpm 12.30.1, then run

```sh
pnpm install
pnpm build
pnpm serve
```

Open the address printed by the server, normally <http://127.0.0.1:4173>. You can also open `dist/index.html` directly in a desktop browser. Artwork is loaded from external stores and requires an internet connection.

## Build output

```text
dist/
├── index.html
├── manifest.webmanifest
├── sw.js
└── assets/
    ├── dashboard-<hash>.css
    ├── dashboard-<hash>.js
    ├── game-data-<hash>.js
    ├── apple-touch-icon.png
    ├── icon-192.png
    └── icon-512.png
```

Interface assets and game data have content hashes. Changing library data creates a new game-data filename and updates `index.html` and `sw.js` to reference it. Unchanged assets are written only when their contents change.

Deploy the contents of `dist/` together to a static HTTPS host, uploading assets before `index.html` and `sw.js`. Serve `index.html`, `sw.js`, and the manifest with revalidation or no caching. Hashed dashboard and game-data assets can be cached long term. Retain old hashed assets on the host while older pages may still be cached. The service worker checks the network for page navigation and falls back to the cached app shell and matching game data offline. Its registration URL includes the build version to avoid stale intermediary caches. Store artwork remains external and may show placeholders offline. Direct file opening supports the dashboard, but installation and service workers require a secure context.

The first build queries public Steam and GOG endpoints for the entire collection. It can take tens of minutes because requests are throttled. Progress is printed every 25 games. Subsequent builds reuse cached responses in `.cache/metadata`. Steam review summaries expire after one day and other responses after seven days.

## Update the library

The repository includes sample `*.example.json` and `steam-library.example.csv` exports in `libraries/`. To use your own library, place each export under its local filename below and run `pnpm build` again. The importer prefers the local file for each store and uses the example when the local file is absent. The local filenames are ignored by Git, so the examples remain safe to commit.

| Export | Store |
|---|---|
| `legendary_library.json` | Epic Games |
| `gog_library.json` | GOG |
| `nile_library.json` | Amazon Games |
| `steam-library.csv` | Steam |

For example, `libraries/gog_library.json` overrides `libraries/gog_library.example.json`. To return to the sample, move or remove the local export. Keep the `.example.json` files free of private data. Generated `dist/` and `.cache/` files are also ignored.

The Steam CSV requires `Game` and `App ID` columns. Other columns, including playtime, last played, achievements, and the supplied store URL, are ignored. The store link is derived from the positive integer App ID. Use `libraries/steam-library.example.csv` as a format reference and keep your own `libraries/steam-library.csv` private.

Generated dashboards contain your collection and should remain private unless you intentionally share them. Metadata lookups send public Steam App IDs to Steam, and the dashboard loads artwork from external stores. The generated site and metadata cache are ignored by Git, but publishing `dist/` makes its collection data available to visitors.

The importer reads titles, store IDs, store links, and available public-facing artwork, descriptions, developers, publishers, and genres from launcher exports. Installation folders, executable paths, save locations, and other local metadata are ignored. Every source entry remains represented, including add-ons and other non-game items present in an export. The content type filter uses classifications returned by the external stores.

Exact normalized titles are grouped across stores when each store has at most one matching entry. Editions with different names remain separate. Identical titles within one store are treated as ambiguous and remain separate until corrected.

## Commands

| Command | Purpose |
|---|---|
| `pnpm build` | Enrich and generate the dashboard, reusing fresh cached responses |
| `pnpm build:offline` | Generate using cached metadata only |
| `pnpm build:refresh` | Request fresh metadata even if the cache is current |
| `pnpm serve` | Serve the generated dashboard on localhost |
| `pnpm typecheck` | Check TypeScript |
| `pnpm test` | Run pipeline and filtering unit tests |
| `pnpm test:e2e` | Run Chromium and iPhone WebKit browser tests |

Browser tests need Playwright browsers installed once with `pnpm exec playwright install chromium webkit`. They build from the existing cache without contacting the metadata APIs.

## Open on an iPhone or iPad

Connect the computer and iOS device to the same trusted Wi-Fi network. Run

```sh
pnpm serve --host 0.0.0.0
```

Open one of the printed network addresses in Safari. The server is available only while the command is running. If the page cannot be reached, check the computer firewall and Wi-Fi client isolation settings. The network option exposes the dashboard to other devices on that network, so use it only on a trusted network.

For installation and offline support on iOS, serve over HTTPS with a certificate trusted by the iPhone or iPad. Plain HTTP over a LAN address does not enable service workers. Use a certificate whose subject alternative name matches the hostname or IP you will open on the device.

```sh
pnpm serve --host 0.0.0.0 --https-cert /path/to/cert.pem --https-key /path/to/key.pem
```

Install and trust the issuing certificate authority on the device if using a private CA. Open the matching HTTPS address in Safari, then choose Share → Add to Home Screen and enable Open as Web App if offered. Open the installed app while online once to populate its offline cache. Offline access depends on the device retaining browser storage.

Use `--port 8080` to choose another port. The default server listens on localhost.

## Metadata and matching

Steam supplies available descriptions, artwork, genres, release dates, platform information, age ratings, critic scores, and the Steam store link. GOG supplies product artwork, descriptions, release dates, platform support, and product links. For Epic entries still missing artwork or descriptions, the build also checks Epic’s public store content endpoint and accepts only a matching edition title. The Steam Deck compatibility report describes the Steam version. Platform support can differ across store editions.

When store responses lack information, the build uses public-facing fields from the library export as a fallback. Steam entries can also use the app’s standard header image when details are unavailable. Descriptions remain empty when no source supplies one.

Steam review totals and positive percentages come from the anonymous [GetAppReviews API](https://partner.steamgames.com/doc/webAPI/IUserReviewsService). The percentage is the share of positive reviews, rounded to the nearest whole percent. The query includes all languages and Steam purchases. It is separate from the Metacritic score. No API key is needed.

Age ratings are shown with their original rating system. With all systems selected, the age filter uses the highest known minimum age across ratings. Selecting a system limits the age comparison to that system. Banned ratings are excluded from age-limited results regardless of system. Ratings generated by Steam are marked as generated. Unknown ratings and scores stay unknown. Filters that require a value exclude entries without it.

Imported Steam entries use their App IDs directly, including for metadata, reviews, and Deck compatibility. For other entries, Steam matching uses exact normalized titles and checks the returned app details. A matching Steam page does not mean you own the Steam version. Amazon Games exports do not establish Luna availability. Amazon links open the library and the Luna link opens its catalog for browsing. Missing Epic or GOG product links open a labeled search.

Builds send game titles to Steam search, public store IDs to GOG, and product slugs to Epic when needed. Store content endpoints may change without notice. Requests are throttled and retried on transient failures. If a request fails, previously cached data is retained when available. Missing or unmatched games remain visible. Review text and reviewer identities are not cached.

## Correct a match

Edit `overrides.json` using the store ID shown in the corresponding export. Keys have the form `epic:<app_name>`, `gog:<app_name>`, `nile:<app_name>`, or `steam:<appId>`.

```json
{
  "gog:123456": {
    "steamAppId": 12345,
    "groupId": "my-game-edition"
  },
  "epic:example-id": {
    "groupId": "my-game-edition",
    "metadata": {
      "description": "A manually supplied description."
    }
  }
}
```

Use a shared `groupId` to combine entries with different names. Give an entry its own unique `groupId` to keep it separate. `steamAppId` selects a specific Steam app for matching. A group with an imported Steam entry must use that entry's ID. The optional `metadata` object overrides fields defined in `src/types.ts`. Rebuild after editing.

## Project layout

- `src/importer.ts` reads and validates the exports.
- `src/normalize.ts` groups matching titles.
- `src/providers.ts` retrieves and normalizes store metadata.
- `src/epic.ts` handles Epic’s fallback product metadata.
- `src/http.ts` handles throttling, caching, and retries.
- `src/build.ts` and `src/output.ts` generate the static site and PWA files.
- `src/sw.template.js` implements offline caching.
- `src/ui.ts`, `src/query.ts`, and `src/dashboard.css` implement the interface.
- `tests/` contains unit and browser tests.

## Troubleshooting

- If metadata is missing, check the build warnings and network access. Try `pnpm build:refresh` after the service recovers.
- For an incorrect Steam match, set `steamAppId` in the overrides file.
- If the dashboard is empty after an offline build, run an online build to populate the cache.
- If artwork fails to load, the dashboard displays a title placeholder.
- If a library has invalid JSON or CSV, missing required columns, or duplicate store IDs, the build reports the offending file or ID.
