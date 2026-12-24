FROM node:24-alpine

WORKDIR /app

# No dependencies to install: the project is zero-dependency and uses the
# built-in `node:sqlite`, so only the source files are copied.
COPY package.json ./
COPY *.js ./
COPY public ./public
COPY scripts ./scripts

ENV TURBOO_PORT=4181 \
    TURBOO_HOST=0.0.0.0 \
    TURBOO_DATA_DIR=/app/data

RUN mkdir -p /app/data && chown -R node:node /app
USER node

VOLUME ["/app/data"]
EXPOSE 4181

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.TURBOO_PORT||4181)+'/api/config').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
