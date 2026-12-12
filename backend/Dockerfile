# Build stage: better-sqlite3 is a native module, so build it where the source lives.
FROM node:24-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm install --no-fund --no-audit
COPY . .
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm install --omit=dev --no-fund --no-audit
COPY --from=build /app/dist ./dist
COPY seed ./seed
ENV PORT=8000
EXPOSE 8000
CMD ["node", "dist/app.js"]
