// Bus travel slice — public entry points. See travel.ts for the wiring notes.
export { BusTravel, registerBusTravel, STOP_RANGE, type BusTravelOptions, type RideOptions } from './travel.ts';
export { BusRideScene, RIDE_INTERIOR, RIDE_SCENE_ID } from './rideScene.ts';
export { BusSchedule, BUS_TIMES, type BusPhase } from './schedule.ts';
export { buildBusPath, samplePath, nearestRoadPoint, KERB_OFFSET, type BusPath } from './path.ts';
export { buildBus, BUS_SEATS, BUS_FLOOR_Y, type BusMesh } from './busMesh.ts';
