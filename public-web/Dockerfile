FROM node:24-bookworm-slim AS build
WORKDIR /source
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY build.mjs worker.mjs worker-buffer.mjs ./
COPY engine/ engine/
COPY ui/ ui/
RUN node build.mjs

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build --chown=node:node /source/dist/server/index.js worker.mjs
COPY --chown=node:node deploy/server.mjs server.mjs
COPY --chown=node:node drizzle/0000_review.sql schema.sql
RUN mkdir /data && chown node:node /data
ENV PORT=8080 BIND_ADDRESS=0.0.0.0 JOT_REVIEW_DB_FILE=/data/review.sqlite TZ=Asia/Shanghai
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
