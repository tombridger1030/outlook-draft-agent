FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
# No dependencies to install: the agent uses only Node's standard library.
COPY package.json voice.md ./
COPY src ./src
USER node
CMD ["node", "src/main.ts"]
