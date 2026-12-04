# Node 24 is an LTS release. Pin both the Node version and the image digest.
FROM node:24.22.2-bookworm-slim@sha256:01d566e8d94d8c619591d78652babfccd3c6992a3dffa9ed5ab39e11cf6c70e9 AS dependencies

WORKDIR /opt/mobius
COPY package.json ./package.json
RUN npm install --omit=dev --package-lock=false --no-audit --no-fund

FROM node:24.22.2-bookworm-slim@sha256:01d566e8d94d8c619591d78652babfccd3c6992a3dffa9ed5ab39e11cf6c70e9

ENV NODE_ENV=production
WORKDIR /opt/mobius

COPY --from=dependencies --chown=node:node /opt/mobius/node_modules ./node_modules
COPY --chown=node:node app.js mobius.js ./
COPY --chown=node:node mobius ./mobius
COPY --chown=node:node migrations ./migrations
COPY --chown=node:node tools ./tools

# Mobius writes operational logs below this directory.
RUN install -d -o node -g node /opt/mobius/log

USER node

CMD ["node", "mobius.js", "mysql"]
