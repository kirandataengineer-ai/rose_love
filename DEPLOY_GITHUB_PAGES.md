# Deploy to GitHub Pages

The site is fully static (Vite + three.js, relative paths via `base: "./"`), so it works at
`https://<your-username>.github.io/<repo-name>/` with no configuration changes.

## Option A - automatic (recommended)

1. Create a new repository on GitHub (public, or private with Pages enabled on your plan).
2. Unzip `rose-github-pages-source.zip` and push its contents to the `main` branch:
   ```
   git init -b main
   git add .
   git commit -m "Rose of 117 languages"
   git remote add origin https://github.com/<your-username>/<repo-name>.git
   git push -u origin main
   ```
   (Or drag-and-drop the unzipped files into the repo with GitHub's "Add file -> Upload files";
   make sure the hidden `.github` folder is included.)
3. In the repo: **Settings -> Pages -> Build and deployment -> Source: GitHub Actions**.
4. The workflow in `.github/workflows/deploy.yml` builds and publishes on every push to `main`
   (Actions tab shows progress, ~1 minute). Your site: `https://<your-username>.github.io/<repo-name>/`.

## Option B - upload the prebuilt site (no build step)

1. Create a repository and upload the *contents* of `rose-github-pages-site.zip`
   (`index.html`, `assets/`, `.nojekyll`) to the root of the `main` branch.
2. **Settings -> Pages -> Source: Deploy from a branch -> `main` / `(root)`** -> Save.

## Local preview

```
npm install
npm run dev      # http://localhost:5173
npm run build    # outputs dist/
```

`app.yaml` and `server.mjs` are only used by Databricks Apps; GitHub Pages ignores them.
