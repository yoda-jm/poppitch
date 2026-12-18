# Security

PopPitch is designed for a group of people who trust each other: one shared group password,
names picked from a list, an admin password (or e-mailed admin links), and an API token that can
only write song packages. Do not expose it as an open service for strangers.

What it does to protect a deployment:

- voices are analysed in the browser; nothing is sent unless a singer sends a take, and sent
  takes are write-only over HTTP (nobody can list or read them through the app);
- secrets are stored hashed (scrypt for passwords, SHA-256 for the token) in `config.json`;
  sessions are signed HTTP-only cookies;
- login and token attempts are throttled per IP;
- a strict Content-Security-Policy, `Permissions-Policy: microphone=(self)`, no referrers;
- size limits on uploads; paths are checked against the song folder.

To report a vulnerability, please use GitHub's private vulnerability reporting
(Security tab, "Report a vulnerability") rather than a public issue.
