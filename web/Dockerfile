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

FROM nginx:1.30.9-alpine
ARG SOURCE_REVISION=unverified
LABEL org.opencontainers.image.revision=$SOURCE_REVISION
RUN apk upgrade --no-cache
# Run as the unprivileged nginx user. Everything nginx writes moves under /tmp, so the
# root filesystem can be read-only. Docker lets an unprivileged process bind port 80.
RUN sed -i -e '/^user /d' -e 's#^pid .*#pid /tmp/nginx.pid;#' \
    -e 's#^http {#http {\n    client_body_temp_path /tmp/client_temp;\n    proxy_temp_path /tmp/proxy_temp;\n    fastcgi_temp_path /tmp/fastcgi_temp;\n    uwsgi_temp_path /tmp/uwsgi_temp;\n    scgi_temp_path /tmp/scgi_temp;#' \
    /etc/nginx/nginx.conf \
    && grep -q '^pid /tmp/nginx.pid;' /etc/nginx/nginx.conf \
    && grep -q 'proxy_temp_path /tmp/proxy_temp;' /etc/nginx/nginx.conf
COPY --from=build /app/dist /usr/share/nginx/html
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
USER nginx
EXPOSE 80
