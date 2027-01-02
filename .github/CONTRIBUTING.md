# Contributing to React Starter Kit

Thank you for your interest in contributing! Whether you're fixing bugs, improving documentation, or proposing new features — we appreciate your efforts.

## Code of Conduct

All contributors are expected to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Your First Contribution

Look for issues labeled [`good first issue`](https://github.com/kriasoft/react-starter-kit/labels/good%20first%20issue) or [`help wanted`](https://github.com/kriasoft/react-starter-kit/labels/help%20wanted).

Before starting work on a significant change, open an issue to discuss your proposal and wait for feedback from maintainers.

## Development Setup

### Prerequisites

- [Bun](https://bun.sh) >= 1.4.0
- [Git](https://git-scm.com)

Node.js is optional; if installed, it must be 22.23.4 or newer. Only `bun run coverage` requires it.

### Getting Started

1. Fork and clone the repository:

   ```bash
   git clone https://github.com/<your-username>/react-starter-kit.git
   cd react-starter-kit
   git remote add upstream https://github.com/kriasoft/react-starter-kit.git
   ```

2. With [PostgreSQL or Docker running](https://reactstarter.com/getting-started/quick-start#set-up-the-database), install dependencies and set up the database:

   ```bash
   bun run setup
   ```

3. Start the development server:

   ```bash
   bun dev
   ```

   This starts all three apps. To start one, use `bun app:dev`, `bun api:dev` or `bun site:dev`.

4. Verify your setup:

   ```bash
   bun run test --run
   bun lint
   bun run format:check
   bun typecheck
   ```

### Project Structure

See [`AGENTS.md`](../AGENTS.md) for the full monorepo layout, tech stack, and available commands.

### Database schema changes

This repository keeps a single squashed migration, so a schema change regenerates `packages/db/migrations/20250629114941_init/` instead of adding another one, as plain `bun db:generate` would:

1. Note the `id` in the folder's `snapshot.json`, then delete the folder.
2. Run `bun db:generate --name init`.
3. Rename the new folder to `20250629114941_init` and restore the `id`, so the migration keeps its identity. `bun db:migrate` then refuses a database that ran the old version: drop your local one and migrate again.

Name every renamed table or column, and any change that existing rows need, in the PR description and in the commit that lands on `main`. Projects that merge the change can't see it in the regenerated SQL, and taking a rename for a new table drops its rows.

If these files conflict in a merge, take `main`'s version and repeat the steps. Never merge them by hand.

This convention is specific to the starter kit ([ADR-0021](../docs/adr/0021-kit-and-project-migrations.md)). A project generated from it should follow [`docs/database/migrations.md`](../docs/database/migrations.md) and never edit an applied migration.

## Pull Request Process

1. **Create a feature branch** from `main`:

   ```bash
   git checkout main
   git pull upstream main
   git checkout -b feature/your-feature-name
   ```

2. **Make focused changes** — one PR per concern. Follow existing patterns in the codebase.

3. **Verify before pushing:**

   ```bash
   bun run format:check && bun lint && bun docs:check && bun i18n:check &&
     bun db:check && bun typecheck && bun run test --run
   ```

   If `bun i18n:check` fails, the app's text has changed: run `bun i18n:extract` and commit the updated `apps/app/locales/en.po`.

   If you change `infra/`, also run `bun infra:check`, which needs [OpenTofu](https://opentofu.org/docs/intro/install/) 1.13 or a later 1.x.

   CI runs all of these, builds the apps, and tests the API container and the main [browser flows](../docs/testing.md#browser-tests).

4. **Open a pull request** against `main` with a clear description. Reference related issues and include screenshots for UI changes.

   CI checks that the title follows [Conventional Commits](https://www.conventionalcommits.org/), because it becomes the commit title on `main`:

   ```
   type: description
   type(scope): description
   ```

   The scope is optional. [`pr-title.yml`](workflows/pr-title.yml) lists the accepted types. Commit messages can use any format, but each needs a [DCO sign-off](#developer-certificate-of-origin-dco).

### Review Process

- Maintainers will review your PR within a few days
- Address requested changes promptly
- Update your branch when it conflicts with `main`

## Coding Standards

- Use functional components and hooks
- Prefer named exports over default exports
- Use TypeScript strict mode — avoid `any` and unnecessary type assertions
- Write tests for new features (Vitest)
- Prefer explicit, readable code over clever patterns
- See [`AGENTS.md`](../AGENTS.md) for the full design philosophy

## Developer Certificate of Origin (DCO)

This project uses the [Developer Certificate of Origin](https://developercertificate.org/) (DCO) version 1.1.

By contributing, you certify that you wrote the contribution yourself (or have the right to submit it) and agree to license it under the [MIT License](../LICENSE).

All commits must include a sign-off line:

```bash
git commit -s -m "feat(auth): add passkey support"
```

Nothing in this repository checks for it – install GitHub's [DCO app](https://github.com/apps/dco) and make its status required if you want it enforced – so until then a maintainer may ask you to amend a commit that is missing the line.

## AI-Assisted Contributions

AI tools may be used to help produce contributions. By submitting, you certify that you have reviewed and understand the code and that it does not include material you lack the right to submit under the MIT License.

The use of AI tools does not change the DCO requirements. The contributor remains the author of record and is responsible for the contribution.

## Getting Help

- **Discord** — [Community server](https://discord.gg/2nKEnKq)
- **GitHub Issues** — Bug reports and feature requests
- **GitHub Discussions** — Questions and community discussions

---

By contributing, you agree that your contributions will be licensed under the [MIT License](../LICENSE).
