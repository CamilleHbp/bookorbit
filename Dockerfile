ARG NODE_IMAGE=node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f

FROM ${NODE_IMAGE} AS base
RUN npm install -g pnpm@12.30.1

# Stage 1: Build client
FROM base AS client-builder
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY patches/ ./patches/
COPY packages/types/package.json ./packages/types/
COPY client/package.json ./client/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --filter client... --frozen-lockfile

COPY packages/ ./packages/
# pnpm defaults verifyDepsBeforeRun to "install", so running a script
# re-installs first. Each stage installs its own filtered subset with a frozen
# lockfile, and no stage carries the whole workspace, so that
# re-install is both redundant and wrong: it resolves against a partial
# workspace. In the server stage it is fatal, because only server/ is present and
# the patches for packages it does not install then look unused.
# Vue's SFC compiler needs these declarations to resolve imported prop types.
RUN pnpm --config.verify-deps-before-run=false --filter @bookorbit/types run build

COPY client/ ./client/
ARG APP_VERSION
RUN pnpm --config.verify-deps-before-run=false --filter client run build-only

# Stage 2: Build server + create deploy bundle
FROM base AS server-builder
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY patches/ ./patches/
COPY packages/types/package.json ./packages/types/
COPY server/package.json ./server/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --filter server... --frozen-lockfile

COPY packages/ ./packages/
COPY server/ ./server/
# A published image attests strictly whatever NODE_ENV says. `test -f` fails the build if the file moves.
RUN test -f server/src/modules/app-attest/release-build.ts && \
    printf 'export const RELEASE_BUILD: boolean = true;\n' > server/src/modules/app-attest/release-build.ts
RUN NODE_OPTIONS=--max-old-space-size=4096 pnpm --config.verify-deps-before-run=false --filter server run build

# pnpm deploy prunes dependencies but copies the whole package folder, including src/, test/ and
# the already-built dist/. Drop them so dist/ is not nested into itself and the sources stay out
# of the runtime image.
RUN pnpm --config.allow-unused-patches=true --filter server deploy --prod --legacy /deploy
RUN rm -rf /deploy/src /deploy/test /deploy/dist && cp -r /app/server/dist /deploy/dist
# Fails the build if the server that ships would take development attestation or unsigned requests.
RUN node -e "const p = require('/deploy/dist/modules/app-attest/app-attest.policy.js'); \
    const ios = p.appAttestPolicy('development'); \
    if (ios.allowDevelopment || ios.acceptUnsigned || p.androidKeyAttestPolicy('development').allowDevelopment) process.exit(1)"
# The migrator only reads the SQL files and meta/_journal.json; the per-migration snapshots are
# drizzle-kit generate inputs and make up most of this folder.
RUN mkdir -p /deploy/migrations && cp -r /app/server/src/db/migrations/. /deploy/migrations/ && \
    rm -f /deploy/migrations/meta/*_snapshot.json
RUN node server/browser-extension/package.mjs /app/bookorbit-story-updates.zip

# Stage 3: Runtime image
FROM base AS epubcheck
RUN wget -q -O /tmp/check.zip https://github.com/w3c/epubcheck/releases/download/v5.3.0/epubcheck-5.3.0.zip && \
    echo '6c07e68584b2e2ce2f89fe06e1246dfead3eb36b46b340e7d93524f29dcff6c5  /tmp/check.zip' | sha256sum -c - && \
    unzip -q /tmp/check.zip -d /tmp && mv /tmp/epubcheck-5.3.0 /opt/epubcheck

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app

ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
ENV KOBO_CLOUDSCRAPER_PYTHON=/opt/bookorbit-python/bin/python
ENV FANFICFARE_PYTHON=/opt/bookorbit-python/bin/python
ENV KOREADER_PLUGIN_PATH=/app/koreader-plugin/bookorbit.koplugin

COPY server/requirements/kobo-cloudscraper.txt /tmp/kobo-cloudscraper-requirements.txt
COPY server/requirements/fanficfare.txt /tmp/fanficfare-requirements.txt

# pip is build-only here. Leaving it installed also leaves pip/_vendor/vendor.txt,
# which Trivy reads as installed msgpack and setuptools and fails the image scan on.
# font-liberation: poppler maps PDF fonts that are not embedded (Helvetica, Times, Courier) to
# system fonts. With none installed, pdftoppm drops that text, exits 0, and the cover is blank.
RUN apk upgrade --no-cache && \
    apk add --no-cache 'libexpat>=2.9.0-r0' poppler-utils font-liberation djvulibre util-linux su-exec ffmpeg python3 py3-pip tini tzdata && \
    python3 -m venv /opt/bookorbit-python && \
    /opt/bookorbit-python/bin/python -m pip install --no-cache-dir -r /tmp/kobo-cloudscraper-requirements.txt -r /tmp/fanficfare-requirements.txt && \
    /opt/bookorbit-python/bin/python -m pip uninstall -y pip && \
    apk del py3-pip && \
    rm -f /tmp/kobo-cloudscraper-requirements.txt /tmp/fanficfare-requirements.txt && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

# FanFicFare buffers the complete archive alongside the existing book's images.
COPY server/requirements/fanficfare-stream-epub.patch /tmp/fanficfare-stream-epub.patch
COPY server/requirements/fanficfare-chapter-spool.patch /tmp/fanficfare-chapter-spool.patch
COPY server/requirements/storiesonline-series.patch /tmp/storiesonline-series.patch
COPY server/requirements/royalroad-redesign-badges.patch /tmp/royalroad-redesign-badges.patch
RUN apk add --no-cache patch && \
    cd "$(/opt/bookorbit-python/bin/python -c 'from fanficfare import writers; print(writers.__path__[0])')" && \
    cd .. && dos2unix story.py epubutils.py adapters/base_adapter.py writers/writer_epub.py writers/base_writer.py && patch --fuzz=0 -p0 < /tmp/fanficfare-chapter-spool.patch && \
    cd writers && patch --fuzz=0 -p0 < /tmp/fanficfare-stream-epub.patch && \
    cd ../adapters && dos2unix adapter_storiesonlinenet.py && patch --fuzz=0 -p0 < /tmp/storiesonline-series.patch && \
    dos2unix adapter_royalroadcom.py && patch --fuzz=0 -p0 < /tmp/royalroad-redesign-badges.patch && \
    rm /tmp/fanficfare-chapter-spool.patch /tmp/fanficfare-stream-epub.patch /tmp/storiesonline-series.patch /tmp/royalroad-redesign-badges.patch && apk del patch

ENV NODE_ENV=production
ENV PORT=3000

COPY --from=server-builder --chown=node:node /deploy ./
COPY --from=client-builder --chown=node:node /app/client/dist ./public
COPY --from=server-builder --chown=node:node /app/bookorbit-story-updates.zip ./public/bookorbit-story-updates.zip
# The server reads its own translated text (achievements, monthly challenges) from the web's catalogs.
COPY --from=client-builder --chown=node:node /app/client/src/locales ./locales
COPY --from=server-builder --chown=node:node /app/server/entrypoint.sh /app/server/file-env.sh ./
COPY --chown=node:node LICENSE NOTICE ADDITIONAL_TERMS.md ./
RUN apk add --no-cache openjdk21-jre-headless
COPY --from=epubcheck /opt/epubcheck /opt/epubcheck
ENV FANFICFARE_EPUBCHECK=/opt/epubcheck/epubcheck.jar
RUN java -jar /opt/epubcheck/epubcheck.jar --version

COPY --chown=node:node server/bin/kepubify/ ./bin/kepubify/
COPY --chown=node:node server/vendor/foliate/ ./vendor/foliate/
COPY --chown=node:node koreader-plugin/bookorbit.koplugin/ ./koreader-plugin/bookorbit.koplugin/

RUN echo '{"operation":"health"}' | \
    /opt/bookorbit-python/bin/python -I /app/dist/modules/fanfiction/runtime/fanficfare_wrapper.py | \
    /opt/bookorbit-python/bin/python -c 'import json, sys; response = json.load(sys.stdin); assert response["ok"] and response["result"]["ready"], response'

RUN sed -i 's/\r$//' /app/entrypoint.sh /app/file-env.sh && chmod +x /app/entrypoint.sh /app/bin/kepubify/* && mkdir -p /books /data/covers /data/book-bucket /tmp && chown -R node:node /data /tmp

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD host="$(printf '%s' "${HOST:-}" | tr -d '[:space:]')"; \
      case "$host" in \
        ''|0.0.0.0) host=127.0.0.1 ;; \
        ::) host='[::1]' ;; \
        *:*) host="[$host]" ;; \
      esac; \
      wget -q -T 4 -O /dev/null "http://${host}:${PORT:-3000}/api/v1/health"

ENTRYPOINT ["/sbin/tini", "-s", "--"]
CMD ["sh", "/app/entrypoint.sh"]

LABEL org.opencontainers.image.title="BookOrbit" \
      org.opencontainers.image.description="Self-hosted library management and reading platform for ebooks, PDFs, audiobooks, and comics" \
      org.opencontainers.image.url="https://bookorbit.app" \
      org.opencontainers.image.documentation="https://github.com/bookorbit/bookorbit#quick-start-docker" \
      org.opencontainers.image.source="https://github.com/bookorbit/bookorbit" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.version="${APP_VERSION}"
