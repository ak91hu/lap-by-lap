# Lap by Lap – konténer-image (Northflank / bármely Docker-host)
FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data

# jemalloc: a glibc memóriakezelője a sok képfeldolgozás (sharp/libvips) után nem adja vissza a felszabadított
# memóriát. Egy 968 aktivitásos, 288 oldalas nyomdai könyvnél ez 750 MB-os csúcsot jelentett (az 512 MB-os
# konténerben OOM-leállás), jemalloc-kal ~355 MB. Architektúrafüggetlen útvonalon, hogy az LD_PRELOAD mindig találja.
RUN apt-get update && apt-get install -y --no-install-recommends libjemalloc2 && rm -rf /var/lib/apt/lists/* \
 && ln -s "$(find /usr/lib -name libjemalloc.so.2 | head -1)" /usr/local/lib/libjemalloc.so.2
ENV LD_PRELOAD=/usr/local/lib/libjemalloc.so.2 \
    MALLOC_CONF=background_thread:true,dirty_decay_ms:2000,muzzy_decay_ms:0

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY public ./public

# A /data-ra tartós volume kerül (tokenek, gyorsítótár, fotók, könyvek).
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "src/server.js"]
