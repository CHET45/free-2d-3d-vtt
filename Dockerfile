# The table in a container: docs/guide/docker.md (по-русски), docs/en/docker.md. `docker compose up` builds and starts it.
# The code is in the image, everything of the GM's is in the volume /data (tools/data-folder.mjs).
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# every flat scene is played by the first pages, every scene made of a GLB file by the second, the third is the character
# workshop; a 3D scene of code is built the first time it is chosen, so dist/ stays writable
RUN node tools/licences.mjs && node tools/build.mjs example-2d && node tools/build.mjs _level && node tools/build-workshop.mjs --table && mkdir /data && chown -R node:node /data dist
ENV NODE_ENV=production VTT_DATA=/data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/scene.json').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "tools/run.mjs"]
