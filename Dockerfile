# syntax=docker/dockerfile:1

# ---------- deps: full install (dev deps are needed to build) ----------
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# ---------- build: compile the Nest app (SWC) ----------
FROM deps AS build
WORKDIR /app
COPY . .
RUN npm run build

# ---------- runtime: slim image with yt-dlp + ffmpeg ----------
FROM node:24-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

# ffmpeg (yt-dlp needs it to mux/merge) + curl only to fetch the static yt-dlp binary
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates \
 && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux \
      -o /usr/local/bin/yt-dlp \
 && chmod +x /usr/local/bin/yt-dlp \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist

USER node
EXPOSE 8080
CMD ["node", "dist/main"]
