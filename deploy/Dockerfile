# Issue #216, DE-2, DE-3, ADR 0011: the one container image that runs the one
# `coforms` binary. The build emits `dist/`; the runtime image carries the
# emitted JavaScript, the event schemas and the migrations, and runs as the
# unprivileged `coforms` user. There is no `--experimental-strip-types` here.
FROM node:26-alpine AS build
RUN npm install -g pnpm@10.7.1
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json ./
COPY engine ./engine
COPY sdk ./sdk
COPY server ./server
COPY cli ./cli
COPY mcp ./mcp
# The CLI imports the generated API client.
COPY interface ./interface
RUN pnpm build
# The server hands out the sources of the classic interface, so no test goes along.
RUN find interface/app interface/client -name '*.test.ts' -delete

FROM node:26-alpine AS runtime
RUN npm install -g pnpm@10.7.1
RUN addgroup -S coforms && adduser -S coforms -G coforms
WORKDIR /app
ENV NODE_ENV=production
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod --ignore-scripts
COPY --from=build /app/dist ./dist
COPY schemas ./schemas
COPY server/migrations ./server/migrations
# The type faces of a printed request (OU-1).
COPY server/fonts ./server/fonts
# ADR 0025: the server serves the built interface at the site root. The classic
# interface has no build step, so its sources go along until the rebuild is
# complete, and the server strips their types on the way out.
COPY --from=build /app/interface/app ./interface/app
COPY --from=build /app/interface/client ./interface/client
COPY --from=build /app/interface/dist ./interface/dist
USER coforms
EXPOSE 8080
# An absolute path, so that `docker run -w` can name a folder of flow files.
ENTRYPOINT ["node", "/app/dist/cli/main.js"]
