# Self-hosting PopPitch

PopPitch is one container: a Node.js server (no dependencies) that serves the web app, the song
packages, the singers' login and a write-only drop box for the takes they choose to send. All
audio analysis happens in the singers' browsers; the server never processes a voice.

Songs are prepared elsewhere, by the importer (MuseScore → song packages), and sent to the
server with its API token: see [adding-songs.md](adding-songs.md).

## Requirements

- A Linux server (a small VPS is enough) with Docker and Docker Compose.
- A domain name, and HTTPS in front of the app: browsers only give the microphone to secure
  pages (`localhost` excepted).
- Disk space for the songs: a package holds a piano render of every part and of every part minus
  one, plus slowed renders, in MP3. Count about **30 MB per minute of song** (measured on a real
  repertoire: 79 songs of 4 to 5 parts on average, 3 hours of music, 5 GB). Sent takes are small zips (a few MB each), kept until you delete them.

## Install

```bash
git clone https://github.com/yoda-jm/poppitch.git && cd poppitch
cp .env.example .env        # then edit the "Server" part
docker compose up -d --build
docker compose logs poppitch
```

The image can also be pulled instead of built: `ghcr.io/yoda-jm/poppitch:latest` (or a version
tag), as in `compose.yaml`.

## Folders

The container keeps its state in three places, each of which can be a Docker volume or a folder
of the host:

| In the container | Set by             | What                                                                         |
| ---------------- | ------------------ | ---------------------------------------------------------------------------- |
| `/app/data`      | `POPPITCH_DATA`    | `auth/singers.json` (the names), `auth/links.json`, `uploads/` (sent takes). |
| `/app/songs`     | `POPPITCH_SONGS`   | The song packages (`index.json`, one folder per song, `soundfont/`).         |
| `/app/config`    | `POPPITCH_CONFIG`  | `config.json`: hashed passwords and token, public URL, e-mail settings.      |

Without `POPPITCH_SONGS` and `POPPITCH_CONFIG`, the songs and `config.json` live in the data
folder (`<data>/arrangements`, `<data>/auth/config.json`).

To keep the songs on another disk, or the configuration with your other server settings, use
host folders:

```yaml
volumes:
  - poppitch-data:/app/data
  - /srv/choir-songs:/app/songs
  - ./config:/app/config
```

The server runs as uid/gid 1000: give it the folders first (`sudo chown -R 1000:1000
/srv/choir-songs ./config`). `POPPITCH_CONFIG` may also name the file itself
(`/app/config/poppitch.json`).

The configuration may be mounted **read-only** (`./config:/app/config:ro`) once `config.json`
has been written: the server reads it, and settings given in the environment then apply in
memory only, for that run.

If the importer runs on the server itself, you can also skip the upload: mount the importer's
output folder as `/app/songs` (`./songs:/app/songs`) and import straight into it.

## Settings

Everything goes in `.env` (read by `compose.yaml`) or in the container's environment. At each
start the server writes the settings it finds into `config.json`, hashing the passwords and the
token; values not given keep what `config.json` already holds.

| Variable                                                                | What                                                                                                           |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `POPPITCH_GROUP_PASSWORD`                                               | Shared password for the singers; they then pick their name.                                                    |
| `POPPITCH_ADMIN_PASSWORD`                                               | Admin password: manages the list of names.                                                                     |
| `POPPITCH_API_TOKEN`                                                    | Bearer token for `npm run upload` / the importer image. It can only write song packages.                      |
| `POPPITCH_PUBLIC_URL`                                                   | Public `https://` address, used in e-mailed links.                                                             |
| `POPPITCH_PORT`                                                         | Host port in `compose.yaml` (default 8080).                                                                    |
| `POPPITCH_ADMIN_EMAILS`                                                 | Admins who may receive a single-use admin link: `Name=address,address`. `Name` is the admin's name in the app. |
| `POPPITCH_MAIL_HOST`, `_PORT`, `_FROM`, `_FROM_NAME`, `_USER`, `_PASS`  | SMTP relay for those links.                                                                                    |
| `POPPITCH_SESSION_KEY`                                                  | Key signing the session cookies (generated if absent). Change it to sign everyone out.                         |

**Secrets in files.** Each variable can be read from a file instead, as with Docker secrets:
`POPPITCH_GROUP_PASSWORD_FILE=/run/secrets/group_password` (the file's content, trimmed).

**First start.** If no password is set anywhere, the server generates the group password, the
admin password and the API token, and prints them once in the log. Only their hashes are kept:
note them down. To change one later, set it in `.env` and restart; you may then remove it from
`.env`.

**Names.** Singers do not create accounts: an admin adds the names on the Admin page (a name
can be marked admin), and each singer picks theirs after the group password. A session lasts
120 days on a device.

## HTTPS

Any reverse proxy works. With Caddy (automatic certificates):

```
choir.example.org {
    reverse_proxy localhost:8080
}
```

The publishing API receives whole audio files (up to 500 MB each, in practice a few MB): if your
proxy limits request bodies, allow enough for your largest song files.

## Sent takes

When a singer sends a take to the organiser, it lands as `<name>--<date>-<id>.zip` in
`<data>/uploads/`. Nothing there can be read, listed or deleted over HTTP: fetch the files from
the server (`docker compose cp poppitch:/app/data/uploads ./takes`, or `rsync` from a host
folder) and delete them when done.

## Backups

All the state is in the three folders above. The song packages can always be rebuilt from the
scores with the importer; the names (`auth/singers.json`), `config.json` and the sent takes
cannot. Singers' own takes, settings and calibration live in their browsers, not on the server.

## Updating

```bash
git pull
docker compose up -d --build     # or: docker compose pull && docker compose up -d
```

## Other ways to deploy

[deployment.md](deployment.md) describes the scripts used for the original group's server:
`npm run publish:server` copies the app, the songs and the login over SSH to a folder served by
the same server image (`deploy/`), and `npm run deploy:vibe` targets a small self-made Docker
platform. They are kept as examples; the Docker setup above is the supported way.
