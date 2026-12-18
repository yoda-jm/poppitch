#!/bin/sh
# Installs MuseScore Studio headless on Debian/Ubuntu (CI, servers): the AppImage extracted to
# /opt/musescore and an `mscore` wrapper running it under a virtual X server. Also FluidSynth, a
# General MIDI sound font, lame and ffmpeg: everything the importer needs. Run as root.
set -eu
URL=${MUSESCORE_URL:-https://github.com/musescore/MuseScore/releases/download/v4.7.8/MuseScore-Studio-4.7.8.261202124-x86_64.AppImage}
apt-get update
apt-get install -y --no-install-recommends \
  ca-certificates curl xvfb xauth fluidsynth fluid-soundfont-gm lame ffmpeg \
  libegl1 libgl1 libopengl0 libglib2.0-0 libfontconfig1 libfreetype6 libdbus-1-3 \
  libnss3 libxkbcommon0 libxkbcommon-x11-0 libxcb-cursor0 libxcb-icccm4 libxcb-image0 \
  libxcb-keysyms1 libxcb-randr0 libxcb-render-util0 libxcb-shape0 libxcb-xinerama0 \
  libxcb-xkb1 libxcomposite1 libxdamage1 libxrandr2 libxtst6 libxi6 \
  libpulse0 libjack-jackd2-0 fonts-dejavu-core
apt-get install -y --no-install-recommends libasound2t64 2>/dev/null || apt-get install -y --no-install-recommends libasound2
tmp=$(mktemp -d)
curl -fsSL -o "$tmp/ms.AppImage" "$URL"
chmod +x "$tmp/ms.AppImage"
(cd "$tmp" && ./ms.AppImage --appimage-extract > /dev/null)
rm -rf /opt/musescore && mv "$tmp/squashfs-root" /opt/musescore && chmod -R a+rX /opt/musescore
rm -rf "$tmp"
cat > /usr/local/bin/mscore <<'W'
#!/bin/sh
exec xvfb-run -a -s "-screen 0 1280x1024x24" /opt/musescore/AppRun "$@"
W
chmod +x /usr/local/bin/mscore
mscore --version
