# Builds the client, then runs the game server, which serves the built client and the /ws endpoint.
FROM node:22-slim AS build
WORKDIR /app
COPY shared ./shared
COPY client/package.json client/package-lock.json ./client/
RUN npm --prefix client ci
COPY client ./client
RUN npm --prefix client run build

FROM node:22-slim
ENV NODE_ENV=production PORT=8787
WORKDIR /app
COPY shared ./shared
COPY server/package.json server/package-lock.json ./server/
RUN npm --prefix server ci --omit=dev
COPY server ./server
COPY --from=build /app/client/dist ./client/dist
# the server reads the classroom list for Class Rush from the published world data
COPY client/public/world ./client/public/world
EXPOSE 8787
USER node
CMD ["npm", "--prefix", "server", "run", "start"]
