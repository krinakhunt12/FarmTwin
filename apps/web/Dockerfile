FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json tsconfig.base.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/simulation-engine/package.json packages/simulation-engine/
COPY apps/web/package.json apps/web/
RUN npm install --no-audit --no-fund
COPY packages/shared-types/ packages/shared-types/
COPY packages/simulation-engine/ packages/simulation-engine/
COPY apps/web/ apps/web/
RUN npm run build -w @farmtwin/shared-types && npm run build -w @farmtwin/web

FROM nginx:1.27-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
