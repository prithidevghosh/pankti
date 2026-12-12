FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @pankti/web --include-workspace-root --no-audit --no-fund
COPY shared shared
COPY apps/web apps/web
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --workspaces=false --omit=dev --no-audit --no-fund
COPY forecast/requirements.txt forecast/requirements.txt
ENV PANKTI_FORECAST_PYTHON=/opt/forecast/bin/python
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-core python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/forecast \
    && grep '^torch==' forecast/requirements.txt > /tmp/torch-requirement \
    && /opt/forecast/bin/pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu -r /tmp/torch-requirement \
    && /opt/forecast/bin/pip install --no-cache-dir -r forecast/requirements.txt \
    && install -d -o node -g node /home/node/.cache/huggingface
COPY forecast forecast
COPY shared shared
COPY server server
COPY --from=build /app/apps/web/dist apps/web/dist
USER node
EXPOSE 4100
CMD ["node", "server/index.mjs"]
