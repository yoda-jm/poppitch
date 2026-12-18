# PopPitch importer: turns MuseScore files (.mscz, .mxl, .musicxml) into song packages and sends
# them to a PopPitch server. Bundles MuseScore Studio (AppImage, run headless under Xvfb),
# FluidSynth with a General MIDI sound font, lame and ffmpeg.
#
#   docker run --rm -v "$PWD/scores:/scores:ro" -v "$PWD/packages:/packages" \
#     ghcr.io/yoda-jm/poppitch-importer import --all
#   docker run --rm -v "$PWD/packages:/packages" -e POPPITCH_URL=https://… \
#     -e POPPITCH_API_TOKEN=… ghcr.io/yoda-jm/poppitch-importer upload
#   (or both at once: … sync)
# Build from the repository root: docker build -f docker/importer.Dockerfile -t poppitch-importer .

FROM node:24-slim AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/schema/package.json packages/schema/
COPY tools/importer/package.json tools/importer/
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY packages packages
COPY tools/importer tools/importer
# One self-contained file per command (no node_modules in the final image).
RUN npx esbuild tools/importer/src/cli.ts tools/importer/src/upload.ts --bundle \
      --platform=node --format=esm --target=node24 --outdir=/out --log-level=warning \
      "--banner:js=import{createRequire as __cr}from'module';const require=__cr(import.meta.url);"

FROM node:24-slim
ARG MUSESCORE_URL=https://github.com/musescore/MuseScore/releases/download/v4.7.8/MuseScore-Studio-4.7.8.261202124-x86_64.AppImage
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl xvfb xauth fluidsynth fluid-soundfont-gm lame ffmpeg \
      libegl1 libgl1 libopengl0 libglib2.0-0 libfontconfig1 libfreetype6 libdbus-1-3 \
      libnss3 libxkbcommon0 libxkbcommon-x11-0 libxcb-cursor0 libxcb-icccm4 libxcb-image0 \
      libxcb-keysyms1 libxcb-randr0 libxcb-render-util0 libxcb-shape0 libxcb-xinerama0 \
      libxcb-xkb1 libxcomposite1 libxdamage1 libxrandr2 libxtst6 libxi6 libasound2 \
      libpulse0 libjack-jackd2-0 fonts-dejavu-core \
  && curl -fsSL -o /tmp/ms.AppImage "$MUSESCORE_URL" \
  && chmod +x /tmp/ms.AppImage && cd /opt && /tmp/ms.AppImage --appimage-extract > /dev/null \
  && mv /opt/squashfs-root /opt/musescore && chmod -R a+rX /opt/musescore && rm /tmp/ms.AppImage \
  && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*
COPY docker/mscore /usr/local/bin/mscore
COPY docker/poppitch-importer /usr/local/bin/poppitch-importer
COPY --from=build /out /app
RUN mkdir -p /scores /packages && chown node:node /packages
ENV POPPITCH_TRACKS_DIR=/scores \
    POPPITCH_OVERRIDES_DIR=/scores/overrides \
    POPPITCH_ARRANGEMENTS_DIR=/packages \
    POPPITCH_MSCORE_BIN=/usr/local/bin/mscore \
    POPPITCH_SOUNDFONT=/usr/share/sounds/sf2/FluidR3_GM.sf2 \
    HOME=/tmp
USER node
WORKDIR /packages
ENTRYPOINT ["poppitch-importer"]
CMD ["help"]
