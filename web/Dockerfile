FROM node:22-alpine AS build
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
ARG VITE_API_BASE_URL=http://localhost:8080
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
# The M18 incident workspace is built only by compose.m18.incidents.override.yaml.
ARG VITE_M18_ENABLED=false
ENV VITE_M18_ENABLED=$VITE_M18_ENABLED
RUN npm run build

FROM nginx:1.30.7-alpine
ARG SOURCE_REVISION=unverified
LABEL org.opencontainers.image.revision=$SOURCE_REVISION
RUN apk upgrade --no-cache
COPY --from=build /app/dist /usr/share/nginx/html
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
