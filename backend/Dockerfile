FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY dist ./dist
ENV PORT=3001
EXPOSE 3001
CMD ["node", "dist/app.js"]
