# Burnline: web app + API in one container.
#
# GRID hackathon data is never baked into the image (see .dockerignore): mount the
# output of `npm run grid:build` at runtime and set BURNLINE_ACCESS_TOKEN, or the
# server refuses to serve it on a public address.
#
#   docker build -t burnline .
#   docker run -p 8787:8787 -e BURNLINE_ACCESS_TOKEN=... -v "$PWD/data/grid:/app/data/grid:ro" burnline
FROM node:22-slim
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build && mkdir -p data/cache && chown -R node:node /app/data

ENV HOST=0.0.0.0 \
    PORT=8787 \
    NODE_ENV=production
EXPOSE 8787
USER node
CMD ["npm", "start"]
