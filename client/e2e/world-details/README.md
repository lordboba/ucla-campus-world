# World details checks (stairs + courtyards)

Against a running game (`npm run build && npm start`, http://127.0.0.1:8787; set BASE to point elsewhere):

    NODE_PATH=/opt/node-tools/node_modules node e2e/world-details/shots.cjs e2e/world-details/views-stairs.json .shots/stairs phone
    NODE_PATH=/opt/node-tools/node_modules node e2e/world-details/shots.cjs e2e/world-details/views-courtyards.json .shots/courtyards/after phone
    NODE_PATH=/opt/node-tools/node_modules node e2e/world-details/stairs-walk.cjs way/44631299 way/76434961 way/30931484   # hold W up real flights, then push into the rail
    NODE_PATH=/opt/node-tools/node_modules node e2e/world-details/courtyard-access.cjs   # Boelter passage walk-through, Bunche court door
    NODE_PATH=/opt/node-tools/node_modules node e2e/world-details/cost.cjs               # draw calls / triangles of both layers

`views-stairs-preview.json` uses the TEST-ONLY `__game.previewStairTags` hook to show tag cases campus OSM never has
(handrail:left / :right, width > 4 m => centre rail). Stair coverage audit: `npx vite-node scripts/stairs-audit.ts ucla`.
