# ReArena landing page

This folder is self-contained. Copy it to a host with Docker Compose and run these commands from this directory.

```sh
docker compose up -d --build --wait
docker compose ps
```

Open [the English page](http://127.0.0.1:8080/) or [the Russian page](http://127.0.0.1:8080/ru/). The other languages use /ar/, /es/, /fr/ and /zh/. The health endpoint is /healthz.

## Deployment

Use a public HTTPS origin in SITE_URL for canonical links, alternate locales, Open Graph and the sitemap. The default configuration binds only to localhost. For a reverse proxy on the same host, create a local .env file based on .env.example, set the domain and port, then rebuild. Changing SITE_URL requires rebuilding the static pages. Terminate TLS at the proxy and forward requests from the root of the domain. The application server and the operator console are separate from this site.

```sh
docker compose up -d --build --wait
docker compose logs --tail 50 landing
docker compose down
```

Only Node is needed to generate the pages without Docker. Run `node build.cjs` to write the public directory. The optional check `node landing.cjs` requires Playwright and Chrome. The runtime container serves only static files using Nginx as an unprivileged user. The release downloads point to GitHub Releases.

## Release downloads

All download links use GitHub's permanent `releases/latest/download/` route. Each new stable GitHub Release must include `ReArena-Setup-x64.exe`, `ReArena-Portable-x64.zip` and `SHA256SUMS.txt` under those exact names. Publish all three assets before marking the release as latest. Drafts and prereleases do not replace the stable download.

The page fetches the latest tag from GitHub's public API on load. If the API is unavailable or rate-limited, the badge remains a link to the current release. Downloads work independently of the API and JavaScript.
