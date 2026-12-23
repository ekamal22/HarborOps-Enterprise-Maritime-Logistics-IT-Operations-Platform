# Disposable G18 verification runner: the .NET 10 SDK image plus Node, the Docker CLI and Python,
# which the stage dispatcher and the crash probe need. Built locally, never published.
FROM node:24-bookworm-slim AS node
FROM docker:29-cli AS dockercli
FROM mcr.microsoft.com/dotnet/sdk:10.0
RUN set -eux; apt-get update; apt-get install -y --no-install-recommends python3 git procps; rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
COPY --from=dockercli /usr/local/bin/docker /usr/local/bin/docker
ENV DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
