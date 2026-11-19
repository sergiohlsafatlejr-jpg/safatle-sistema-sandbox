# Extra runtime binaries required by PDF contract reader, Python RPA (Playwright) and Puppeteer/Chromium.
# util-linux supplies prlimit; libatomic1 + ca-certificates are required before Playwright's bundled Node driver runs.
# /opt/rpa-venv and /ms-playwright live outside /app so COPY . . never shadows them.
FROM node:22-bookworm-slim

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV RPA_PYTHON_PATH=/opt/rpa-venv/bin/python
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates \
       libatomic1 \
       poppler-utils \
       tesseract-ocr \
       tesseract-ocr-por \
       tesseract-ocr-eng \
       util-linux \
       python3 \
       python3-venv \
       python3-pandas \
       python3-openpyxl \
    && test -x /usr/bin/pdfinfo \
    && test -x /usr/bin/pdftotext \
    && test -x /usr/bin/prlimit \
    && tesseract --list-langs | grep -Fx 'por' \
    && tesseract --list-langs | grep -Fx 'eng' \
    && python3 -c "import pandas, openpyxl" \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server/rpa/python/requirements.txt /tmp/rpa-requirements.txt
RUN python3 -m venv --system-site-packages /opt/rpa-venv \
    && /opt/rpa-venv/bin/pip install --no-cache-dir -r /tmp/rpa-requirements.txt \
    && /opt/rpa-venv/bin/playwright install chromium --with-deps \
    && CHROME_BIN="$(/opt/rpa-venv/bin/python -c 'from playwright.sync_api import sync_playwright; p = sync_playwright().start(); print(p.chromium.executable_path); p.stop()')" \
    && test -x "$CHROME_BIN" \
    && ln -sf "$CHROME_BIN" /usr/bin/chromium \
    && /usr/bin/chromium --no-sandbox --version \
    && chmod -R a+rX /opt/rpa-venv /ms-playwright \
    && rm -f /tmp/rpa-requirements.txt \
    && rm -rf /var/lib/apt/lists/* \
    && /opt/rpa-venv/bin/python -c "import playwright; print('playwright ok')"

COPY . .
RUN npm install -g pnpm@10.4.1 \
    && pnpm --version \
    && pnpm install --frozen-lockfile \
    && pnpm run build

ENV NODE_ENV=production
CMD ["node", "dist/index.js"]
