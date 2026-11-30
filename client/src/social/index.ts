// SOCIAL — emotes, sitting, quick-chat pings, chat bubbles, character customisation, photo mode, friends on the map.
// Self-contained: nothing in client/src/core, player, net, ui or server/src was edited. Protocol: shared/social.ts.
//
// PUBLIC API (everything is re-exported below)
//   SocialSystem(host)                 glue: local + remote emotes, seats, appearance, bubbles model, ping model.
//                                      .playEmote(id) .cancelEmote() .setAppearance(a) .sitNearest(seats) .sitOn(seat)
//                                      .stand() .quickChat(id, arg?) .pingAt(pos) .onChat(id, text)
//                                      .handleServer(S2CSocial) .onPlayerLeft(id) .reset() .announce() .update(dt, motion)
//   EMOTES / getEmote / sampleEmote / EmotePlayback / eightClapBeats        pure pose functions of time
//   findRig / applyPose                apply a Pose on top of the base Avatar animation (no avatar.ts changes)
//   applyAppearance(avatarGroup, a) / removeAppearance(avatarGroup)          outfit meshes + recolouring, re-appliable
//   loadAppearance / saveAppearance / sanitizeAppearance / randomAppearance  versioned localStorage model
//   AppearanceEditor                   panel with live 3D preview, randomise, locked quest rewards
//   RadialWheel + bindWheelHoldKey + bindWheelPress                          emote wheel / quick-chat wheel
//   seatsFromPois / selectSeat / seatInteractables / SitController / sitCameraHint / seatedPose
//   BubbleModel + BubbleRenderer       proximity chat bubbles (pure layout + DOM renderer)
//   PingModel + PingMarkers + QUICK_CHATS + formatQuickChat + nearestLandmark
//   PhotoMode(host) + stepPhotoCam / gridLines / PHOTO_FILTERS / photoCaption (pure)
//   friendMarkers / describeWhereabouts / MeetUp / Favourites / FriendsPanel
//
// WIRING (integrator, once the core is finished). `game` is the Game instance.
//
//  0. Protocol. shared/types.ts:  C2S | C2SSocial,  S2C | S2CSocial.   Server (server/src hub): see the header of
//     shared/social.ts — `new SocialRoom()`, route frames with isC2SSocialType/parseC2SSocial, broadcast
//     `room.handle(...)`, send `room.snapshotFor(id)` after 'welcome', `room.leave(id)` on disconnect.
//     Client net layer: forward every frame whose `t` starts with "social:" to `social.handleServer(msg)`;
//     `host.send = (m) => game.net.send(m)`.
//     Scoping: broadcast 'social:ping' only to players in `b.zone`. Interiors have their own coordinate space, so a
//     ping carries `space` (the sender's interior id, absent outdoors) and clients drop markers of another space.
//     Limits (SOCIAL_LIMITS) are enforced by SocialRoom AND mirrored client-side: playEmote() returns false inside
//     the 350 ms emote interval, appearance broadcasts are coalesced to one per 500 ms, pings use the same bucket.
//
//  1. System.
//       const social = new SocialSystem({
//         send: (m) => game.net.send(m), serverNow: () => game.net.serverNow(), localId: () => game.state.playerId,
//         localAvatar: () => game.player.avatar.group,
//         remoteAvatar: (id) => game.remotes.avatarGroup(id),      // RemotePlayers needs a 2-line getter: remotes.get(id)?.avatar.group ?? null
//         zone: () => game.state.zone, interior: () => game.state.interior, position: () => game.state.pos,
//         colorOf: (id) => game.state.players.get(id)?.color, notify: (text) => game.bus.emit('ui:toast', { text }),
//       });
//       game.addSystem((dt) => social.update(dt, { anim: game.state.anim, speed: <player horizontal speed>,
//                                                  wantsToMove: <any move / jump input held> }));
//     Game.tick runs systems AFTER player.update() and remotes.update(): that order is required (poses are blended
//     on top of what Avatar.update() wrote this frame).
//       game.bus.on('net:chat', ({ id, text }) => social.onChat(id, text));
//       game.bus.on('net:left', ({ id }) => social.onPlayerLeft(id));
//       game.bus.on('net:welcome', () => { social.reset(); social.announce(); });
//
//  2. Appearance.  const look = loadAppearance(undefined, isUnlocked);   // isUnlocked(id): quest reward owned?
//       look.body = game.state.color (or the reverse: start(name, look.body)); social.setAppearance(look);
//     Editor (menu button):
//       game.blockInput('look', true);
//       new AppearanceEditor({ parent: document.body, initial: social.appearance!, isUnlocked,
//         makeAvatar: (c) => new Avatar(c), onChange: (a) => social.setAppearance(a, false),
//         onClose: (saved) => { game.blockInput('look', false); if (saved) { social.setAppearance(saved); /* also send the new colour with the next join/state */ } } });
//     NOTE RemotePlayers re-creates an avatar when a player's name/colour changes; SocialSystem notices the new
//     group and re-dresses it. Call removeAppearance(group) before Avatar.dispose() to release pooled materials.
//
//  3. Emote wheel.
//       const wheel = new RadialWheel(game.ui.root, { title: 'Emotes', items: EMOTES.map(e => ({ id: e.id, label: e.label, glyph: e.glyph })),
//         onPick: (id) => social.playEmote(id as EmoteId) });
//       bindWheelHoldKey(wheel, { code: 'KeyT', isBlocked: () => !game.input.enabled });   // hold T, move mouse, release
//       bindWheelPress(touchEmoteButton, wheel);                                           // long-press / tap on phones
//     Quick-chat: a second wheel (or a row of .so-btn) over QUICK_CHATS -> social.quickChat(id, arg) where arg for
//     'meet-at' / 'race-you' is nearestLandmark(placesFromPois(poiFile.pois), zone, x, z)?.name.
//     While a wheel is open with pointer lock the camera should not turn: check wheel.isOpen in the input layer.
//
//  4. Sitting.  Per space (zone exterior / interior scene) build the seat list once:
//       const seats = [...seatsFromPois(poiFile.pois, { zone, groundAt, placement: (poi) => poiLayerInstanceYaw(poi) }),
//                      ...classroomSeats, ...diningSeats, ...dormSeats];          // { id, pos:[x,y,z], facing, height? }
//       seatInteractables(seats, sceneId).forEach(it => game.interactions.add(it));
//       game.bus.on('interact', ev => { if (ev.target.kind !== 'seat') return; ev.handled = true;
//         social.sitOn((ev.target.data as { seat: Seat }).seat); });
//       social.onSat = (seat) => { const t = seatedTransform(seat); game.player.teleport(t.x, t.z, undefined, t.y);
//         game.state.yaw = t.yaw; game.player.canMove = false; const h = sitCameraHint(seat); /* camDist = h.distance, lower target by h.targetYOffset */ };
//       social.onStood = (seat) => { const p = standUpPosition(seat); game.player.teleport(p[0], p[2], collider, p[1]); game.player.canMove = true; };
//     social.sitOn() returns false when the seat is taken or the player already sits; a server 'taken' denial stands
//     the player back up (onStood fires) and calls host.notify. Emotes are refused while on a seat.
//     `wantsToMove` in update() stands the player up; occupied seats: selectSeat(..., { occupied: social.seatTaken }).
//     Remote sitters are posed automatically (their client teleports them onto the seat, snapshots carry it).
//
//  5. Bubbles + ping markers (rendering).
//       const bubbles = new BubbleRenderer(game.ui.root, social.bubbles);
//       const markers = new PingMarkers(); game.scenes.carry(markers.group);
//       game.addSystem(() => { const now = game.net.serverNow();
//         bubbles.update(now, game.camera, { width: innerWidth, height: innerHeight }, (id, out) => {
//           const g = id === game.state.playerId || id === 'local' ? game.player.avatar.group : game.remotes.avatarGroup(id);
//           if (!g || !g.visible) return false; out.copy(g.position); out.y += 2.55; return true; });
//         markers.update(now, social.pings.markers); });
//     Minimap: draw social.pings.markers (p[0], p[2]) as pulsing dots.
//
//  6. Photo mode.
//       const photo = new PhotoMode({ renderer: game.renderer, camera: game.camera, uiRoot: document.body,
//         renderFrame: () => game.perf.render(0), setHudVisible: (v) => game.ui.root.classList.toggle('hidden', !v),
//         blockInput: (b) => game.blockInput('photo', b), setFrozen: (f) => { frozen = f; },
//         anchor: () => [game.state.pos[0], game.state.pos[1] + 1.5, game.state.pos[2]],
//         groundAt: (x, z) => heightfield.heightAt(x, z), placeName: () => game.state.indoorLabel ?? game.state.nearBuilding,
//         now: () => game.net.serverNow() });
//       game.addSystem((dt) => photo.update(dt));          // runs after player.updateCamera, so it wins while active
//     "Freeze pose" (setFrozen): while frozen skip player.avatar.update, remotes.update AND social.update — the rigs
//     then simply keep the pose they had (calling social.update without the base Avatar.update of the same frame
//     would re-blend emote poses on top of themselves).
//     The canvas CSS filter is only applied while photo mode is open. If the game renders through a composer that
//     presents asynchronously, renderFrame MUST leave the final image on renderer.domElement before returning.
//
//  7. Friends.  const favs = new Favourites(); const meet = new MeetUp();
//       markers = friendMarkers(game.state.players.values(), { zone, interior, pos, playerId }, favs.has, world)
//         -> minimap / fullmap: draw labelledMarkers(markers, radius, max) with m.label; list: FriendsPanel.render(markers)
//       meet.start(player, now); game.addSystem(() => { const u = meet.update(Date.now(), game.state.players, viewer, world);
//         if (u.waypoint !== undefined) game.setWaypoint(u.waypoint); if (u.text) game.bus.emit('ui:toast', { text: u.text }); });
//     `world` = { buildingName, floorOf: (zone, id, y) => floorOf(y) from interior/plan.ts, entranceOf, roomName }.

export * from '../../../shared/social.ts';
export * from './pose.ts';
export * from './emotes.ts';
export * from './rig.ts';
export * from './appearance.ts';
export * from './outfit.ts';
export * from './seats.ts';
export * from './bubbles.ts';
export * from './pings.ts';
export * from './photoCamera.ts';
export * from './friends.ts';
export * from './system.ts';
export { RadialWheel, bindWheelHoldKey, bindWheelPress, wheelPick, wheelItemOffset, clampWheelCentre, type WheelItem, type WheelOptions } from './wheel.ts';
export { BubbleRenderer, type BubbleAnchorFn } from './bubbleRenderer.ts';
export { PingMarkers } from './pingMarkers.ts';
export { AppearanceEditor, type AppearanceEditorOptions, type PreviewAvatar } from './appearanceEditor.ts';
export { PhotoMode, deliverPhoto, drawCaption, type PhotoHost, type PhotoSettings } from './photoMode.ts';
export { FriendsPanel, type FriendsPanelOptions } from './friendsPanel.ts';
export { ensureSocialStyles, SOCIAL_CSS, SOCIAL_STYLE_ID } from './styles.ts';
