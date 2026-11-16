# Extra runtime binaries required by PDF contract reader, Python RPA (Playwright) and Chromium.
# util-linux supplies prlimit; /opt/rpa-venv and /ms-playwright live outside /app so COPY . . never shadows them.
FROM node:22-slim

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV RPA_PYTHON_PATH=/opt/rpa-venv/bin/python

RUN apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils util-linux python3 python3-venv python3-pandas python3-openpyxl \
    && test -x /usr/bin/pdfinfo \
    && test -x /usr/bin/pdftotext \
    && test -x /usr/bin/prlimit \
    && python3 -c "import pandas, openpyxl" \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server/rpa/python/requirements.txt /tmp/rpa-requirements.txt
RUN python3 -m venv --system-site-packages /opt/rpa-venv \
    && /opt/rpa-venv/bin/pip install --no-cache-dir -r /tmp/rpa-requirements.txt \
    && /opt/rpa-venv/bin/playwright install chromium --with-deps \
    && rm -f /tmp/rpa-requirements.txt \
    && rm -rf /var/lib/apt/lists/* \
    && /opt/rpa-venv/bin/python -c "import playwright; print('playwright ok')"

COPY . .
RUN npm install -g corepack@latest \
    && corepack pnpm install --frozen-lockfile \
    && corepack pnpm run build

ENV NODE_ENV=production
CMD ["node", "dist/index.js"]
