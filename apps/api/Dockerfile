FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json tsconfig.base.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/validation/package.json packages/validation/
COPY packages/simulation-engine/package.json packages/simulation-engine/
COPY apps/api/package.json apps/api/
RUN npm install --no-audit --no-fund
COPY packages/ packages/
COPY apps/api/ apps/api/
RUN npm run build:packages && npm run build -w @farmtwin/api

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app ./
EXPOSE 5000
CMD ["node", "apps/api/dist/server.js"]
