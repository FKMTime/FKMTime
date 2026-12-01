# Design mockups

Clickable mockups of design changes, so people can try the options on their phones and
discuss them on a pull request before anyone builds the real change.

Each mockup is one folder with one self-contained `index.html`:

```
docs/specs/mockups/
├── <name>/index.html    ← a mockup
├── example/index.html   ← a hand-written example
├── index.html, 404.html ← what the Worker serves at / and for a missing page
├── _headers             ← noindex for everything
├── .assetsignore        ← files that are never served
└── wrangler.jsonc       ← the fkm-mockups Worker
```

## How a mockup gets online

1. Add `docs/specs/mockups/<name>/index.html` on a branch and open a pull request. Maintainers
   with Claude Code and the internal skills can run `/fkm:design-mockup`, which builds the
   page from the panel's own components and opens the PR. A hand-written page works just the
   same.
2. The Mockups workflow uploads this folder as a preview of the `fkm-mockups` Worker and
   comments the link on the pull request. The mockup is at `<preview link>/<name>/`. This
   only happens for branches in this repository: pull requests from forks get no preview.
3. Every push to the branch updates the preview.
4. When the discussion is done, merge the pull request of the variant that was chosen, as a
   record. Cloudflare Workers Builds then deploys it to the Worker's main URL. Close the
   others.

Only changes under this folder trigger a deploy. Nothing here is built: files are served as
they are.

## Rules

- **Invented data only.** No real names, WCA IDs, results, emails or competitions, and
  nothing copied from a running instance. Use names that can't be real and WCA IDs like
  `2026MOCK01`. Mockups are public.
- **One self-contained file.** Inline scripts, styles, fonts and images. No requests to other
  sites.
- **Say it's a mockup.** A bar at the top of the page says it's a mockup with invented data.
- **Folder names** are lowercase letters, digits and dashes: `compact-attempts`, not
  `Compact Attempts`.

## Taking a mockup down

- **On a pull request:** push a commit that removes the folder. The preview link then shows
  the 404 page. Closing the pull request doesn't remove a preview; it expires on its own.
- **On `main`:** a pull request that removes the folder.
- **Emergency:** a Cloudflare account admin turns off Version URLs for the `fkm-mockups`
  Worker, which takes every preview offline at once.
