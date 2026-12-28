# Daily PostgreSQL snapshot
Application-specific backup worker. Only the default branch runs, on schedule or manual dispatch. Requires read-only database configuration, a public encryption key and a file-scoped Drive authorization supplied as Actions secrets. No pull request triggers, caches or published artifacts. Never commit credentials. Review pinned dependencies and scheduler status monthly.
