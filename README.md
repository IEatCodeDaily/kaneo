# Stellarc

> **Marked for deprecation.** This is a fork of [Kaneo](https://github.com/usekaneo/kaneo), developed to become a prototype
> subsystem of Stellarc. It stays in use until it is merged into Stellarc, and is then retired.

Stellarc is a self-hosted work tracker: boards, tickets, tables, projects and initiatives, with GitHub and Gitea sync
and a built-in MCP endpoint for agents.

The code has moved a long way from upstream Kaneo. Upstream's website, documentation, images, published Helm chart and
`drim` installer are for the original Kaneo, not for this fork.

## Names that still say `kaneo`

The product is called Stellarc. Technical names keep `kaneo`, because running installations and integrations depend on
them: the repository and its URL, the `ghcr.io/ieatcodedaily/kaneo` image, `@kaneo/*` packages, `KANEO_*` environment
variables, the `X-Kaneo-Signature` webhook header, the `kaneo-mcp` and `kaneo-cli` client IDs, database names and the
Helm chart.

## Run it with Docker Compose

```yaml
services:
  postgres:
    image: postgres:16-alpine
    env_file:
      - .env
    ports:
      - "5432:5432"
    volumes:
      - postgres_data:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U kaneo -d kaneo"]
      interval: 10s
      timeout: 5s
      retries: 5

  kaneo:
    image: ghcr.io/ieatcodedaily/kaneo:latest
    ports:
      - "5173:5173"
    env_file:
      - .env
    depends_on:
      postgres:
        condition: service_healthy
    restart: unless-stopped

volumes:
  postgres_data:
```

1. Save this as `compose.yml` and copy [`.env.sample`](.env.sample) to `.env`.
2. In `.env`, set `KANEO_CLIENT_URL=http://localhost:5173`, a `POSTGRES_PASSWORD`, and `AUTH_SECRET` (the output of
   `openssl rand -hex 32`).
3. Run `docker compose up -d` and open [http://localhost:5173](http://localhost:5173).

If you run the API on your host instead of inside Compose, use `localhost` as the database host or set `DATABASE_URL`.

For Kubernetes, see the [Helm chart](charts/kaneo/README.md).

## Develop

```bash
git clone https://github.com/IEatCodeDaily/kaneo.git
cd kaneo
bun install
bun run dev
```

You need a `.env` file first: see [ENVIRONMENT_SETUP.md](ENVIRONMENT_SETUP.md).

## Documentation

- [Installation and configuration](apps/docs/core/installation/index.mdx)
- [Environment variables](apps/docs/core/installation/environment-variables.mdx)
- [User guides](apps/docs/core/functional/index.mdx)
- [Integrations](apps/docs/core/integrations)
- [Contributing](CONTRIBUTING.md), and [AGENTS.md](AGENTS.md) for the working rules and the release process

## Credits and license

Based on [Kaneo](https://github.com/usekaneo/kaneo) by Andrej Acevski and its contributors. MIT License, see
[LICENSE](LICENSE).
