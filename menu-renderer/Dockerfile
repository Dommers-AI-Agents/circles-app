# The browser and its system libraries come with Playwright's own image; the
# package version must match the image tag.
FROM mcr.microsoft.com/playwright:v1.65.2-noble
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js guard.js ./
USER pwuser
ENV NODE_ENV=production
CMD ["node", "server.js"]
