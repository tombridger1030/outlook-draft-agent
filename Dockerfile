FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
# No dependencies to install: the agent uses only Node's standard library.
COPY package.json voice.md ./
COPY src ./src
# The SAMPLE document library; point LIBRARY_DIR at it, or at your own folder on a volume.
COPY library-sample/index.json library-sample/*.pdf ./library-sample/
USER node
CMD ["node", "src/main.ts"]
