# Groovefold installation guide for agents

Use this guide for installation, configuration and updates. For code changes alone, leave running deployments untouched. Reply in the user's language.

## Inspect the machine

- Check the current directory, Git revision and local edits, existing Compose projects, running services, ports and proxy routes. Reuse an existing installation. Keep local edits, volumes, sessions and music. Record the current image ID, revision and config paths for rollback.
- Determine the Navidrome URL **from the player's network**, desired public URL or local port, TLS termination and whether the user wants Soulseek. Ask for missing decisions together. Confirm any internet exposure or download grants. Use a secret input mechanism or manual Web UI entry. Keep credentials, cookies, config dumps and tokens out of chat and Git.
- Back up changed config files privately. For an update, fetch and fast-forward only a clean compatible branch. Resolve diverged work with the user. Check README.md or README.ru.md, server.py, docker-compose.yml and .env.example in this checkout.

## Deploy

1. Reuse Navidrome 0.63+ if available. For a requested new instance, adapt the commented service in docker-compose.yml. Place it under services, keep its database on persistent storage, mount the chosen music directory read-only and use the same network as Groovefold. Complete first-admin setup privately before exposing it.
2. With Docker Compose, create .env from .env.example only if absent. Set permissions to 0600. Set NAVIDROME_URL without a trailing slash. On a shared network use the service DNS name, e.g. http://navidrome:4533. Container loopback reaches only that container. For a Linux host service, configure host.docker.internal with host-gateway if needed and verify the host listener is reachable. Keep the data volume mounted at /data.
3. For local or same-host proxy use, bind the published port to 127.0.0.1 in Compose before starting. The supplied mapping otherwise listens on all interfaces. Set PORT to a free host port. Use COOKIE_SECURE=0 only for local HTTP. Run `docker compose config --quiet`, then `docker compose up -d --build groovefold` and `docker compose ps`. Start a newly configured Navidrome first.
4. Without Docker, create a Python virtual environment, install requirements.txt and run `.venv/bin/python -BI server.py` with SERVE_STATIC=1, HOST=127.0.0.1, PORT, NAVIDROME_URL, cookie settings and a writable private absolute SESSION_FILE path in the process environment. Python does not load .env automatically. Use the existing service manager for persistence. Configure CLASSIC_URL, UPLOAD_URL and optional REGISTER_URL / REGISTER_LABEL when requested. Ensure Compose forwards any optional variables used.
5. For HTTPS set PLAYER_ORIGIN to the exact browser origin including a nonstandard port and excluding the path. Set COOKIE_SECURE=1 and COOKIE_PATH=/ or /listen/ as appropriate. Adapt nginx/groovefold.conf to the existing host, certificates and upstreams. Its routes expect SERVE_STATIC=1. Preserve existing Navidrome routes. Test with `nginx -t` before reload. For a shared proxy network use internal service addresses.

## Optional Soulseek

Use an existing slskd when possible. For a requested new daemon, follow the [upstream instructions](https://github.com/slskd/slskd) for the installed version. Persist its configuration and downloads, keep the management API private, configure Soulseek credentials and an API key privately, and confirm the network connection. Share only directories explicitly chosen by the user. Mount completed downloads in Navidrome read-only if automatic library discovery is desired. Keep incomplete files outside the library.

In the authenticated Groovefold admin UI open **Админ → Soulseek**. Enter the root URL reachable from Groovefold (e.g. http://slskd:5030) and an API key permitting searches, directory reads and transfers. Test the connection, enable the integration, select only approved accounts and save. Administrators already have access. Refresh the listener session. The key lives in slskd.json next to SESSION_FILE or under ~/.groovefold. Keep that directory persistent and private. Soulseek follows the player theme.

## Verify and hand off

- Check `curl -fsS http://127.0.0.1:8080/healthz` with the actual host port, the player page and its relative api/config endpoint. Check the public URL if configured. Health alone does not test Navidrome. Verify sign-in, library listing and playback with authorized access.
- If enabled, verify Soulseek search, folder preview and access denial for an unapproved account. Only start a test transfer with permission. Check the destination and library scan. If credentials or a browser are unavailable, clearly list unverified steps.
- Return the URL, service names, config locations, checks and rollback commands tailored to the deployment. Restore the saved config and prior image or revision if needed, recreate only affected services and recheck health. Never remove data volumes during rollback.

## Commit messages

- Use Conventional Commits: `<type>(<scope>): <description>`; the scope is optional and lowercase, using hyphens when needed.
- Allowed types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, and `revert`.
- Write the subject in English, in the imperative mood, starting with a lowercase verb. Keep it at most 72 characters and omit the final period.
- Describe one logical change per commit. When context is needed, add a blank line after the subject and explain the reason in the body; wrap body lines at 72 characters.
- Mark breaking changes with `!` before the colon and explain them in a `BREAKING CHANGE:` footer. Reference relevant issues in footers when applicable.
- Examples: `feat(player): add queue controls`, `fix: preserve playback position`.
